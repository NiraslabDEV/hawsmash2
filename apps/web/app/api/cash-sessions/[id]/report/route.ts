import { NextResponse } from 'next/server';

import { buildCashClosePdf, cashCloseReportFromSession, type CashReportMovement } from '@/lib/cash/report';
import { getBrand } from '@/lib/brand/server';
import { pdfBrandFrom } from '@/lib/pdf/kit';
import { cashClientFromRequest } from '@/lib/cash/server-client';

export async function GET(
  request: Request,
  { params }: { params: { id: string } },
) {
  const auth = await cashClientFromRequest(request);
  if (!auth) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  const { supabase } = auth;

  const { data: session, error } = await supabase
    .from('cash_sessions')
    .select('id,store_id,shift_label,opened_at,closed_at,opening_float_cents,counted_cash_cents,difference_cents,difference_reason,opened_by,closed_by,report')
    .eq('id', params.id)
    .single();
  if (error || !session) {
    return NextResponse.json({ error: 'Sessão não encontrada nesta loja.' }, { status: 404 });
  }
  if (!session.closed_at) {
    return NextResponse.json({ error: 'A sessão ainda está aberta.' }, { status: 409 });
  }

  // O que rodeia o relatório congelado — nomes, morada, movimentos. Tudo
  // best-effort: sem isto o PDF sai na mesma, só mais curto.
  const [{ data: store }, { data: movementRows }] = await Promise.all([
    supabase.from('stores').select('name,short_name,address').eq('id', session.store_id).single(),
    supabase
      .from('cash_movements')
      .select('type,amount_cents,reason,created_at,created_by')
      .eq('session_id', session.id)
      .order('created_at'),
  ]);
  const movements = (movementRows ?? []) as Array<Omit<CashReportMovement, 'by_name'> & { created_by: string | null }>;
  const userIds = [...new Set([session.opened_by, session.closed_by, ...movements.map((m) => m.created_by)].filter(Boolean))] as string[];
  const { data: people } = userIds.length
    ? await supabase.from('staff_profiles').select('user_id,full_name').in('user_id', userIds)
    : { data: [] as Array<{ user_id: string; full_name: string | null }> };
  const nameOf = (id: string | null | undefined) =>
    (id && (people ?? []).find((person) => person.user_id === id)?.full_name) || null;

  const report = {
    ...cashCloseReportFromSession(session, store?.short_name ?? 'Loja', nameOf(session.closed_by)),
    store_name: store?.name ?? null,
    store_address: store?.address ?? null,
    opened_by_name: nameOf(session.opened_by),
    movements: movements.map(({ created_by, ...movement }) => ({ ...movement, by_name: nameOf(created_by) })),
  };
  const brand = await getBrand();
  const pdf = await buildCashClosePdf(report, pdfBrandFrom(brand));
  const safeStore = (store?.short_name ?? 'loja').toLowerCase().replace(/[^a-z0-9]+/g, '-');

  return new NextResponse(Buffer.from(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="fecho-caixa-${safeStore}-${session.id}.pdf"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
