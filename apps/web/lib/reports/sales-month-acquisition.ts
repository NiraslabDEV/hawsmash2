/**
 * A aquisição no relatório mensal: de onde vêm as visitas do site, quantas
 * chegam ao carrinho e ao pedido, que origem trouxe os pedidos e os clientes
 * novos, e o Google (pesquisa e perfil). Os números vêm de
 * `get_monthly_acquisition_report` (1143); aqui só se agrupa e se dá nome.
 *
 * Visitas = sessões que viram o cardápio. Pedidos por origem = pedidos do site
 * entregues, um por pedido (a compra por sessão conta o mesmo pedido em cada
 * sessão que reabre a página, por isso não serve para contar pedidos).
 */

import { z } from 'zod';

const count = z.coerce.number().int().nonnegative();
const cents = z.coerce.number().int();
const nullableNumber = z.coerce.number().nullable().optional().transform((value) => (value === undefined ? null : value));

const originRow = z.object({ channel: z.string().nullable(), source: z.string().nullable() });

export const acquisitionSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}-01$/),
  funil: z.object({ sessoes: count, visitas: count, carrinho: count, checkout: count, pagamento: count }),
  funil_anterior: z.object({ visitas: count, carrinho: count }),
  visitas: z.array(originRow.extend({ visitas: count, carrinho: count, checkout: count })),
  visitas_anterior: z.array(originRow.extend({ visitas: count })),
  pedidos: z.array(originRow.extend({ n: count, t: cents })),
  pedidos_anterior: z.array(originRow.extend({ n: count })),
  novos: z.array(originRow.extend({ n: count })),
  google: z.array(
    z.object({
      store_id: z.string(),
      store_name: z.string(),
      place_id: z.string().nullable(),
      rating: nullableNumber,
      review_count: nullableNumber,
      prev_rating: nullableNumber,
      prev_review_count: nullableNumber,
    }),
  ),
});

export type Acquisition = z.infer<typeof acquisitionSchema>;

/** O perfil do Google de uma loja, lido na hora quando o mês ainda não tem fotografia. */
export type GoogleLive = { storeId: string; rating: number | null; reviewCount: number | null };

const SOURCE_NAMES: Record<string, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  google: 'Google',
  bing: 'Bing',
  'bing.com': 'Bing',
  chatgpt: 'ChatGPT',
  whatsapp: 'WhatsApp',
  'l.wl.co': 'WhatsApp (link)',
  'wa.me': 'WhatsApp (link)',
};

/** A chave que agrupa: uma origem por fonte, com o canal só onde muda o sentido. */
export function originKey(channel: string | null, source: string | null): string {
  if (!channel && !source) return 'unknown';
  const ch = channel ?? 'direct';
  const src = (source ?? '').toLowerCase();
  if (ch === 'direct' || ch === 'internal') return 'direct';
  if (ch === 'paid_search' && src.includes('google')) return 'google_ads';
  if (ch === 'paid_social') return `paid:${src}`;
  if (src.includes('google')) return 'google';
  if (src === 'l.wl.co' || src === 'wa.me' || ch === 'whatsapp') return 'whatsapp';
  return src || ch;
}

export function originLabel(key: string): string {
  if (key === 'unknown') return 'Sem origem registada';
  if (key === 'direct') return 'Directo (link, favorito, app)';
  if (key === 'google') return 'Google (pesquisa)';
  if (key === 'google_ads') return 'Google Ads';
  if (key === 'whatsapp') return 'WhatsApp';
  if (key.startsWith('paid:')) return `${SOURCE_NAMES[key.slice(5)] ?? key.slice(5)} (anúncio)`;
  return SOURCE_NAMES[key] ?? key;
}

export type OriginLine = { key: string; label: string; visitas: number; carrinho: number; pedidos: number; t: number; novos: number; visitasAntes: number; pedidosAntes: number };

/** Visitas, carrinhos, pedidos e clientes novos por origem, juntos numa linha. */
export function originLines(acq: Acquisition): OriginLine[] {
  const lines = new Map<string, OriginLine>();
  const line = (channel: string | null, source: string | null) => {
    const key = originKey(channel, source);
    const found = lines.get(key);
    if (found) return found;
    const created = { key, label: originLabel(key), visitas: 0, carrinho: 0, pedidos: 0, t: 0, novos: 0, visitasAntes: 0, pedidosAntes: 0 };
    lines.set(key, created);
    return created;
  };
  for (const row of acq.visitas) {
    const item = line(row.channel, row.source);
    item.visitas += row.visitas;
    item.carrinho += row.carrinho;
  }
  for (const row of acq.visitas_anterior) line(row.channel, row.source).visitasAntes += row.visitas;
  for (const row of acq.pedidos) {
    const item = line(row.channel, row.source);
    item.pedidos += row.n;
    item.t += row.t;
  }
  for (const row of acq.pedidos_anterior) line(row.channel, row.source).pedidosAntes += row.n;
  for (const row of acq.novos) line(row.channel, row.source).novos += row.n;
  return [...lines.values()]
    .filter((item) => item.visitas + item.pedidos + item.novos > 0)
    .sort((a, b) => (a.key === 'unknown' ? 1 : b.key === 'unknown' ? -1 : b.visitas - a.visitas || b.pedidos - a.pedidos));
}

/** As origens com peso; o resto junta-se em "Outras". */
export function topOrigins(lines: OriginLine[], limit = 6): OriginLine[] {
  const known = lines.filter((item) => item.key !== 'unknown');
  const unknown = lines.find((item) => item.key === 'unknown');
  if (known.length <= limit) return unknown ? [...known, unknown] : known;
  const head = known.slice(0, limit - 1);
  const rest = known.slice(limit - 1).reduce<OriginLine>(
    (sum, item) => ({
      ...sum,
      visitas: sum.visitas + item.visitas,
      carrinho: sum.carrinho + item.carrinho,
      pedidos: sum.pedidos + item.pedidos,
      t: sum.t + item.t,
      novos: sum.novos + item.novos,
      visitasAntes: sum.visitasAntes + item.visitasAntes,
      pedidosAntes: sum.pedidosAntes + item.pedidosAntes,
    }),
    { key: 'other', label: 'Outras origens', visitas: 0, carrinho: 0, pedidos: 0, t: 0, novos: 0, visitasAntes: 0, pedidosAntes: 0 },
  );
  return unknown ? [...head, rest, unknown] : [...head, rest];
}

/** Variação em % com sinal, ou null sem base para comparar. */
export function change(now: number, before: number): number | null {
  if (before <= 0) return null;
  return Math.round(((now - before) * 100) / before);
}

export const signedPct = (value: number | null) => (value === null ? '—' : `${value > 0 ? '+' : ''}${value}%`);

/** O Google da loja (ou de todas): perfil do mês, perfil anterior, e se já foi ligado. */
export function googleProfiles(acq: Acquisition, live: GoogleLive[] = []) {
  return acq.google.map((store) => {
    const fresh = live.find((item) => item.storeId === store.store_id);
    const rating = store.rating ?? fresh?.rating ?? null;
    const reviews = store.review_count ?? fresh?.reviewCount ?? null;
    return {
      storeId: store.store_id,
      storeName: store.store_name,
      linked: Boolean(store.place_id),
      rating,
      reviews,
      /** Lido hoje, não fotografado no mês: dizer "hoje" no PDF. */
      readToday: store.rating === null && store.review_count === null && Boolean(fresh),
      prevRating: store.prev_rating,
      prevReviews: store.prev_review_count,
    };
  });
}
