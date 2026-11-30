import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { getBrand } from '@/lib/brand/server';
import { pdfBrandFrom } from '@/lib/pdf/kit';
import { buildSalesMonthPdf } from '@/lib/reports/sales-month-pdf';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  store_id: z.union([z.literal('all'), z.string().uuid()]).default('all'),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
});
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Authorization', 'X-Content-Type-Options': 'nosniff' };
const fail = (error: string, status: number) => NextResponse.json({ error }, { status, headers });

/**
 * O relatório mensal de vendas em PDF. Mesmo contrato da exportação do
 * contabilista: Bearer do painel, a RPC corre como o próprio utilizador (dono
 * para "todas as lojas", gerente só as suas) e nunca com service_role.
 */
export async function GET(request: Request) {
  const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) return fail('Autenticação necessária. Volte a entrar no painel.', 401);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return fail('Relatório temporariamente indisponível.', 503);

  const supabase = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  try {
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) return fail('A sessão expirou. Volte a entrar no painel.', 401);
    const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) return fail('Escolha a loja e o mês do relatório.', 400);
    const query = parsed.data;

    const { data, error } = await supabase.rpc('get_monthly_sales_report', {
      p_month: `${query.month}-01`,
      p_store_id: query.store_id === 'all' ? null : query.store_id,
    });
    if (error) {
      if (error.code === 'P0403' || error.message.includes('report_access_denied')) return fail('Não tem permissão para o relatório desta loja.', 403);
      if (error.code === 'P0020' || error.code === 'PGRST301') return fail('A sessão expirou. Volte a entrar no painel.', 401);
      if (error.code === 'PGRST202') return fail('O relatório mensal ainda não está activo nesta instalação.', 503);
      return fail('Não foi possível ler as vendas do mês. Tente novamente.', 503);
    }

    const pdf = await buildSalesMonthPdf(data, pdfBrandFrom(await getBrand()));
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        ...headers,
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="relatorio-vendas-${query.month}.pdf"`,
      },
    });
  } catch {
    // Não expor detalhes internos nem devolver um ficheiro parcial.
    return fail('Não foi possível gerar o relatório. Tente novamente.', 503);
  }
}
