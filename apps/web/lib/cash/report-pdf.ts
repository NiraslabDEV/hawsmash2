/**
 * Os PDFs do caixa: fecho de turno e fecho do dia.
 *
 * Lêem só o que o fecho congelou; não recalculam vendas. O desenho é o do kit
 * (`lib/pdf/kit.ts`), comum a todos os documentos do sistema.
 */

import type { CashSold } from '@delivery/receipt';

import {
  CONTENT,
  MARGIN,
  PdfDoc,
  drawerVerdict,
  pdfDate,
  pdfDateTime,
  pdfDuration,
  pdfInt,
  pdfMT,
  pdfSignedMT,
  pdfTime,
  percent,
  shortDocId,
  type PdfBrand,
  type PdfOptions,
} from '../pdf/kit';
import type { CashDayReport } from './day';
import type { CashCloseReport } from './report';

export { pdfMT, pdfSafe } from '../pdf/kit';
export type CashPdfBrand = PdfBrand;
export type CashPdfOptions = PdfOptions;

const FOOTER_NOTE = 'Documento interno de controlo de caixa. Não é factura.';

const MOVEMENT_LABEL: Record<string, string> = {
  sangria: 'Sangria',
  reforco: 'Reforço',
  despesa: 'Despesa',
  troco_inicial: 'Troco inicial',
};
const MOVEMENT_SIGN: Record<string, 1 | -1> = { sangria: -1, despesa: -1, reforco: 1, troco_inicial: 1 };

type Payments = { cash: number; mpesa: number; emola: number; credit_card: number };

const asBrand = (brand: PdfBrand | string): PdfBrand => (typeof brand === 'string' ? { name: brand } : brand);

function verdictBand(doc: PdfDoc, difference: number, counted: number, expected: number | null, countedLabel: string) {
  const tone = drawerVerdict(doc, difference);
  if (difference === 0) {
    doc.verdict(tone, 'CAIXA CERTO', 'A contagem bate com o esperado na gaveta.', `${pdfMT(counted)} ${countedLabel}`);
    return;
  }
  const detail =
    expected === null
      ? 'Soma das diferenças dos turnos; o motivo de cada uma está abaixo.'
      : `Contado ${pdfMT(counted)} para ${pdfMT(expected)} esperados.`;
  doc.verdict(tone, difference < 0 ? 'FALTA NA GAVETA' : 'SOBRA NA GAVETA', detail, pdfSignedMT(difference));
}

/** Gaveta (esquerda) e meios de pagamento (direita), lado a lado. */
function drawerAndPayments(
  doc: PdfDoc,
  drawerTitle: string,
  drawerRows: Parameters<PdfDoc['ledger']>[3],
  payments: Payments,
  totalBilled: number,
) {
  const gap = 24;
  const width = (CONTENT - gap) / 2;
  const leftX = MARGIN;
  const rightX = MARGIN + width + gap;
  doc.ensure(24 + Math.max(drawerRows.length * 20 + 20, 4 * 26 + 50));
  const top = doc.y;
  doc.section(drawerTitle, { x: leftX, width });
  const leftEnd = doc.ledger(leftX, width, doc.y, drawerRows);

  doc.y = top;
  doc.section('Como pagaram', { x: rightX, width });
  let right = doc.bars(rightX, width, doc.y, [
    ['Dinheiro', payments.cash],
    ['M-Pesa', payments.mpesa],
    ['e-Mola', payments.emola],
    ['Cartão', payments.credit_card],
  ]);
  doc.hr(rightX, right + 10, width);
  right -= 4;
  doc.text('Total facturado', rightX, right, { size: 10, font: doc.fonts.bold });
  doc.text(pdfMT(totalBilled), rightX + width, right, { size: 10, font: doc.fonts.bold, align: 'right' });
  right -= 15;
  const digital = payments.mpesa + payments.emola + payments.credit_card;
  doc.text(`Fora da gaveta (M-Pesa, e-Mola, cartão): ${pdfMT(digital)}`, rightX, right, { size: 7.5, color: doc.colors.muted, maxWidth: width });
  right -= 12;

  doc.y = Math.min(leftEnd, right) - 14;
}

/** A tabela de artigos e a conta que os liga ao total dos pedidos. */
function soldTable(doc: PdfDoc, sold: CashSold, scope: 'turno' | 'dia') {
  const units = sold.items.reduce((sum, item) => sum + item.qty, 0);
  const aside = sold.items.length
    ? `${sold.items.length} ${sold.items.length === 1 ? 'artigo' : 'artigos'}  ·  ${pdfInt(units)} ${units === 1 ? 'unidade' : 'unidades'}`
    : undefined;
  doc.table({
    title: 'Artigos vendidos',
    aside,
    empty: `Nenhum artigo vendido neste ${scope}.`,
    columns: [
      { label: 'Qtd', width: 46, align: 'right', bold: true },
      { label: 'Artigo', width: CONTENT - 46 - 90 - 96 },
      { label: '% do valor', width: 90, align: 'right', muted: true },
      { label: 'Valor', width: 96, align: 'right' },
    ],
    rows: sold.items.map((item) => [
      String(item.qty),
      { text: item.name, sub: item.variant },
      percent(item.total_cents, sold.items_total_cents),
      pdfMT(item.total_cents),
    ]),
  });
  const rows: Parameters<PdfDoc['summary']>[0] = [{ label: 'Total dos artigos', value: pdfMT(sold.items_total_cents) }];
  if (sold.delivery_fees_cents > 0) rows.push({ sign: '+', label: 'Taxas de entrega', value: pdfMT(sold.delivery_fees_cents) });
  if (sold.discounts_cents > 0) rows.push({ sign: '-', label: 'Descontos', value: `-${pdfMT(sold.discounts_cents)}` });
  rows.push({
    sign: '=',
    label: 'Total dos pedidos',
    value: pdfMT(sold.items_total_cents + sold.delivery_fees_cents - sold.discounts_cents),
    strong: true,
  });
  doc.summary(rows, { withSignatures: true });
}

// ── fecho de turno ──────────────────────────────────────────────────────────

export async function buildCashClosePdf(
  report: CashCloseReport,
  brandInput: PdfBrand | string,
  options: PdfOptions = {},
): Promise<Uint8Array> {
  const brand = asBrand(brandInput);
  const storeTitle = report.store_name || `${brand.name} ${report.store_short_name}`;
  const doc = await PdfDoc.create(
    brand,
    {
      kind: 'FECHO DE CAIXA  ·  TURNO',
      title: storeTitle,
      lines: [report.shift_label, report.store_address],
      number: `N.º ${shortDocId(report.session_id)}`,
      running: `Fecho de caixa  ·  ${storeTitle}  ·  ${report.shift_label}`,
      footerNote: FOOTER_NOTE,
    },
    { title: `Fecho de Caixa — ${brand.name} ${report.store_short_name}`, subject: report.shift_label },
    options,
  );

  const opener = report.opened_by_name?.trim();
  const closer = report.closed_by_name?.trim();
  const people: [string, string] =
    opener && closer && opener !== closer ? ['Abriu  ·  Fechou', `${opener}  ·  ${closer}`] : ['Operador', closer || opener || '—'];
  doc.infoRow(
    [
      ['Abertura', pdfDateTime(report.opened_at)],
      ['Fecho', pdfDateTime(report.closed_at)],
      ['Duração', pdfDuration(report.opened_at, report.closed_at)],
      people,
    ],
    [118, 118, 80, CONTENT - 316],
  );

  const diff = report.difference_cents;
  verdictBand(doc, diff, report.counted_cash_cents, report.expected_cash_cents, 'contados');

  const average = report.total_pedidos > 0 ? Math.round(report.total_faturado_cents / report.total_pedidos) : 0;
  doc.cards([
    ['Total facturado', pdfMT(report.total_faturado_cents), 'todos os meios'],
    ['Pedidos', pdfInt(report.total_pedidos), report.total_pedidos === 1 ? 'pedido no turno' : 'pedidos no turno'],
    ['Ticket médio', pdfMT(average), 'por pedido'],
    ['Dinheiro contado', pdfMT(report.counted_cash_cents), 'na gaveta ao fechar'],
  ]);

  const troco = report.troco_inicial_cents ?? 0;
  drawerAndPayments(
    doc,
    'Conferência da gaveta',
    [
      { label: 'Fundo inicial', value: pdfMT(report.opening_float_cents), dim: !report.opening_float_cents },
      { sign: '+', label: 'Vendas em dinheiro', value: pdfMT(report.cash_sales_cents), dim: !report.cash_sales_cents },
      { sign: '+', label: 'Reforços', value: pdfMT(report.reforco_cents), dim: !report.reforco_cents },
      ...(troco > 0 ? [{ sign: '+', label: 'Troco inicial', value: pdfMT(troco) }] : []),
      { sign: '-', label: 'Sangrias', value: pdfMT(report.sangria_cents), dim: !report.sangria_cents },
      { sign: '-', label: 'Despesas', value: pdfMT(report.despesa_cents), dim: !report.despesa_cents },
      { sign: '=', label: 'Esperado na gaveta', value: pdfMT(report.expected_cash_cents), strong: true, ruleBefore: true },
      { label: 'Contado', value: pdfMT(report.counted_cash_cents), strong: true },
      { label: 'Diferença', value: pdfSignedMT(diff), tone: drawerVerdict(doc, diff) },
    ],
    report.payments,
    report.total_faturado_cents,
  );

  if (report.difference_reason?.trim()) doc.note(drawerVerdict(doc, diff), 'Motivo da diferença', report.difference_reason);

  const movements = report.movements ?? [];
  if (movements.length) {
    doc.table({
      title: 'Movimentos da gaveta',
      aside: `${movements.length} ${movements.length === 1 ? 'movimento' : 'movimentos'}`,
      columns: [
        { label: 'Hora', width: 56 },
        { label: 'Tipo', width: 92, bold: true },
        { label: 'Motivo', width: CONTENT - 56 - 92 - 100 },
        { label: 'Valor', width: 100, align: 'right', bold: true },
      ],
      rows: movements.map((movement) => [
        pdfTime(movement.created_at),
        MOVEMENT_LABEL[movement.type] ?? movement.type,
        { text: movement.reason, sub: movement.by_name },
        `${(MOVEMENT_SIGN[movement.type] ?? 1) < 0 ? '-' : '+'}${pdfMT(movement.amount_cents)}`,
      ]),
    });
  }

  if (report.sold) soldTable(doc, report.sold, 'turno');

  doc.signatures([
    ['Operador de caixa', closer || opener || ''],
    ['Conferido por (gerente)', ''],
  ]);
  return doc.save();
}

// ── fecho do dia ────────────────────────────────────────────────────────────

export type CashDayPdfInput = {
  id: string;
  report: CashDayReport;
  store_short_name: string;
  store_name?: string | null;
  store_address?: string | null;
};

export async function buildCashDayPdf(
  input: CashDayPdfInput,
  brandInput: PdfBrand | string,
  options: PdfOptions = {},
): Promise<Uint8Array> {
  const brand = asBrand(brandInput);
  const report = input.report;
  const storeTitle = input.store_name || `${brand.name} ${input.store_short_name}`;
  const day = pdfDate(report.business_date);
  const shiftsLabel = report.shifts_count === 1 ? '1 turno' : `${report.shifts_count} turnos`;
  const doc = await PdfDoc.create(
    brand,
    {
      kind: 'FECHO DO DIA',
      title: storeTitle,
      lines: [`Dia de trabalho ${day}  ·  ${shiftsLabel}`, input.store_address],
      number: `N.º ${shortDocId(input.id)}`,
      running: `Fecho do dia  ·  ${storeTitle}  ·  ${day}`,
      footerNote: FOOTER_NOTE,
    },
    { title: `Fecho do Dia — ${brand.name} ${input.store_short_name} — ${day}`, subject: `Dia de trabalho ${day}` },
    options,
  );

  doc.infoRow(
    [
      ['Dia de trabalho', day],
      ['Primeiro turno', pdfDateTime(report.first_opened_at)],
      ['Último turno fechou', pdfDateTime(report.last_shift_closed_at)],
      ['Dia fechado por', report.closed_by_name || '—'],
    ],
    [100, 120, 130, CONTENT - 350],
  );

  const diff = report.difference_cents;
  verdictBand(doc, diff, report.closing_cash_cents, null, 'na gaveta');

  const average = report.total_pedidos > 0 ? Math.round(report.total_faturado_cents / report.total_pedidos) : 0;
  doc.cards([
    ['Total facturado', pdfMT(report.total_faturado_cents), 'todos os meios'],
    ['Pedidos', pdfInt(report.total_pedidos), shiftsLabel],
    ['Ticket médio', pdfMT(average), 'por pedido'],
    ['Na gaveta ao fechar', pdfMT(report.closing_cash_cents), 'contagem do último turno'],
  ]);

  drawerAndPayments(
    doc,
    'A gaveta no dia',
    [
      { label: 'Fundo no início', value: pdfMT(report.opening_float_cents), dim: !report.opening_float_cents },
      { sign: '+', label: 'Vendas em dinheiro', value: pdfMT(report.cash_sales_cents), dim: !report.cash_sales_cents },
      { sign: '+', label: 'Reforços', value: pdfMT(report.reforco_cents), dim: !report.reforco_cents },
      ...(report.troco_inicial_cents > 0 ? [{ sign: '+', label: 'Troco inicial', value: pdfMT(report.troco_inicial_cents) }] : []),
      { sign: '-', label: 'Sangrias', value: pdfMT(report.sangria_cents), dim: !report.sangria_cents },
      { sign: '-', label: 'Despesas', value: pdfMT(report.despesa_cents), dim: !report.despesa_cents },
      { label: 'Na gaveta ao fechar', value: pdfMT(report.closing_cash_cents), strong: true, ruleBefore: true },
      { label: 'Diferença do dia', value: pdfSignedMT(diff), tone: drawerVerdict(doc, diff) },
    ],
    report.payments,
    report.total_faturado_cents,
  );

  doc.table({
    title: 'Turnos do dia',
    aside: shiftsLabel,
    minRows: report.shifts.length,
    columns: [
      { label: '#', width: 26, align: 'right', bold: true },
      { label: 'Período e pessoas', width: CONTENT - 26 - 56 - 92 - 92 - 84 },
      { label: 'Pedidos', width: 56, align: 'right' },
      { label: 'Facturado', width: 92, align: 'right' },
      { label: 'Contado', width: 92, align: 'right' },
      { label: 'Diferença', width: 84, align: 'right', bold: true },
    ],
    rows: report.shifts.map((shift, index) => {
      const who =
        shift.opened_by_name && shift.closed_by_name && shift.opened_by_name !== shift.closed_by_name
          ? `${shift.opened_by_name} / ${shift.closed_by_name}`
          : shift.closed_by_name || shift.opened_by_name || '';
      return [
        String(index + 1),
        { text: `${pdfTime(shift.opened_at)} - ${pdfTime(shift.closed_at)}`, sub: who },
        pdfInt(shift.total_pedidos),
        pdfMT(shift.total_faturado_cents),
        pdfMT(shift.counted_cash_cents),
        { text: pdfSignedMT(shift.difference_cents), color: drawerVerdict(doc, shift.difference_cents).fg },
      ];
    }),
  });

  const reasons = report.shifts
    .map((shift, index) => (shift.difference_reason?.trim() ? `Turno ${index + 1} (${pdfSignedMT(shift.difference_cents)}): ${shift.difference_reason.trim()}` : null))
    .filter((line): line is string => !!line);
  if (reasons.length) doc.note(drawerVerdict(doc, diff), 'Motivos das diferenças', reasons);

  if (report.sold) soldTable(doc, report.sold, 'dia');

  doc.signatures([
    ['Responsável do dia', report.closed_by_name || ''],
    ['Conferido por (dono)', ''],
  ]);
  return doc.save();
}
