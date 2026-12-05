import { describe, expect, it } from 'vitest';

import { countShortageCents, parseStockUpdateReport, stockUpdateEmail } from '../email';

const count = {
  type: 'count',
  kind: 'open',
  id: 'c1',
  store_id: 's1',
  store_name: 'Maputo',
  store_slug: 'maputo',
  by_user_id: 'u1',
  by_name: 'Ana <Caixa>',
  created_at: '2026-12-05T08:10:00Z',
  items: [
    {
      ingredient_id: 'i1',
      name: 'Pao de Brioche',
      unit: 'un',
      cost_cents: 2500,
      since: '2026-12-04T19:00:00Z',
      opening: 40,
      received: 60,
      sold: 30,
      orders: 22,
      returned: 0,
      wasted: 0,
      adjusted: 0,
      expected: 70,
      counted: 68,
      difference: -2,
    },
    {
      ingredient_id: 'i2',
      name: 'Batata (saquinho)',
      unit: 'un',
      cost_cents: 1000,
      since: null,
      opening: null,
      received: 0,
      sold: 0,
      orders: 0,
      returned: 0,
      wasted: 0,
      adjusted: 0,
      expected: 30,
      counted: 30,
      difference: 0,
    },
  ],
  movements: [
    {
      at: '2026-12-04T20:00:00Z',
      name: 'Pao de Brioche',
      unit: 'un',
      reason: 'receive',
      delta: 60,
      qty_after: 75,
      note: 'Entrada · padaria',
      by_name: 'Ana <Caixa>',
    },
  ],
};

describe('e-mail de estoque actualizado (1149)', () => {
  it('lê a contagem e recusa lixo', () => {
    const report = parseStockUpdateReport(count)!;
    expect(report.type).toBe('count');
    expect(report.type === 'count' && report.items[1].opening).toBeNull();
    expect(parseStockUpdateReport({ type: 'count' })).toBeNull();
    expect(parseStockUpdateReport(null)).toBeNull();
    expect(parseStockUpdateReport({ ...count, type: 'outra' })).toBeNull();
  });

  it('a falta ao custo não é compensada por sobras', () => {
    const report = parseStockUpdateReport(count)!;
    expect(report.type === 'count' && countShortageCents(report.items)).toBe(5000);
  });

  it('assunto diz o que foi e se bate; o corpo traz partida, entrada, vendas e quem', () => {
    const report = parseStockUpdateReport(count)!;
    const { subject, html } = stockUpdateEmail(report, 'Marca', []);
    expect(subject).toBe('Contagem de abertura — Maputo · 1 diferença');
    expect(html).toContain('Falta 2');
    expect(html).toContain('30 vendido em 22 vendas');
    expect(html).toContain('+60 entrou');
    expect(html).toContain('primeira contagem');
    expect(html).toContain('Entrada +60');
    // A nota da entrada sem o "Entrada · " que o rótulo já diz.
    expect(html).toContain('>padaria</span>');
    expect(html).not.toContain('Entrada · padaria');
    // Nomes vêm da BD: escapados.
    expect(html).toContain('Ana &lt;Caixa&gt;');
    expect(html).not.toContain('<Caixa>');
    expect(html).toContain('O site mostra tudo');
  });

  it('a entrada diz o antes e o depois; o que o site esconde vai no fim', () => {
    const report = parseStockUpdateReport({
      type: 'receipt',
      id: 'r1',
      store_id: 's1',
      store_name: 'Maputo',
      store_slug: 'maputo',
      by_user_id: 'u1',
      by_name: 'Ana',
      created_at: '2026-12-04T19:05:00Z',
      note: 'Padaria',
      items: [{ ingredient_id: 'i1', name: 'Pao de Brioche', unit: 'un', qty: 60, qty_before: -9, qty_after: 51 }],
    })!;
    const { subject, html } = stockUpdateEmail(report, 'Marca', [
      { nome: 'Batata Frita', falta: ['Batata (saquinho)'] },
    ]);
    expect(subject).toBe('Entrada de mercadoria — Maputo · 1 item');
    expect(html).toContain('+60');
    expect(html).toContain('−9');
    expect(html).toContain('Padaria');
    expect(html).toContain('O site ainda esconde 1 produto');
    expect(html).toContain('Batata Frita');
  });

  it('sem saber o que o site esconde, o e-mail sai na mesma sem essa parte', () => {
    const report = parseStockUpdateReport(count)!;
    const { html } = stockUpdateEmail(report, 'Marca', null);
    expect(html).not.toContain('O site');
  });
});
