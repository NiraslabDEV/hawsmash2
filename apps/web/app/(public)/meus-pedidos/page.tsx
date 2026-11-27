'use client';

/**
 * Os meus pedidos — histórico do cliente e "Repetir pedido".
 *
 * Quem vê: o dispositivo com a conta ligada (cookie httpOnly, ADR 0003). Quem
 * não a tem entra com o código do email, como no checkout, ou fica ligado no
 * fim do próximo pedido. Repetir põe as mesmas escolhas no carrinho da loja do
 * pedido, aos preços de hoje, e abre a montra com o carrinho à frente — o
 * cliente confere e segue o caminho de sempre (upsell → checkout).
 */

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatMT, type Cents } from '@delivery/core';

import { useAccount } from '@/utils/useAccount';
import type { CartLine } from '@/utils/useCart';
import { CART_STORE_KEY } from '@/lib/cart-store';
import { serializeStoreCookie } from '@/lib/store-context';
import {
  REORDER_NOTICE_KEY,
  historyStatusLabel,
  isOrderOpen,
  mergeIntoCart,
  reorderLines,
  reorderNotice,
  type HistoryOrder,
  type ReorderMenuItem,
} from '@/lib/account/order-history';

import '../_storefront/landing.css';
import '../_storefront/funnel.css';
import { BrandMark, FunnelFoot, IcoBack, IcoRefresh, IcoUser } from '../_storefront/funnel';
import { useBrand } from '@/lib/brand/context';

type HistoryResponse = { signedIn: boolean; name?: string | null; orders: HistoryOrder[] };

const dateText = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('pt-MZ', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Maputo' });
};

function readCart(): CartLine[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem('cart') ?? '[]');
    return Array.isArray(parsed) ? (parsed as CartLine[]) : [];
  } catch {
    return [];
  }
}

export default function OrdersPage() {
  const router = useRouter();
  const brand = useBrand();
  const { hydrated: accountReady, profile, requestCode, verifyCode, logout } = useAccount();
  const [homeSlug, setHomeSlug] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cardError, setCardError] = useState<{ id: string; text: string } | null>(null);

  useEffect(() => {
    try {
      setHomeSlug(window.localStorage.getItem(CART_STORE_KEY));
    } catch {
      // Sem storage, o "voltar" leva à escolha de loja.
    }
  }, []);

  const { data, isLoading, isError, refetch } = useQuery<HistoryResponse>({
    // O perfil entra na chave: entrar com o código volta a pedir a lista.
    queryKey: ['account-orders', profile?.phone ?? null],
    queryFn: async () => {
      const res = await fetch('/api/account/orders', { cache: 'no-store' });
      if (!res.ok) throw new Error('history');
      return res.json();
    },
    enabled: accountReady,
  });

  const backHref = homeSlug ? `/l/${homeSlug}` : '/';

  const repeat = useCallback(
    async (order: HistoryOrder) => {
      const slug = order.storeSlug ?? homeSlug;
      if (!slug) {
        setCardError({ id: order.id, text: 'Não sabemos de que loja é este pedido.' });
        return;
      }
      setBusyId(order.id);
      setCardError(null);
      try {
        const res = await fetch(`/api/menu?channel=delivery&store=${encodeURIComponent(slug)}`);
        if (!res.ok) throw new Error('menu');
        const menu = (await res.json()) as { categories?: { items: ReorderMenuItem[] }[] };
        const items = (menu.categories ?? []).flatMap((c) => c.items);
        const result = reorderLines(order, items);
        if (result.lines.length === 0) {
          setCardError({ id: order.id, text: 'Nenhum destes produtos está disponível agora.' });
          return;
        }

        // O carrinho é de uma loja (CLAUDE §5.5): na mesma loja junta-se ao
        // que lá está; noutra, o carrinho passa a ser só este pedido.
        const sameStore = window.localStorage.getItem(CART_STORE_KEY) === slug;
        const next = sameStore ? mergeIntoCart(readCart(), result.lines) : result.lines;
        window.localStorage.setItem('cart', JSON.stringify(next));
        window.localStorage.setItem(CART_STORE_KEY, slug);
        try {
          document.cookie = serializeStoreCookie(slug);
        } catch {
          // Slug estranho não trava o pedido: a montra resolve a loja pelo URL.
        }
        const notice = reorderNotice(result);
        try {
          if (notice) window.sessionStorage.setItem(REORDER_NOTICE_KEY, notice);
          else window.sessionStorage.removeItem(REORDER_NOTICE_KEY);
        } catch {
          // O recado é cortesia; o carrinho já está feito.
        }
        router.push(`/l/${slug}?carrinho=1`);
      } catch {
        setCardError({ id: order.id, text: 'Sem ligação ao cardápio. Tenta outra vez.' });
      } finally {
        setBusyId(null);
      }
    },
    [homeSlug, router],
  );

  const orders = data?.orders ?? [];
  const signedIn = data?.signedIn ?? Boolean(profile);
  const loading = !accountReady || (isLoading && !data);

  return (
    <div className="hs hf" style={{ minHeight: '100vh' }}>
      <div className="hf-page">
        <header className="hf-rail">
          <div className="hf-rail-top">
            <Link href={backHref} className="hf-back" aria-label="Voltar ao cardápio">
              <IcoBack />
            </Link>
            <BrandMark />
            <div style={{ minWidth: 0 }}>
              <div className="hf-brand-name">{brand.storefront.logoText}</div>
              <div className="hf-brand-tag">Os meus pedidos</div>
            </div>
          </div>
        </header>

        <section className="hf-hero hf-hero-glow">
          <p className="hf-eyebrow">{data?.name ? `Olá, ${data.name.split(' ')[0]}` : 'A tua conta'}</p>
          <h1 className="hf-display is-sm">
            Os teus
            <br />
            <span className="hf-flame">pedidos.</span>
          </h1>
          <p className="hf-lead">
            Repete o do costume com um toque. Vai tudo para o carrinho aos preços de hoje, e ainda podes mudar antes
            de pagar.
          </p>
        </section>

        {loading && (
          <section className="hf-sec" aria-busy="true">
            <div
              className="hf-spin"
              style={{ width: 28, height: 28, margin: '8px auto', borderRadius: '50%', border: '2px solid var(--hs-line)', borderTopColor: 'var(--hs-gold)' }}
            />
          </section>
        )}

        {!loading && isError && (
          <section className="hf-sec">
            <div className="hf-panel is-warn">
              <p style={{ margin: '0 0 14px', fontSize: 14 }}>Não conseguimos carregar os teus pedidos.</p>
              <button type="button" className="hf-btn hf-btn-ghost hf-btn-sm" onClick={() => refetch()}>
                Tentar outra vez
              </button>
            </div>
          </section>
        )}

        {!loading && !isError && !signedIn && (
          <section className="hf-sec">
            <div className="hf-panel">
              <p style={{ margin: '0 0 6px', fontSize: 15, color: 'var(--hs-ink)' }}>Ainda não te reconhecemos neste telemóvel.</p>
              <p style={{ margin: '0 0 16px', fontSize: 13, lineHeight: 1.5, color: 'var(--hs-ink-dim)' }}>
                Se já pediste no site, entra com o código que enviamos para o teu email. Se ainda não, faz o primeiro
                pedido: no fim, este telemóvel fica ligado e os teus pedidos aparecem aqui.
              </p>
              <CodeLogin requestCode={requestCode} verifyCode={verifyCode} />
            </div>
            <Link href={backHref} className="hf-btn hf-btn-gold" style={{ marginTop: 18 }}>
              Ver o cardápio
            </Link>
          </section>
        )}

        {!loading && !isError && signedIn && orders.length === 0 && (
          <section className="hf-sec">
            <div className="hf-panel">
              <p style={{ margin: 0, fontSize: 14, color: 'var(--hs-ink-dim)' }}>
                Ainda não há pedidos para mostrar. O próximo que fizeres aparece aqui.
              </p>
            </div>
            <Link href={backHref} className="hf-btn hf-btn-gold" style={{ marginTop: 18 }}>
              Ver o cardápio
            </Link>
          </section>
        )}

        {!loading && !isError && orders.length > 0 && (
          <section className="hf-sec" style={{ display: 'grid', gap: 14 }}>
            {orders.map((order) => (
              <article key={order.id} className="hf-panel" aria-label={`Pedido ${order.number}`}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 4 }}>
                  <span className="hf-meta-k">{dateText(order.createdAt)}{order.storeName ? ` · ${order.storeName}` : ''}</span>
                  <span
                    className={`hf-meta-k${order.status === 'cancelled' ? ' hf-warn' : ''}`}
                    style={{ marginLeft: 'auto', color: order.status === 'cancelled' ? undefined : 'var(--hs-gold)' }}
                  >
                    {historyStatusLabel(order.status)}
                  </span>
                </div>
                <div className="hf-meta-v num" style={{ marginBottom: 12 }}>{order.number}</div>

                <div style={{ display: 'grid', gap: 8 }}>
                  {order.items.map((it, i) => (
                    <div key={i} className="hf-line">
                      <span className="hf-line-q num">{it.qty}×</span>
                      <span className="hf-line-n">
                        {it.name}
                        {(it.variant || it.addons.length > 0 || it.notes) && (
                          <small>
                            {[it.variant, it.addons.length ? `+ ${it.addons.join(', ')}` : null, it.notes ? `“${it.notes}”` : null]
                              .filter(Boolean)
                              .join(' · ')}
                          </small>
                        )}
                      </span>
                    </div>
                  ))}
                </div>

                <hr className="hf-div" />
                <dl className="hf-sum" style={{ margin: '0 0 16px' }}>
                  <dt>Total</dt>
                  <dd className="num">{formatMT(order.totalCents as Cents)}</dd>
                </dl>

                {cardError?.id === order.id && (
                  <p role="alert" className="hf-fld-err" style={{ margin: '0 0 12px' }}>{cardError.text}</p>
                )}

                <div style={{ display: 'grid', gap: 10 }}>
                  <button
                    type="button"
                    className="hf-btn hf-btn-gold hf-btn-sm"
                    style={{ width: '100%' }}
                    disabled={busyId !== null || order.items.length === 0}
                    onClick={() => repeat(order)}
                  >
                    <IcoRefresh size={16} />
                    {busyId === order.id ? 'A preparar…' : 'Repetir pedido'}
                  </button>
                  {isOrderOpen(order.status) && (
                    <Link href={`/order-status/${order.id}`} className="hf-btn hf-btn-quiet hf-btn-sm" style={{ width: '100%' }}>
                      Acompanhar
                    </Link>
                  )}
                </div>
              </article>
            ))}
          </section>
        )}

        {signedIn && accountReady && (
          <section className="hf-sec" style={{ textAlign: 'center' }}>
            <button
              type="button"
              className="hf-act"
              style={{ marginLeft: 0 }}
              onClick={async () => {
                await logout();
                await refetch();
              }}
            >
              <IcoUser size={15} /> Não és tu? Sair deste telemóvel
            </button>
          </section>
        )}

        <FunnelFoot />
      </div>
    </div>
  );
}

/** Entrar num telemóvel novo — o mesmo código por email do checkout. */
function CodeLogin({
  requestCode,
  verifyCode,
}: {
  requestCode: (phone: string) => Promise<{ channel: 'email' | 'none'; hint?: string }>;
  verifyCode: (phone: string, code: string) => Promise<unknown>;
}) {
  const [step, setStep] = useState<'phone' | 'code' | 'none'>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [hint, setHint] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function ask() {
    if (!phone.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await requestCode(phone);
      if (res.channel === 'email') {
        setHint(res.hint ?? '');
        setStep('code');
      } else {
        setStep('none');
      }
    } catch {
      setStep('none');
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (code.length < 6) return;
    setBusy(true);
    setError('');
    try {
      await verifyCode(phone, code);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Código errado.');
    } finally {
      setBusy(false);
    }
  }

  if (step === 'none') {
    return (
      <p className="hf-note" style={{ margin: 0, fontSize: 13 }}>
        Não temos por onde te enviar um código. Faz o próximo pedido normalmente — no fim, este telemóvel fica ligado
        à tua conta.
      </p>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <span className="hf-lbl">{step === 'phone' ? 'O telefone dos teus pedidos' : `Código enviado para ${hint}`}</span>
      <div className="hf-fld-row">
        {step === 'phone' ? (
          <input
            type="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && ask()}
            className="hf-fld num"
            placeholder="+258 XX XXX XXXX"
            aria-label="Telefone da conta"
          />
        ) : (
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            onKeyDown={(e) => e.key === 'Enter' && confirm()}
            className="hf-fld num"
            style={{ letterSpacing: '.3em' }}
            placeholder="000000"
            aria-label="Código de entrada"
          />
        )}
        <button
          type="button"
          onClick={step === 'phone' ? ask : confirm}
          disabled={busy || (step === 'phone' ? !phone.trim() : code.length < 6)}
          className="hf-btn hf-btn-ghost hf-btn-sm"
        >
          {busy ? '…' : step === 'phone' ? 'Enviar' : 'Entrar'}
        </button>
      </div>
      {error && <p role="alert" className="hf-fld-err" style={{ margin: 0 }}>{error}</p>}
    </div>
  );
}
