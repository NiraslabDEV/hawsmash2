import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import {
  channelLabel,
  highlights,
  livedDays,
  paymentLabel,
  peakHours,
  salesMonthSchema,
  variantsByProduct,
  weekSegments,
  weekdayAverages,
  type SalesMonth,
} from '../sales-month';
import { buildSalesMonthPdf } from '../sales-month-pdf';
import { acquisition } from './fixtures/acquisition';

const brand = { name: 'Casa Teste', legalName: 'Casa Teste, Lda', nuit: '400000000', accent: '#e5a93c' };

/** Novembro de 2026 começa num domingo: a 1.ª "semana" é só esse dia. */
function november(over: Partial<SalesMonth> = {}): SalesMonth {
  return salesMonthSchema.parse({
    month: '2026-11-01',
    store_id: null,
    store_name: 'Maputo',
    kpi: {
      pedidos: 6, total: 1_000_000, sub: 950_000, taxa: 50_000, desc: 0, com_desc: 0,
      online_pedidos: 2, online_total: 400_000, delivery_pedidos: 1, delivery_total: 300_000,
      balcao_pedidos: 3, balcao_total: 500_000, mesa_pedidos: 1, mesa_total: 100_000, lojas: 1,
    },
    anterior: { pedidos: 4, total: 400_000, dias: 4 },
    dia: [
      { d: '2026-11-01', n: 2, t: 300_000 },
      { d: '2026-11-06', n: 2, t: 400_000 },
      { d: '2026-11-10', n: 2, t: 300_000 },
    ],
    hora: [
      { h: 12, n: 2, t: 200_000 },
      { h: 19, n: 2, t: 300_000 },
      { h: 20, n: 2, t: 500_000 },
    ],
    canal: [
      { channel: 'counter', ft: 'pickup', n: 3, t: 500_000 },
      { channel: 'delivery', ft: 'delivery', n: 1, t: 300_000 },
      { channel: 'pickup', ft: 'pickup', n: 1, t: 100_000 },
      { channel: 'dine_in', ft: 'dine_in', n: 1, t: 100_000 },
    ],
    pagamento: [
      { m: 'mpesa', n: 3, t: 600_000 },
      { m: 'cash', n: 3, t: 400_000 },
    ],
    zona: [{ zona: 'Centro', n: 1, t: 300_000, fee: 50_000 }],
    categoria: [
      { cat: 'Burgers', srt: 1, q: 8, t: 800_000 },
      { cat: 'Bebidas', srt: 2, q: 6, t: 150_000 },
    ],
    produto: [
      { cat: 'Burgers', p: 'Smash 🍔', q: 8, t: 800_000 },
      { cat: 'Bebidas', p: 'Refresco', q: 6, t: 150_000 },
    ],
    variante: [
      { p: 'Smash 🍔', v: 'Grande', q: 5 },
      { p: 'Smash 🍔', v: 'Pequeno', q: 3 },
      { p: 'Refresco', v: null, q: 6 },
    ],
    cancel: [{ channel: 'pickup', ft: 'pickup', n: 1, t: 50_000, com_comprovativo: 0 }],
    clientes: {
      pedidos_com_tel: 4, pedidos_sem_tel: 2, unicos: 3, novos: 2, recorrentes: 1,
      gasto_novos: 500_000, gasto_rec: 200_000, ped_novos: 3, ped_rec: 1, novos_voltaram: 1,
      dist: [{ k: 1, n: 2 }, { k: 2, n: 1 }],
      novos_dia: [{ d: '2026-11-01', n: 1 }, { d: '2026-11-10', n: 1 }],
      top: [{ nome: 'Cliente Teste', tel: '123', pedidos: 2, gasto: 500_000, novo: true }],
      base_total: 40, base_desde: '2026-06-03', perdidos: 5,
    },
    novos_canal: [{ channel: 'delivery', ft: 'delivery', n: 2 }],
    ...over,
  });
}

describe('relatório mensal — as leituras', () => {
  it('semanas de segunda a domingo, cortadas nas pontas do mês', () => {
    const weeks = weekSegments(november(), 30);
    expect(weeks.map((week) => week.label)).toEqual(['1 (dom)', '2 a 8', '9 a 15', '16 a 22', '23 a 29', '30 (seg)']);
    expect(weeks[0]).toMatchObject({ days: 1, n: 2, t: 300_000, novos: 1 });
    expect(weeks[1]).toMatchObject({ days: 7, t: 400_000 });
  });

  it('num mês em curso as médias param no último dia vivido, e hoje só conta se já vendeu', () => {
    const report = november();
    expect(livedDays(report, '2026-12-02')).toBe(30);
    expect(livedDays(report, '2026-11-20')).toBe(19);
    expect(livedDays(report, '2026-11-10')).toBe(10);
    expect(weekSegments(report, 10).map((week) => week.label)).toEqual(['1 (dom)', '2 a 8', '9 a 15']);
    expect(weekSegments(report, 10)[2]!.days).toBe(2);
  });

  it('média por dia da semana divide pelas vezes que esse dia aconteceu', () => {
    const sunday = weekdayAverages(november(), 30).find((row) => row.weekday === 7)!;
    expect(sunday.occurrences).toBe(5);
    expect(sunday.t).toBe(60_000);
  });

  it('etiquetas que o dono lê', () => {
    expect(channelLabel('counter', 'pickup')).toBe('Balcão — levantamento');
    expect(channelLabel('delivery', 'delivery')).toBe('Site — delivery');
    expect(channelLabel('dine_in', 'dine_in')).toBe('Mesa');
    expect(paymentLabel('credit_card')).toBe('Cartão');
    expect(paymentLabel(null)).toBe('Sem meio registado');
  });

  it('variantes só quando há divisão', () => {
    const variants = variantsByProduct(november());
    expect(variants.get('Smash 🍔')).toBe('Grande 5  ·  Pequeno 3');
    expect(variants.has('Refresco')).toBe(false);
  });

  it('destaques: total, comparação com o mês anterior, produto e clientes', () => {
    const lines = highlights(november(), 30).map((line) => `${line.lead ?? ''} ${line.text}`);
    expect(lines[0]).toContain('10 000 MT');
    expect(lines[0]).toContain('+233%');
    expect(lines.some((line) => line.includes('Burgers') && line.includes('84%'))).toBe(true);
    expect(lines.some((line) => line.includes('2 clientes novos'))).toBe(true);
    expect(lines.some((line) => line.includes('No site, 1 pedido foi cancelado'))).toBe(true);
  });

  it('a janela de 4 horas com mais facturação', () => {
    expect(peakHours(november())).toMatchObject({ from: 17, to: 21, peak: 20, t: 800_000 });
  });

  it('recusa o que não for o contrato da BD', () => {
    expect(() => salesMonthSchema.parse({ ...november(), month: '2026-11' })).toThrow();
    expect(() => salesMonthSchema.parse({ ...november(), kpi: { ...november().kpi, pedidos: -1 } })).toThrow();
  });
});

describe('relatório mensal — o PDF', () => {
  it('PDF válido, com o mês e a loja no título', async () => {
    const bytes = await buildSalesMonthPdf(november(), brand, { generatedAt: new Date('2026-12-02T09:00:00Z') });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getTitle()).toContain('Novembro de 2026');
    expect(pdf.getTitle()).toContain('Maputo');
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(2);
  });

  it('com aquisição: a secção do site e do Google entra; estragada, sai sem ela', async () => {
    const at = { generatedAt: new Date('2026-12-02T09:00:00Z') };
    const plain = await PDFDocument.load(await buildSalesMonthPdf(november(), brand, at));
    const withAcq = await buildSalesMonthPdf(november(), brand, at, { acquisition, googleLive: [{ storeId: 's1', rating: 4.6, reviewCount: 200 }] });
    expect((await PDFDocument.load(withAcq)).getPageCount()).toBeGreaterThanOrEqual(plain.getPageCount());
    const text = Buffer.from(withAcq).toString('latin1');
    expect(text.length).toBeGreaterThan(0);
    const broken = await buildSalesMonthPdf(november(), brand, at, { acquisition: { month: 'x' } });
    expect((await PDFDocument.load(broken)).getPageCount()).toBe(plain.getPageCount());
  });

  it('mês sem vendas: uma página que o diz', async () => {
    const empty = november({
      kpi: { ...november().kpi, pedidos: 0, total: 0, online_pedidos: 0, online_total: 0 },
      dia: [], hora: [], canal: [], pagamento: [], zona: [], categoria: [], produto: [], variante: [], cancel: [],
      store_name: null,
    });
    const pdf = await PDFDocument.load(await buildSalesMonthPdf(empty, brand));
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getTitle()).toContain('Todas as lojas');
  });

  it('muitos produtos com variantes não partem o PDF', async () => {
    const produto = Array.from({ length: 90 }, (_, index) => ({ cat: index % 2 ? 'Bebidas' : 'Burgers', p: `Produto ${index}`, q: 90 - index, t: (90 - index) * 1000 }));
    const variante = produto.flatMap((row) => [{ p: row.p, v: 'A', q: 1 }, { p: row.p, v: 'B', q: row.q - 1 }]);
    const pdf = await PDFDocument.load(await buildSalesMonthPdf(november({ produto, variante }), brand));
    expect(pdf.getPageCount()).toBeGreaterThan(2);
  });
});
