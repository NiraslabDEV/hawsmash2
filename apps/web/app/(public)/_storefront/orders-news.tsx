'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

import { OrdersIcon } from './icons';

/** Uma vez por telemóvel. Mudar a versão volta a mostrar a novidade a todos. */
export const ORDERS_NEWS_KEY = 'hs_news_pedidos_v1';

/** Tempo para o cliente ver a montra antes do aviso. */
const NEWS_DELAY_MS = 1800;

export function ordersNewsSeen(): boolean {
  try {
    return window.localStorage.getItem(ORDERS_NEWS_KEY) === '1';
  } catch {
    // Sem storage não há como lembrar: mais vale não insistir a cada visita.
    return true;
  }
}

function markSeen() {
  try {
    window.localStorage.setItem(ORDERS_NEWS_KEY, '1');
  } catch {
    // Conveniência: no pior caso o aviso volta na próxima visita.
  }
}

/**
 * Aviso da novidade "Os meus pedidos": ver o histórico e repetir um pedido.
 * Aparece uma vez por telemóvel, só na montra e nunca por cima do carrinho
 * (quem chega de "Repetir pedido" já a conhece). Fechar conta como visto.
 */
export function OrdersNewsDialog({ suppressed }: { suppressed: boolean }) {
  const [open, setOpen] = useState(false);

  const close = useCallback(() => {
    markSeen();
    setOpen(false);
  }, []);

  useEffect(() => {
    if (suppressed || ordersNewsSeen()) return;
    const timer = window.setTimeout(() => setOpen(true), NEWS_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [suppressed]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  if (!open) return null;

  return (
    <div
      className="hs-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="hs-news-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="hs-dialog-card hs-news">
        <span className="hs-news-badge">Novidade</span>
        <span className="hs-news-icon" aria-hidden="true">
          <OrdersIcon size={28} />
        </span>
        <h3 id="hs-news-title">Pede outra vez num toque</h3>
        <p>
          Agora podes ver os pedidos que já fizeste aqui e repetir o do costume: vai tudo para o carrinho com as mesmas
          escolhas, aos preços de hoje.
        </p>
        <Link href="/meus-pedidos" className="hs-btn hs-btn-gold hs-news-cta" onClick={markSeen}>
          Ver os meus pedidos
        </Link>
        <button type="button" className="hs-btn hs-btn-ghost hs-btn-sm hs-news-later" onClick={close}>
          Agora não
        </button>
      </div>
    </div>
  );
}
