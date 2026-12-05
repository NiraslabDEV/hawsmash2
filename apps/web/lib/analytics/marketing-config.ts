import type { MarketingConfig } from './track';

const CAMPOS = [
  'gtm_container_id',
  'meta_pixel_id',
  'ga4_measurement_id',
  'gads_conversion_id',
  'gads_conversion_label',
] as const satisfies readonly (keyof MarketingConfig)[];

/**
 * A linha de `settings` (ou o JSON da /api/marketing) só com as cinco
 * etiquetas, em texto aparado; vazio passa a null. Sem nenhuma, devolve null —
 * e o site nem mostra o aviso de cookies.
 */
export function parseMarketingConfig(raw: unknown): MarketingConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const config = Object.fromEntries(
    CAMPOS.map((campo) => {
      const valor = row[campo];
      return [campo, typeof valor === 'string' && valor.trim() ? valor.trim() : null];
    }),
  ) as unknown as MarketingConfig;
  return CAMPOS.some((campo) => config[campo]) ? config : null;
}
