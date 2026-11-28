import { NextResponse } from 'next/server';

import { getBrand } from '@/lib/brand/server';
import { parseCashDayReport } from '@/lib/cash/day';
import { buildCashDayPdf } from '@/lib/cash/report';
import { cashClientFromRequest } from '@/lib/cash/server-client';
import { pdfBrandFrom } from '@/lib/pdf/kit';

/**
 * O PDF de um fecho do dia, lido do `report` que o `close_cash_day` congelou.
 * Corre como o utilizador: a RLS de `cash_day_closes` decide quem vê que loja.
 */
export async function GET(
  request: Request,
  { params }: { params: { id: string } },
) {
  const auth = await cashClientFromRequest(request);
  if (!auth) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });
  const { supabase } = auth;

  const { data: day, error } = await supabase
    .from('cash_day_closes')
    .select('id,store_id,business_date,report')
    .eq('id', params.id)
    .single();
  if (error || !day) {
    return NextResponse.json({ error: 'Fecho do dia não encontrado nesta loja.' }, { status: 404 });
  }
  const report = parseCashDayReport(day.report);
  if (!report) {
    // Um total do dia errado com ar de certo é pior do que "não foi possível".
    return NextResponse.json({ error: 'O relatório deste fecho não se consegue ler.' }, { status: 422 });
  }

  const { data: store } = await supabase.from('stores').select('name,short_name,address').eq('id', day.store_id).single();
  const pdf = await buildCashDayPdf(
    {
      id: day.id,
      report,
      store_short_name: store?.short_name ?? 'Loja',
      store_name: store?.name ?? null,
      store_address: store?.address ?? null,
    },
    pdfBrandFrom(await getBrand()),
  );
  const safeStore = (store?.short_name ?? 'loja').toLowerCase().replace(/[^a-z0-9]+/g, '-');

  return new NextResponse(Buffer.from(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="fecho-do-dia-${safeStore}-${day.business_date}.pdf"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
