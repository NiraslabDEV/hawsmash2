import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { buildAccountingPdf } from '../../admin/accounting-pdf';
import { buildCashDayPdf } from '../../cash/report-pdf';
import type { CashDayReport } from '../../cash/day';
import { pdfBrandFrom, pdfDate, pdfDuration, pdfSignedMT, percent } from '../kit';

const brand = { name: 'Casa Teste', legalName: 'Casa Teste, Lda', nuit: '400000000', accent: '#e5a93c' };
const at = { generatedAt: new Date('2026-11-27T21:00:00Z') };

const day: CashDayReport = {
  day_close_id: '00000000-0000-4000-8000-000000000901',
  business_date: '2026-11-27',
  shifts_count: 2,
  first_opened_at: '2026-11-27T08:00:00Z',
  last_shift_closed_at: '2026-11-27T20:50:00Z',
  closed_at: '2026-11-27T20:51:00Z',
  closed_by_name: 'Gerente',
  opening_float_cents: 50000,
  closing_cash_cents: 120000,
  total_pedidos: 80,
  total_faturado_cents: 6000000,
  payments: { cash: 1000000, mpesa: 3000000, emola: 1000000, credit_card: 1000000 },
  cash_sales_cents: 1000000,
  sangria_cents: 900000,
  reforco_cents: 0,
  despesa_cents: 15000,
  troco_inicial_cents: 0,
  difference_cents: -15000,
  shifts: [
    { session_id: 'a', shift_label: 'Manhã', opened_at: '2026-11-27T08:00:00Z', closed_at: '2026-11-27T14:00:00Z', opened_by_name: 'Ana', closed_by_name: 'Ana', opening_float_cents: 50000, expected_cash_cents: 400000, counted_cash_cents: 400000, difference_cents: 0, difference_reason: null, total_pedidos: 30, total_faturado_cents: 2000000 },
    { session_id: 'b', shift_label: 'Noite', opened_at: '2026-11-27T14:00:00Z', closed_at: '2026-11-27T20:50:00Z', opened_by_name: 'Rui', closed_by_name: 'Rui', opening_float_cents: 50000, expected_cash_cents: 135000, counted_cash_cents: 120000, difference_cents: -15000, difference_reason: 'Troco a mais', total_pedidos: 50, total_faturado_cents: 4000000 },
  ],
  sold: { items: [{ name: 'Smash 🍔', variant: 'WAGYU', qty: 80, total_cents: 5800000 }], items_total_cents: 5800000, delivery_fees_cents: 200000, discounts_cents: 0 },
};

const row = (over: Record<string, unknown> = {}) => ({
  store_name: 'Maputo', sale_date: '2026-11-27', sale_time: '12:00', order_number: 'MPT-1', daily_number: 1,
  channel: 'counter', order_status: 'delivered', customer_name: 'Cliente', customer_phone: null,
  subtotal_cents: 100000, delivery_fee_cents: 0, order_total_cents: 100000,
  payment_method: 'cash', payment_amount_cents: 100000, payment_status: 'confirmed', payment_reference: null,
  ...over,
});

describe('PDFs do sistema (kit comum)', () => {
  it('fecho do dia: PDF válido, com título do dia', async () => {
    const bytes = await buildCashDayPdf({ id: day.day_close_id!, report: day, store_short_name: 'Maputo' }, brand, at);
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getTitle()).toContain('Fecho do Dia');
    expect(pdf.getTitle()).toContain('27/11/2026');
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it('resumo para o contabilista: agrega lojas e dias, aceita período vazio', async () => {
    const rows = [
      row(),
      row({ order_number: 'MPT-2', payment_method: 'mpesa', channel: 'delivery' }),
      row({ order_number: 'MTL-1', store_name: 'Matola', sale_date: '2026-11-26', payment_status: 'refunded' }),
    ];
    const pdf = await PDFDocument.load(
      await buildAccountingPdf({ rows, storeLabel: 'Todas as lojas', fromDate: '2026-11-01', toDate: '2026-11-27' }, brand, at),
    );
    expect(pdf.getTitle()).toContain('Resumo de vendas');
    const empty = await PDFDocument.load(
      await buildAccountingPdf({ rows: [], storeLabel: 'Maputo', fromDate: '2026-11-27', toDate: '2026-11-27' }, brand, at),
    );
    expect(empty.getPageCount()).toBe(1);
  });

  it('o resumo recusa linhas fora do contrato da exportação', async () => {
    await expect(
      buildAccountingPdf({ rows: [row({ payment_amount_cents: 1.5 })], storeLabel: 'x', fromDate: '2026-11-01', toDate: '2026-11-01' }, brand),
    ).rejects.toThrow();
  });

  it('formatos de apresentação', () => {
    expect(pdfSignedMT(15000)).toBe('+150 MT');
    expect(pdfSignedMT(-15000)).toBe('-150 MT');
    expect(pdfSignedMT(0)).toBe('0 MT');
    expect(percent(1, 3)).toBe('33,3%');
    expect(percent(5, 0)).toBe('0%');
    expect(pdfDate('2026-11-27')).toBe('27/11/2026');
    expect(pdfDuration('2026-11-27T08:05:00Z', '2026-11-27T20:50:00Z')).toBe('12h 45min');
    expect(pdfBrandFrom({ name: 'X', theme: { gold: '#111111' } }).accent).toBe('#111111');
  });
});
