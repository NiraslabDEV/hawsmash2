import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

import { parseMarketingConfig } from '@/lib/analytics/marketing-config';

export const dynamic = 'force-dynamic';

/** Cinco minutos no servidor chegam: as etiquetas mudam uma vez na vida. */
const TTL_MS = 5 * 60_000;
let cache: { at: number; body: unknown } | null = null;

/**
 * As etiquetas de marketing (GTM, GA4, Meta, Google Ads) sem o cardápio.
 *
 * O aviso de cookies pedia a /api/menu inteira só para ler isto: cada visita
 * fazia o cardápio duas vezes (≈1,5 s de servidor e 27 KB a mais, na mesma
 * rede lenta das fotos). São ids públicos — vão parar ao HTML assim que o GTM
 * carrega —, por isso a resposta pode ficar em cache no telemóvel.
 */
export async function GET() {
  if (cache && Date.now() - cache.at < TTL_MS) return responder(cache.body);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return NextResponse.json({ marketing: null });

  try {
    const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data, error } = await admin
      .from('settings')
      .select('gtm_container_id,meta_pixel_id,ga4_measurement_id,gads_conversion_id,gads_conversion_label')
      .eq('id', 1)
      .maybeSingle();
    if (error) throw error;
    const body = { marketing: parseMarketingConfig(data) };
    cache = { at: Date.now(), body };
    return responder(body);
  } catch (error) {
    // Best-effort (§1): sem etiquetas o site vende na mesma.
    console.error('[marketing] não foi possível ler as etiquetas', error);
    return NextResponse.json({ marketing: null }, { headers: { 'Cache-Control': 'no-store' } });
  }
}

function responder(body: unknown) {
  return NextResponse.json(body, {
    headers: { 'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400' },
  });
}
