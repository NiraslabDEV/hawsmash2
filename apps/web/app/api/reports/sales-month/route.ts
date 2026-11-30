import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { getBrand } from '@/lib/brand/server';
import { fetchPlaceSummary } from '@/lib/google/places';
import { pdfBrandFrom } from '@/lib/pdf/kit';
import type { GoogleLive } from '@/lib/reports/sales-month-acquisition';
import { buildSalesMonthPdf } from '@/lib/reports/sales-month-pdf';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  store_id: z.union([z.literal('all'), z.string().uuid()]).default('all'),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
});
const headers = { 'Cache-Control': 'private, no-store', Vary: 'Authorization', 'X-Content-Type-Options': 'nosniff' };
const fail = (error: string, status: number) => NextResponse.json({ error }, { status, headers });
const maputoMonth = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Maputo' }).format(date).slice(0, 7);

type GoogleRow = { store_id: string; place_id: string | null; rating: number | null; review_count: number | null };

/**
 * A nota de hoje no Google, para as lojas cujo mês ainda não tem fotografia.
 * Só no mês em curso ou no que acabou de fechar — um mês antigo com a nota de
 * hoje seria mentira. Nunca lança nem atrasa o PDF mais do que o timeout.
 */
async function readGoogleToday(month: string, acquisition: unknown): Promise<GoogleLive[]> {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey || !acquisition || typeof acquisition !== 'object') return [];
  const now = new Date();
  const previous = new Date(now.getTime() - 32 * 86_400_000);
  if (month !== maputoMonth(now) && month !== maputoMonth(previous)) return [];
  const stores = ((acquisition as { google?: GoogleRow[] }).google ?? []).filter(
    (store) => store.place_id && store.rating === null && store.review_count === null,
  );
  const results = await Promise.all(
    stores.map(async (store): Promise<GoogleLive | null> => {
      const result = await fetchPlaceSummary(store.place_id!, apiKey);
      if (!result.ok) {
        console.error('[relatorio-mensal] Google:', result.error);
        return null;
      }
      return { storeId: store.store_id, rating: result.place.rating, reviewCount: result.place.reviewCount };
    }),
  );
  return results.filter((item): item is GoogleLive => item !== null);
}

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

    // A aquisição e o Google são marketing: se falharem, o relatório sai sem eles.
    const params = { p_month: `${query.month}-01`, p_store_id: query.store_id === 'all' ? null : query.store_id };
    const acquisitionResult = await supabase.rpc('get_monthly_acquisition_report', params).then(
      (result) => result,
      () => ({ data: null, error: { message: 'rpc_failed' } }),
    );
    if (acquisitionResult.error) console.error('[relatorio-mensal] aquisição:', acquisitionResult.error.message);
    const acquisition = acquisitionResult.error ? undefined : acquisitionResult.data;
    const googleLive = await readGoogleToday(query.month, acquisition).catch(() => []);

    const pdf = await buildSalesMonthPdf(data, pdfBrandFrom(await getBrand()), {}, { acquisition, googleLive });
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
