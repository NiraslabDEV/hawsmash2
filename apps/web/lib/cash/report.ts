import { cents, formatMT } from '@delivery/core';
import { parseCashSold, type CashSold } from '@delivery/receipt';

import { businessDateLabel, dayShiftsLabel, type CashDayReport } from './day';

export { buildCashClosePdf, buildCashDayPdf, type CashPdfBrand } from './report-pdf';

export type CashCloseReport = {
  session_id: string;
  store_id: string;
  store_short_name: string;
  shift_label: string;
  opened_at: string;
  closed_at: string;
  opening_float_cents: number;
  cash_sales_cents: number;
  sangria_cents: number;
  reforco_cents: number;
  despesa_cents: number;
  expected_cash_cents: number;
  counted_cash_cents: number;
  difference_cents: number;
  difference_reason?: string | null;
  total_pedidos: number;
  total_faturado_cents: number;
  payments: { cash: number; mpesa: number; emola: number; credit_card: number };
  closed_by_name?: string | null;
  /** Os artigos que o turno congelou (1095); null nos fechos de antes. */
  sold?: CashSold | null;
  /** Só para o PDF: o que a rota junta à volta do relatório congelado. */
  troco_inicial_cents?: number;
  store_name?: string | null;
  store_address?: string | null;
  opened_by_name?: string | null;
  movements?: CashReportMovement[];
};

export type CashReportMovement = {
  type: string;
  amount_cents: number;
  reason: string;
  created_at: string;
  by_name?: string | null;
};

type CashSessionRow = {
  id: string;
  store_id: string;
  shift_label: string;
  opened_at: string;
  closed_at: string | null;
  opening_float_cents: number;
  counted_cash_cents: number | null;
  difference_cents: number | null;
  difference_reason: string | null;
  report: unknown;
};

const amount = (value: unknown) => (Number.isInteger(value) ? (value as number) : 0);
const mt = (value: number) => formatMT(cents(value));
const signedMT = (value: number) => value < 0 ? `-${mt(Math.abs(value))}` : mt(value);
const dateTime = (iso: string) =>
  new Intl.DateTimeFormat('pt-PT', {
    timeZone: 'Africa/Maputo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));

export function cashCloseReportFromSession(
  session: CashSessionRow,
  storeShortName: string,
  closedByName?: string | null,
): CashCloseReport {
  if (!session.closed_at) throw new Error('cash_session_still_open');
  const raw = (session.report ?? {}) as Record<string, unknown>;
  const payments = (raw.payments ?? {}) as Record<string, unknown>;
  return {
    session_id: session.id,
    store_id: session.store_id,
    store_short_name: storeShortName,
    shift_label: session.shift_label,
    opened_at: session.opened_at,
    closed_at: session.closed_at,
    opening_float_cents: session.opening_float_cents,
    cash_sales_cents: amount(raw.cash_sales_cents),
    sangria_cents: amount(raw.sangria_cents),
    reforco_cents: amount(raw.reforco_cents),
    despesa_cents: amount(raw.despesa_cents),
    expected_cash_cents: amount(raw.expected_cash_cents),
    counted_cash_cents: session.counted_cash_cents ?? amount(raw.counted_cash_cents),
    difference_cents: session.difference_cents ?? amount(raw.difference_cents),
    difference_reason: session.difference_reason,
    total_pedidos: amount(raw.total_pedidos),
    total_faturado_cents: amount(raw.total_faturado_cents),
    payments: {
      cash: amount(payments.cash),
      mpesa: amount(payments.mpesa),
      emola: amount(payments.emola),
      credit_card: amount(payments.credit_card),
    },
    closed_by_name: closedByName,
    sold: parseCashSold(raw.sold),
    troco_inicial_cents: amount(raw.troco_inicial_cents),
  };
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  })[character]!);

const cell = 'padding:8px;border-bottom:1px solid #332a22';

/** Os artigos vendidos, depois do dinheiro; nada quando o fecho não traz lista. */
function soldEmailHtml(sold: CashSold | null | undefined): string {
  if (!sold) return '';
  const title = '<h2 style="color:#e5a93c;font-size:16px">Artigos vendidos</h2>';
  if (sold.items.length === 0) return `${title}<p>Nenhum artigo vendido.</p>`;
  const rows = sold.items.map((item) => [
    `${item.qty}× ${escapeHtml(item.name)}${item.variant ? ` ${escapeHtml(item.variant)}` : ''}`,
    mt(item.total_cents),
  ]);
  rows.push(['<strong>Total artigos</strong>', mt(sold.items_total_cents)]);
  if (sold.delivery_fees_cents > 0) rows.push(['Taxas de entrega', mt(sold.delivery_fees_cents)]);
  if (sold.discounts_cents > 0) rows.push(['Descontos', `-${mt(sold.discounts_cents)}`]);
  return `${title}<table style="width:100%;border-collapse:collapse">${rows.map(([label, value]) => `<tr><td style="${cell}">${label}</td><td style="${cell};text-align:right;white-space:nowrap"><strong>${value}</strong></td></tr>`).join('')}</table>`;
}

/**
 * O e-mail do fecho do turno. `extraHtml` entra depois dos artigos vendidos —
 * é onde vai o estoque do turno (1147), feito à parte por quem o conhece.
 */
export function cashCloseEmailHtml(report: CashCloseReport, brandName: string, extraHtml = ''): string {
  const rows = [
    ['Fundo inicial', mt(report.opening_float_cents)],
    ['Vendas em dinheiro', mt(report.cash_sales_cents)],
    ['Sangrias', `-${mt(report.sangria_cents)}`],
    ['Reforços', mt(report.reforco_cents)],
    ['Despesas', `-${mt(report.despesa_cents)}`],
    ['Esperado na gaveta', mt(report.expected_cash_cents)],
    ['Valor contado', mt(report.counted_cash_cents)],
    ['Diferença', signedMT(report.difference_cents)],
    ['M-Pesa', mt(report.payments.mpesa)],
    ['e-Mola', mt(report.payments.emola)],
    ['Cartão', mt(report.payments.credit_card)],
  ];
  return `<!doctype html><html lang="pt"><body style="font-family:Arial,sans-serif;background:#0a0807;color:#f6f1e6;padding:24px"><main style="max-width:560px;margin:auto;background:#151310;padding:24px;border-radius:16px"><h1 style="color:#e5a93c">${escapeHtml(brandName)} ${escapeHtml(report.store_short_name)} — Fecho de Caixa</h1><p>${escapeHtml(report.shift_label)} · ${dateTime(report.opened_at)} a ${dateTime(report.closed_at)}</p><table style="width:100%;border-collapse:collapse">${rows.map(([label, value]) => `<tr><td style="padding:8px;border-bottom:1px solid #332a22">${label}</td><td style="padding:8px;text-align:right;border-bottom:1px solid #332a22"><strong>${value}</strong></td></tr>`).join('')}</table>${report.difference_reason ? `<p><strong>Motivo da diferença:</strong> ${escapeHtml(report.difference_reason)}</p>` : ''}${soldEmailHtml(report.sold)}${extraHtml}${report.closed_by_name ? `<p>Fechado por: ${escapeHtml(report.closed_by_name)}</p>` : ''}</main></body></html>`;
}

/** O resumo do fecho do dia para o dono: os turnos, quem os fez, a soma e os artigos. */
export function cashDayEmailHtml(report: CashDayReport, storeShortName: string, brandName: string): string {
  const shifts = report.shifts
    .map((shift, index) => {
      const quem = `Abriu ${escapeHtml(shift.opened_by_name ?? '—')} · Fechou ${escapeHtml(shift.closed_by_name ?? '—')}`;
      const motivo = shift.difference_reason
        ? `<br><span style="color:#c9bcac">Motivo: ${escapeHtml(shift.difference_reason)}</span>`
        : '';
      return `<tr><td style="${cell}"><strong>${index + 1}. ${dateTime(shift.opened_at)} a ${dateTime(shift.closed_at)}</strong><br>${quem}${motivo}</td><td style="${cell};text-align:right">${mt(shift.total_faturado_cents)}<br>Contado ${mt(shift.counted_cash_cents)}<br>Diferença <strong>${signedMT(shift.difference_cents)}</strong></td></tr>`;
    })
    .join('');
  const rows = [
    ['Pedidos', String(report.total_pedidos)],
    ['Dinheiro', mt(report.payments.cash)],
    ['M-Pesa', mt(report.payments.mpesa)],
    ['e-Mola', mt(report.payments.emola)],
    ['Cartão', mt(report.payments.credit_card)],
    ['Total facturado', mt(report.total_faturado_cents)],
    ['Sangrias', `-${mt(report.sangria_cents)}`],
    ['Reforços', mt(report.reforco_cents)],
    ['Despesas', `-${mt(report.despesa_cents)}`],
    ['Fundo no início', mt(report.opening_float_cents)],
    ['Na gaveta ao fechar', mt(report.closing_cash_cents)],
    ['Diferença do dia', signedMT(report.difference_cents)],
  ];
  const fechado = report.closed_by_name ? `<p>Fechado por: ${escapeHtml(report.closed_by_name)}</p>` : '';
  return `<!doctype html><html lang="pt"><body style="font-family:Arial,sans-serif;background:#0a0807;color:#f6f1e6;padding:24px"><main style="max-width:560px;margin:auto;background:#151310;padding:24px;border-radius:16px"><h1 style="color:#e5a93c">${escapeHtml(brandName)} ${escapeHtml(storeShortName)} — Fecho do Dia</h1><p>${businessDateLabel(report.business_date)} · ${dayShiftsLabel(report.shifts_count)}</p><h2 style="color:#e5a93c;font-size:16px">Turnos</h2><table style="width:100%;border-collapse:collapse">${shifts}</table><h2 style="color:#e5a93c;font-size:16px">O dia</h2><table style="width:100%;border-collapse:collapse">${rows.map(([label, value]) => `<tr><td style="${cell}">${label}</td><td style="${cell};text-align:right"><strong>${value}</strong></td></tr>`).join('')}</table>${soldEmailHtml(report.sold)}${fechado}</main></body></html>`;
}
