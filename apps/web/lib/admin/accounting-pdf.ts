/**
 * O resumo de vendas do período em PDF — a folha que se entrega ao contabilista
 * junto com o CSV.
 *
 * Lê as mesmas linhas da exportação (`export_sales_for_accounting`, um pagamento
 * por linha). Só agrega: recebido, devolvido, por meio, por canal, por loja e
 * por dia. A lista pagamento a pagamento fica no CSV, que é o que se importa.
 * Não é documento fiscal e não o diz ser.
 */

import { z } from 'zod';

import { CONTENT, MARGIN, PdfDoc, pdfDate, pdfInt, pdfMT, type PdfBrand, type PdfOptions } from '../pdf/kit';
import { exportRowSchema, type ExportRow } from './accounting-export';

const METHOD_LABEL: Record<string, string> = {
  cash: 'Dinheiro',
  mpesa: 'M-Pesa',
  emola: 'e-Mola',
  credit_card: 'Cartão',
};
const CHANNEL_LABEL: Record<string, string> = {
  delivery: 'Site · entrega',
  pickup: 'Site · levantamento',
  counter: 'Balcão',
  dine_in: 'Mesa',
};
const label = (map: Record<string, string>, key: string) => map[key] ?? key;

export type AccountingPdfInput = {
  rows: unknown[];
  /** "HAWSMASH Maputo" ou "Todas as lojas". */
  storeLabel: string;
  /** Datas de Maputo, inclusivas: `2026-11-01` a `2026-11-27`. */
  fromDate: string;
  toDate: string;
};

type Totals = { orders: Set<string>; confirmed: number; refunded: number; cash: number; digital: number };
const emptyTotals = (): Totals => ({ orders: new Set(), confirmed: 0, refunded: 0, cash: 0, digital: 0 });

function add(totals: Totals, row: ExportRow, orderKey: string) {
  if (row.payment_status === 'confirmed') {
    totals.confirmed += row.payment_amount_cents;
    totals.orders.add(orderKey);
    if (row.payment_method === 'cash') totals.cash += row.payment_amount_cents;
    else totals.digital += row.payment_amount_cents;
  } else {
    totals.refunded += row.payment_amount_cents;
  }
}

export async function buildAccountingPdf(
  input: AccountingPdfInput,
  brand: PdfBrand,
  options: PdfOptions = {},
): Promise<Uint8Array> {
  const rows = z.array(exportRowSchema).parse(input.rows);
  const period = input.fromDate === input.toDate ? pdfDate(input.fromDate) : `${pdfDate(input.fromDate)} a ${pdfDate(input.toDate)}`;

  const all = emptyTotals();
  const byDay = new Map<string, Totals>();
  const byStore = new Map<string, Totals>();
  const byMethod = new Map<string, number>();
  const byChannel = new Map<string, number>();
  for (const row of rows) {
    const orderKey = `${row.store_name}|${row.order_number}`;
    add(all, row, orderKey);
    const day = byDay.get(row.sale_date) ?? emptyTotals();
    add(day, row, orderKey);
    byDay.set(row.sale_date, day);
    const store = byStore.get(row.store_name) ?? emptyTotals();
    add(store, row, orderKey);
    byStore.set(row.store_name, store);
    if (row.payment_status === 'confirmed') {
      byMethod.set(row.payment_method, (byMethod.get(row.payment_method) ?? 0) + row.payment_amount_cents);
      byChannel.set(row.channel, (byChannel.get(row.channel) ?? 0) + row.payment_amount_cents);
    }
  }
  const net = all.confirmed - all.refunded;
  const orders = all.orders.size;

  const doc = await PdfDoc.create(
    brand,
    {
      kind: 'RESUMO DE VENDAS  ·  CONTABILIDADE',
      title: input.storeLabel,
      lines: [`Período ${period}`, `${pdfInt(rows.length)} ${rows.length === 1 ? 'pagamento' : 'pagamentos'}`],
      running: `Resumo de vendas  ·  ${input.storeLabel}  ·  ${period}`,
      footerNote: 'Relatório de gestão. Não substitui os documentos fiscais.',
    },
    { title: `Resumo de vendas — ${brand.name} — ${period}`, subject: input.storeLabel },
    options,
  );

  doc.infoRow(
    [
      ['Período', period],
      ['Dias com vendas', pdfInt(byDay.size)],
      ['Lojas', pdfInt(byStore.size)],
      ['Moeda', 'Metical (MZN)'],
    ],
    [170, 110, 80, CONTENT - 360],
  );

  doc.cards([
    ['Recebido', pdfMT(all.confirmed), 'pagamentos confirmados'],
    ['Pedidos', pdfInt(orders), 'com pagamento confirmado'],
    ['Ticket médio', pdfMT(orders ? Math.round(all.confirmed / orders / 100) * 100 : 0), 'por pedido'],
    ['Devolvido', pdfMT(all.refunded), 'anulações'],
  ]);

  if (rows.length === 0) {
    doc.note(doc.tones.neutral, 'Sem vendas', 'Não há pagamentos confirmados nem devolvidos neste período.');
  } else {
    // Meios e canais, lado a lado.
    const gap = 24;
    const width = (CONTENT - gap) / 2;
    const methods = ['cash', 'mpesa', 'emola', 'credit_card', ...[...byMethod.keys()].filter((key) => !(key in METHOD_LABEL))];
    const channels = [...byChannel.entries()].sort((a, b) => b[1] - a[1]);
    doc.ensure(24 + Math.max(methods.length, channels.length) * 26 + 20);
    const top = doc.y;
    doc.section('Por meio de pagamento', { x: MARGIN, width });
    const leftEnd = doc.bars(MARGIN, width, doc.y, methods.map((key) => [label(METHOD_LABEL, key), byMethod.get(key) ?? 0]));
    doc.y = top;
    doc.section('Por canal', { x: MARGIN + width + gap, width });
    const rightEnd = doc.bars(MARGIN + width + gap, width, doc.y, channels.map(([key, value]) => [label(CHANNEL_LABEL, key), value]));
    doc.y = Math.min(leftEnd, rightEnd) - 10;

    if (byStore.size > 1) {
      doc.table({
        title: 'Por loja',
        columns: [
          { label: 'Loja', width: CONTENT - 70 - 110 - 100 - 110 },
          { label: 'Pedidos', width: 70, align: 'right' },
          { label: 'Recebido', width: 110, align: 'right' },
          { label: 'Devolvido', width: 100, align: 'right', muted: true },
          { label: 'Líquido', width: 110, align: 'right', bold: true },
        ],
        rows: [...byStore.entries()]
          .sort((a, b) => a[0].localeCompare(b[0], 'pt'))
          .map(([name, totals]) => [
            { text: name, bold: true },
            pdfInt(totals.orders.size),
            pdfMT(totals.confirmed),
            totals.refunded ? `-${pdfMT(totals.refunded)}` : pdfMT(0),
            pdfMT(totals.confirmed - totals.refunded),
          ]),
      });
    }

    doc.table({
      title: 'Por dia',
      aside: `${pdfInt(byDay.size)} ${byDay.size === 1 ? 'dia' : 'dias'}`,
      columns: [
        { label: 'Data', width: 86, bold: true },
        { label: 'Pedidos', width: 62, align: 'right' },
        { label: 'Dinheiro', width: 92, align: 'right' },
        { label: 'Digital', width: 92, align: 'right' },
        { label: 'Devolvido', width: CONTENT - 86 - 62 - 92 - 92 - 100, align: 'right', muted: true },
        { label: 'Líquido', width: 100, align: 'right', bold: true },
      ],
      rows: [...byDay.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([date, totals]) => [
          pdfDate(date),
          pdfInt(totals.orders.size),
          pdfMT(totals.cash),
          pdfMT(totals.digital),
          totals.refunded ? `-${pdfMT(totals.refunded)}` : pdfMT(0),
          pdfMT(totals.confirmed - totals.refunded),
        ]),
    });

    doc.note(doc.tones.neutral, 'Sobre este resumo', [
      'Valores dos pagamentos confirmados e devolvidos de pedidos criados no período, à hora de Maputo. "Digital" junta M-Pesa, e-Mola e cartão. Os pedidos do site pagos por comprovativo entram pelo total do pedido, no meio que o cliente usou.',
      'A lista completa, pagamento a pagamento, está no CSV da mesma exportação. A emissão fiscal faz-se no software certificado.',
    ]);

    doc.summary(
      [
        { label: 'Recebido', value: pdfMT(all.confirmed) },
        { sign: '-', label: 'Devolvido', value: all.refunded ? `-${pdfMT(all.refunded)}` : pdfMT(0) },
        { sign: '=', label: 'Líquido do período', value: pdfMT(net), strong: true },
      ],
      { withSignatures: true },
    );
  }

  doc.signatures([
    ['Preparado por', ''],
    ['Recebido por (contabilista)', ''],
  ]);
  return doc.save();
}
