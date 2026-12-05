'use client';

import { useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { parseMarketingConfig } from './marketing-config';
import { marketingAllowedOn } from './surfaces';
import {
  consentDecided,
  denyConsent,
  grantConsent,
  hasConsent,
  initConsentMode,
  initTracking,
  type MarketingConfig,
} from './track';

/**
 * Carrega a config de marketing (da /api/marketing) e, havendo
 * consentimento, inicializa GTM/GA4/Meta/Ads. Renderiza o banner de consentimento.
 * Colocado dentro do QueryClientProvider (ver app/providers.tsx).
 */
export function AnalyticsProvider() {
  const [decided, setDecided] = useState(true); // evita flash até montar
  const [consented, setConsented] = useState(false);
  // TVs, KDS e POS: sem aviso de cookies e sem etiquetas (ver ./surfaces.ts).
  const permitido = marketingAllowedOn(usePathname());

  // Só as etiquetas: pedir a /api/menu inteira aqui fazia o cardápio duas vezes
  // em cada visita, na mesma rede lenta das fotos.
  const { data } = useQuery({
    queryKey: ['marketing-config'],
    queryFn: async () => {
      const res = await fetch('/api/marketing');
      if (!res.ok) throw new Error('marketing fetch failed');
      return res.json();
    },
    staleTime: 5 * 60_000,
    enabled: permitido,
  });

  // Memorizado: um objecto novo a cada render voltava a correr o initTracking.
  const config: MarketingConfig | null = useMemo(() => parseMarketingConfig(data?.marketing), [data]);
  // Há algo configurado? Se não, nem mostramos o banner.
  const hasAnyTag =
    !!config &&
    Object.values(config).some((v) => typeof v === 'string' && v.length > 0);

  useEffect(() => {
    // Consent Mode v2: o estado tem de ir para o dataLayer à entrada, antes
    // de qualquer tag existir — mesmo para quem vai acabar por recusar.
    initConsentMode();
    setConsented(hasConsent());
    // "Recusar" também é uma decisão: sem isto o banner voltava a aparecer
    // a cada visita a quem já tinha dito que não.
    setDecided(consentDecided() || !hasAnyTag);
  }, [hasAnyTag]);

  // Inicializa quando há consentimento + config.
  useEffect(() => {
    if (permitido && consented && config) initTracking(config);
  }, [permitido, consented, config]);

  function accept() {
    grantConsent();
    setConsented(true);
    setDecided(true);
  }

  function reject() {
    // Nenhum script de marketing carrega; fica só o registo da recusa.
    denyConsent();
    setDecided(true);
  }

  if (!permitido || decided || !hasAnyTag) return null;

  return (
    // O atributo é o gancho para cada pele o levantar do fundo quando tem
    // barra flutuante (ver (public)/_storefront/landing.css).
    <div data-consent-banner className="fixed bottom-0 inset-x-0 z-50 p-4">
      <div className="max-w-2xl mx-auto bg-[#1a1612] border border-[#e5a93c]/30 rounded-xl p-4 shadow-2xl flex flex-col sm:flex-row items-start sm:items-center gap-3">
        <p className="text-sm text-gray-300 flex-1">
          Usamos cookies para medir e melhorar a sua experiência. Pode aceitar ou continuar sem
          rastreio de marketing.
        </p>
        <div className="flex gap-2 shrink-0">
          <button
            onClick={reject}
            className="px-4 py-2 rounded-lg border border-[#e5a93c]/20 text-gray-300 hover:text-white text-sm"
          >
            Recusar
          </button>
          <button
            onClick={accept}
            className="px-4 py-2 rounded-lg bg-[#e5a93c] hover:bg-[#d4a035] text-[#0a0807] font-semibold text-sm"
          >
            Aceitar
          </button>
        </div>
      </div>
    </div>
  );
}
