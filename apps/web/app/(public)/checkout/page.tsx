'use client';

/**
 * Checkout — o ecrã onde a venda se ganha ou se perde.
 *
 * O que mudou face à versão anterior (e porquê):
 *
 * - **Três secções, não cinco.** "Quando" foi para dentro de "Como", e o cupão
 *   deixou de ser um passo numerado — um campo de código vazio e sempre
 *   visível diz a toda a gente que existe um desconto que ela não tem, e
 *   manda-a para fora do site à procura dele.
 * - **Os dados vêm primeiro.** Nome, telefone e email são obrigatórios e
 *   ficam no topo — decisão do dono. Quem já encomendou deste telemóvel
 *   encontra-os preenchidos, e a morada da última entrega também
 *   (`lib/checkout-memory.ts`, só neste browser).
 * - **O total e o botão deixaram de estar só no fim.** Há uma recapitulação no
 *   topo e a barra final diz quanto é que se está a pagar.
 * - **Sem sopa de caixas:** secções separadas por filete, numeradas.
 *
 * A lógica não mudou nada: mesmo `create_order`, mesmo payload, mesmo
 * tracking, mesmo upload de comprovativo. O preço continua a ser do servidor
 * (raiz §1, regra 2) — o que se mostra aqui é pré-visualização.
 */

import { useState, useEffect, useMemo, useRef } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { applyPromotions, formatMT, getPaymentMode, type Cents } from '@delivery/core';

import '../_storefront/landing.css';
import '../_storefront/funnel.css';
import { createClient } from '@/utils/supabase/client';
import { checkFiscalBuyer } from '@/lib/escritorio/regras';
import { useStoreSlug } from '@/utils/useStore';
import { buildScheduleSlots, type StoreHour } from '@/lib/store-hours';
import { trackBeginCheckout, trackAddPaymentInfo, type TrackItem } from '@/lib/analytics/track';
import { useAccount } from '@/utils/useAccount';
import { AGENT_CHECKOUT_KEY, consumeAgentCheckout } from '@/lib/agents/webmcp';
import { parseStoreCookie } from '@/lib/store-context';
import { clearPendingCheckout, getPendingCheckout, rememberPendingCheckout } from '@/lib/payments/pending-checkout';
import { clearCheckoutAttempt, getCheckoutAttempt } from '@/lib/payments/checkout-attempt';
import { clearPendingProof, readPendingProof, rememberPendingProof } from '@/lib/payments/pending-proof';
import {
  forgetCheckout,
  forgetSavedAddress,
  readSavedAddress,
  readSavedCustomer,
  rememberCheckout,
  type SavedAddress as RememberedAddress,
} from '@/lib/checkout-memory';
import {
  checkoutFieldErrors,
  firstCheckoutError,
  visibleValue,
  type CheckoutField,
  type CheckoutFieldErrors,
  type CheckoutValues,
} from '@/lib/checkout-fields';
import {
  FunnelRail,
  FunnelFoot,
  SectionHead,
  IcoStore,
  IcoScooter,
  IcoClock,
  IcoPin,
  IcoUser,
  IcoPhone,
  IcoMail,
  IcoTicket,
  IcoShield,
  IcoUpload,
  IcoCheck,
  IcoArrow,
  IcoCopy,
  IcoPlus,
} from '../_storefront/funnel';

type PaymentFlow   = 'manual' | 'auto';
type ManualMethod  = 'mpesa' | 'emola';
type AutoMethod    = 'mpesa' | 'emola' | 'credit_card';

type MenuVariant = { id: string; name: string; price_cents: number };
type MenuAddon   = { id: string; name: string; price_cents: number };
type MenuModOption = { id: string; name: string; price_cents: number };
type MenuModGroup = {
  id: string;
  name: string;
  free_quantity: number;
  extra_price_cents: number;
  options: MenuModOption[];
};
type MenuItemLite = { id: string; name: string; price_cents: number; variants?: MenuVariant[]; addons?: MenuAddon[]; modifier_groups?: MenuModGroup[] };
type CartModifier = { groupId: string; optionIds: string[] };
/** O que `get_store_promotions` (1113) devolve e a /api/menu junta ao cardápio. */
type StorePromotions = {
  bogo: { live: boolean; label: string; same_item_only: boolean; item_ids: string[] } | null;
  free_delivery: { live: boolean; label: string; min_subtotal_cents: number } | null;
};

// preço unitário = (variante ou base) + Σ adicionais. PREVIEW; servidor é a verdade.
function lineUnitPrice(
  item: MenuItemLite | undefined,
  variantId?: string,
  addonIds: string[] = [],
  modifiers: CartModifier[] = [],
): number {
  if (!item) return 0;
  const base = variantId ? (item.variants?.find((v) => v.id === variantId)?.price_cents ?? item.price_cents) : item.price_cents;
  const addons = (item.addons ?? []).filter((a) => addonIds.includes(a.id)).reduce((s, a) => s + a.price_cents, 0);
  // Escolhas: opções pagas + extra por cada unidade acima das grátis.
  const mods = (item.modifier_groups ?? []).reduce((sum, g) => {
    const ids = modifiers.find((m) => m.groupId === g.id)?.optionIds ?? [];
    const chosen = g.options.filter((o) => ids.includes(o.id)).reduce((s, o) => s + o.price_cents, 0);
    const over = Math.max(ids.length - g.free_quantity, 0);
    return sum + chosen + over * g.extra_price_cents;
  }, 0);
  return base + addons + mods;
}

/** Cartão de escolha do funil. Substitui o glass 3D: com o dourado reservado
 *  para selecção, total e botão, uma borda dourada chega para dizer "é este". */
function Tile({
  selected, onClick, disabled = false, icon, title, sub, tight = false,
}: {
  selected: boolean;
  onClick: () => void;
  disabled?: boolean;
  icon?: React.ReactNode;
  title: string;
  sub?: string;
  tight?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      className={`hf-tile${selected ? ' is-on' : ''}${tight ? ' is-tight' : ''}`}
    >
      {icon && <span className="hf-tile-c" style={{ display: 'inline-flex' }}>{icon}</span>}
      <span className="hf-tile-t" style={{ display: 'block' }}>{title}</span>
      {sub && <span className="hf-tile-s" style={{ display: 'block' }}>{sub}</span>}
      {selected && (
        <span className="hf-check" aria-hidden><IcoCheck size={12} /></span>
      )}
    </button>
  );
}

/**
 * Entrar num telemóvel novo.
 *
 * Só aparece para quem NÃO está reconhecido, e é discreto de propósito: a
 * esmagadora maioria das pessoas chega aqui já com sessão, e para quem chega
 * de novo o caminho normal — preencher e comprar — continua a ser o caminho
 * mais curto. Isto é a porta lateral, não a porta principal.
 *
 * Quem não tem email no histórico não fica preso: o ecrã diz-lhe que o
 * telemóvel fica ligado no fim deste pedido.
 */
function LoginInline({
  requestCode,
  verifyCode,
  defaultPhone,
}: {
  requestCode: (phone: string) => Promise<{ channel: 'email' | 'none'; hint?: string }>;
  verifyCode: (phone: string, code: string) => Promise<unknown>;
  defaultPhone: string;
}) {
  const [step, setStep] = useState<'idle' | 'phone' | 'code' | 'none'>('idle');
  const [phone, setPhone] = useState(defaultPhone);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState('');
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
    if (!code.trim()) return;
    setBusy(true);
    setError('');
    try {
      await verifyCode(phone, code);
      // O hook actualiza o perfil e a secção inteira passa a mostrar o
      // cliente reconhecido — este componente desaparece com ela.
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Código errado.');
    } finally {
      setBusy(false);
    }
  }

  if (step === 'idle') {
    return (
      <button
        type="button"
        onClick={() => setStep('phone')}
        style={{ display: 'flex', alignItems: 'center', gap: 11, minHeight: 44, color: 'var(--hs-ink-mute)' }}
      >
        <IcoUser />
        <span style={{ fontSize: 14 }}>Já pediste aqui?</span>
        <span className="hf-act">Entrar</span>
      </button>
    );
  }

  if (step === 'none') {
    return (
      <p className="hf-note" style={{ marginTop: 4 }}>
        <IcoUser size={15} />
        Não temos por onde te enviar um código. Faz o pedido normalmente — este
        telemóvel fica ligado à tua conta no fim, e da próxima já não escreves nada.
      </p>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {step === 'phone' ? (
        <>
          <span className="hf-lbl">O telefone dos teus pedidos</span>
          <div className="hf-fld-row">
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
            <button type="button" onClick={ask} disabled={busy || !phone.trim()} className="hf-btn hf-btn-ghost hf-btn-sm">
              {busy ? '…' : 'Enviar'}
            </button>
          </div>
        </>
      ) : (
        <>
          <span className="hf-lbl">Código enviado para {hint}</span>
          <div className="hf-fld-row">
            <input
              type="text"
              inputMode="numeric"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={(e) => e.key === 'Enter' && confirm()}
              className="hf-fld num"
              style={{ letterSpacing: '.3em' }}
              placeholder="000000"
              aria-label="Código de entrada"
            />
            <button type="button" onClick={confirm} disabled={busy || code.length < 6} className="hf-btn hf-btn-ghost hf-btn-sm">
              {busy ? '…' : 'Entrar'}
            </button>
          </div>
        </>
      )}
      {error && <p style={{ margin: 0, fontSize: 13, color: 'var(--hs-ember)' }}>{error}</p>}
      <button type="button" onClick={() => setStep('idle')} className="hf-act" style={{ marginLeft: 0 }}>
        Deixa estar
      </button>
    </div>
  );
}

export default function CheckoutPage() {
  const router   = useRouter();
  const supabase = createClient();

  const [cart, setCart]                 = useState<any[]>([]);
  const [cartHydrated, setCartHydrated] = useState(false);
  const [customerName, setCustomerName] = useState('');
  // Factura com NUIT (1140): só aparece com a facturação ligada; vazio = consumidor final.
  const [fiscalActive, setFiscalActive] = useState(false);
  const [wantInvoice, setWantInvoice] = useState(false);
  const [fiscalBuyer, setFiscalBuyer] = useState({ nuit: '', name: '', address: '' });
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [fulfillmentType, setFulfillmentType] = useState<'pickup' | 'delivery'>('pickup');
  const [deliveryZoneId, setDeliveryZoneId]   = useState<string>('');
  const [address, setAddress]                 = useState('');
  // true = a morada veio da última encomenda deste browser; mostra o aviso
  // com "Entregar noutro sítio" em vez de uma pergunta antes de a ver.
  const [addressRestored, setAddressRestored] = useState(false);
  const rememberedAddress = useRef<RememberedAddress | null>(null);
  const [scheduledFor, setScheduledFor]       = useState<string | null>(null);
  // O que falta, campo a campo, e os campos em si — para ler o que está no
  // ecrã (autopreenchimento silencioso) e levar a pessoa ao que falta.
  const [fieldErrors, setFieldErrors] = useState<CheckoutFieldErrors>({});
  const fieldRefs = {
    name: useRef<HTMLInputElement>(null),
    phone: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    zone: useRef<HTMLSelectElement>(null),
    address: useRef<HTMLInputElement>(null),
  };
  const clearFieldError = (field: CheckoutField) =>
    setFieldErrors((cur) => (cur[field] ? { ...cur, [field]: undefined } : cur));

  // O método decide o fluxo: M-Pesa directo pode coexistir com e-Mola online.
  const [paymentFlow, setPaymentFlow]     = useState<PaymentFlow>('manual');
  const [manualMethod, setManualMethod]   = useState<ManualMethod>('mpesa');
  const [preferredAutoMethod, setAutoMethod] = useState<AutoMethod>('mpesa');

  const [referralCode, setReferralCode]           = useState<string | null>(null);

  // ── Cupom de desconto (pode vir do localStorage ou ser digitado aqui) ────────
  type CouponResult = {
    valid: boolean;
    reason?: string;
    reward_type?: 'discount_cents' | 'discount_pct' | 'free_item' | 'bogo';
    reward_value?: number;
    gift_item_id?: string;
    gift_item_name?: string;
  };
  const [couponInput, setCouponInput]   = useState('');
  const [couponResult, setCouponResult] = useState<CouponResult | null>(null);
  const [couponLoading, setCouponLoading] = useState(false);
  // Fechado por omissão: quem tem código sabe que tem e abre; quem não tem não
  // fica a saber que existe um desconto que lhe falta.
  const [showCoupon, setShowCoupon]     = useState(false);

  // `override` só quando o código vem guardado do browser; os botões passam o
  // evento, que não é texto — nesse caso vale o que está escrito no campo.
  async function applyCoupon(override?: unknown) {
    const code = (typeof override === 'string' ? override : couponInput).trim().toUpperCase();
    if (!code) return;
    setCouponLoading(true);
    setCouponResult(null);
    // Com a loja (1113): um cupão só de Matola é recusado aqui, não no fim.
    // Sem a 1113 aplicada, cai para a validação antiga — o servidor recusa na mesma.
    let { data, error } = await supabase.rpc('validate_referral', {
      p_code:  code,
      p_phone: customerPhone || '',
      p_store_slug: storeSlug,
    });
    if (error) {
      ({ data, error } = await supabase.rpc('validate_referral', { p_code: code, p_phone: customerPhone || '' }));
    }
    setCouponLoading(false);
    if (error || !data) { setCouponResult({ valid: false, reason: 'invalid_or_expired' }); return; }
    const res = data as CouponResult;
    setCouponResult(res);
    if (res.valid) {
      setReferralCode(code);
      localStorage.setItem('referral_code', code);
    }
  }

  function removeCoupon() {
    setReferralCode(null);
    setCouponResult(null);
    setCouponInput('');
    localStorage.removeItem('referral_code');
  }

  // Desconto estimado (cupão + 2x1) — cosmético, o servidor é a verdade. É a
  // mesma conta do create_order (packages/core/src/promotions.ts).
  function discountPreview(): number {
    return promo.discountCents;
  }

  const [showPaymentScreen, setShowPaymentScreen] = useState(false);
  const [paymentProof, setPaymentProof]           = useState<File | null>(null);
  const [uploading, setUploading]                 = useState(false);
  // O pedido manual já criado. Vive em `localStorage` enquanto espera
  // comprovativo: quem sai para a aplicação do M-Pesa volta a este mesmo
  // pedido em vez de encomendar outra vez (ver `lib/payments/pending-proof`).
  const [manualOrderId, setManualOrderId]         = useState<string | null>(null);
  // Num pedido recuperado, o valor e o número vêm do servidor, não do
  // carrinho: é esse o montante que a loja reconhece na conta dela.
  const [resumed, setResumed]                     = useState<{ totalCents: number; orderNumber: string | null } | null>(null);
  // Enquanto não se sabe se há pedido por pagar, não se mostra o formulário.
  const [checkingPending, setCheckingPending]     = useState(true);
  const [autoSubmitting, setAutoSubmitting]       = useState(false);
  const submissionInProgress = useRef(false);
  // Número onde o pedido de PIN vai cair. Começa igual ao do pedido, mas
  // separa-se de propósito: muita gente encomenda de um número e paga do
  // M-Pesa de outra pessoa da casa.
  const [mpesaPhone, setMpesaPhone]               = useState('');
  const [emolaPhone, setEmolaPhone]               = useState('');
  const [paymentError, setPaymentError]               = useState<string | null>(null);

  const storeSlug = useStoreSlug();
  const agentCheckout = useRef(false);
  const agentPreferencesConsumed = useRef(false);

  // Conta do cliente. Se este telemóvel já fez um pedido, o sistema conhece-o
  // e ele não volta a escrever nome nem morada. Nunca bloqueia nada: sem
  // conta, o checkout é exactamente o formulário de sempre.
  const { profile, hydrated: accountReady, saveAddress, logout, requestCode, verifyCode } = useAccount();
  // Morada guardada em uso. '' = morada nova, escrita à mão.
  const [addressId, setAddressId] = useState<string>('');
  const [addressLabel, setAddressLabel] = useState('Casa');

  const { data: menuData, isLoading: isLoadingMenu } = useQuery({
    queryKey: ['menu', storeSlug],
    queryFn: async () => {
      const res = await fetch(`/api/menu?store=${encodeURIComponent(storeSlug)}`);
      if (!res.ok) throw new Error('Failed to fetch menu');
      return res.json();
    },
  });

  const zones = useMemo(() => menuData?.zones ?? [], [menuData?.zones]);
  const scheduleSlots = useMemo(
    () => buildScheduleSlots((menuData?.hours ?? []) as StoreHour[]),
    [menuData?.hours],
  );
  const paymentProvider: string = menuData?.payment_provider ?? 'manual';
  const onlineMethods = (['mpesa', 'emola', 'credit_card'] as AutoMethod[]).filter(
    (method) => getPaymentMode(paymentProvider, menuData?.emola_provider, method) !== 'manual',
  );
  const hasAutoPayment = onlineMethods.length > 0;
  const autoMethod = onlineMethods.includes(preferredAutoMethod) ? preferredAutoMethod : onlineMethods[0];
  const paymentMode = getPaymentMode(paymentProvider, menuData?.emola_provider, autoMethod ?? 'mpesa');
  const isEmolaDirect = paymentMode === 'emola' || paymentMode === 'emola_sim';
  const isDirectPayment = paymentMode === 'mpesa' || paymentMode === 'mpesa_sim' || isEmolaDirect;
  const isSimulatedPayment = paymentMode === 'emola_sim' || paymentMode === 'mpesa_sim';
  const activePaymentFlow = hasAutoPayment ? paymentFlow : 'manual';

  const subtotal = cart.reduce((sum, item) => {
    const menuItem = menuData?.categories
      .flatMap((c: any) => c.items)
      .find((i: any) => i.id === item.menuItemId);
    return sum + lineUnitPrice(menuItem, item.variantId, item.addonIds, item.modifiers) * item.qty;
  }, 0);

  const zoneFee = fulfillmentType === 'delivery'
    ? (zones?.find((z: any) => z.id === deliveryZoneId)?.fee_cents || 0)
    : 0;

  // Promoções da loja (1113): 2x1, entrega grátis e o cupão aplicado.
  const promotions: StorePromotions | null = menuData?.promotions ?? null;
  const promo = useMemo(() => {
    const allItems = menuData?.categories?.flatMap((c: any) => c.items) ?? [];
    const eligible = new Set<string>(promotions?.bogo?.item_ids ?? []);
    const coupon = couponResult?.valid && couponResult.reward_type
      ? { type: couponResult.reward_type, value: couponResult.reward_value ?? 0 }
      : null;
    return applyPromotions({
      lines: cart.map((line: any) => {
        const it = allItems.find((i: any) => i.id === line.menuItemId);
        return {
          itemId: line.menuItemId,
          name: it?.name ?? '',
          unitPriceCents: lineUnitPrice(it, line.variantId, line.addonIds, line.modifiers),
          qty: line.qty,
          bogoEligible: eligible.has(line.menuItemId),
        };
      }),
      fulfillment: fulfillmentType,
      deliveryFeeCents: zoneFee,
      coupon,
      bogo: promotions?.bogo ? { live: promotions.bogo.live, sameItemOnly: promotions.bogo.same_item_only } : null,
      freeDeliveryMinCents: promotions?.free_delivery?.live ? promotions.free_delivery.min_subtotal_cents : null,
    });
  }, [cart, menuData, promotions, couponResult, fulfillmentType, zoneFee]);

  const deliveryFee = promo.deliveryFeeCents;
  const total = subtotal + deliveryFee;

  // Itens do carrinho com detalhe (para os eventos do funil)
  function cartTrackItems(): TrackItem[] {
    const all = menuData?.categories?.flatMap((c: any) => c.items) ?? [];
    return cart
      .map((line) => {
        const it = all.find((i: any) => i.id === line.menuItemId);
        return it
          ? { id: it.id, name: it.name, price_cents: lineUnitPrice(it, line.variantId, line.addonIds, line.modifiers), qty: line.qty }
          : null;
      })
      .filter(Boolean) as TrackItem[];
  }

  // begin_checkout — uma vez quando o carrinho + cardápio estão prontos (16.4)
  const beganRef = useRef(false);
  useEffect(() => {
    if (beganRef.current || cart.length === 0 || !menuData?.categories) return;
    beganRef.current = true;
    trackBeginCheckout(cartTrackItems());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, menuData]);

  const createOrderMutation = useMutation({
    mutationFn: async (payload: any) => {
      const res = await fetch('/api/create-order', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Falha ao criar pedido');
      }
      return res.json();
    },
    onSuccess: () => setShowPaymentScreen(true),
    onError:   (error: Error) => alert(error.message),
  });

  function buildOrderPayload(method: string, values: CheckoutValues) {
    return {
      // A loja escolhida manda: preços, zonas e cozinha de destino são dela.
      storeSlug,
      customerName: values.name,
      customerPhone: values.phone,
      customerEmail: values.email.trim(),
      fulfillmentType,
      // A morada fica no ecrã ao trocar para levantar (voltar à entrega não
      // obriga a reescrevê-la), mas só segue no pedido se for entrega.
      deliveryZoneId: values.delivery && values.zoneId ? values.zoneId : null,
      address: values.delivery && values.address ? values.address : null,
      scheduledFor: scheduledFor || null,
      paymentMethod: method,
      notes: '',
      ...(referralCode ? { referralCode } : {}),
      items: cart.map(item => ({
        menuItemId: item.menuItemId,
        qty:        item.qty,
        ...(item.upsell ? { upsell: item.upsell } : {}),
        ...(item.variantId ? { variantId: item.variantId } : {}),
        ...(item.addonIds && item.addonIds.length ? { addonIds: item.addonIds } : {}),
        // Escolhas do prato (acompanhamentos, molho, …). Sem isto o
        // create_order recusa qualquer item com grupo obrigatório.
        ...(item.modifiers && item.modifiers.length ? { modifiers: item.modifiers } : {}),
        notes:      item.notes || '',
      })),
    };
  }

  /**
   * O que está escrito no ecrã. Alguns telemóveis autopreenchem nome, telefone
   * e morada sem avisar a página: o campo aparecia cheio e o checkout dizia que
   * faltavam os dados (relato da loja, Nov/2026). Na hora de pagar, vale o que
   * a pessoa vê; o estado é alinhado com isso.
   */
  function readCheckoutValues(): CheckoutValues {
    const values: CheckoutValues = {
      name: visibleValue(fieldRefs.name.current?.value, customerName),
      phone: visibleValue(fieldRefs.phone.current?.value, customerPhone),
      email: visibleValue(fieldRefs.email.current?.value, customerEmail),
      zoneId: visibleValue(fieldRefs.zone.current?.value, deliveryZoneId),
      address: visibleValue(fieldRefs.address.current?.value, address),
      delivery: fulfillmentType === 'delivery',
    };
    if (values.name !== customerName) setCustomerName(values.name);
    if (values.phone !== customerPhone) setCustomerPhone(values.phone);
    if (values.email !== customerEmail) setCustomerEmail(values.email);
    if (values.zoneId !== deliveryZoneId) setDeliveryZoneId(values.zoneId);
    if (values.address !== address) setAddress(values.address);
    return values;
  }

  /** Os dados prontos a seguir, ou `null` com o campo em falta assinalado e à vista. */
  function validate(): CheckoutValues | null {
    if (cart.length === 0) { alert('Carrinho vazio'); return null; }
    if (wantInvoice) {
      const check = checkFiscalBuyer(fiscalBuyer);
      if (!check.ok) { alert(check.error); return null; }
    }
    const values = readCheckoutValues();
    const errors = checkoutFieldErrors(values);
    setFieldErrors(errors);
    const first = firstCheckoutError(errors);
    if (!first) return values;
    const field = fieldRefs[first].current;
    field?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    field?.focus({ preventScroll: true });
    return null;
  }

  useEffect(() => {
    void supabase.rpc('fiscal_status').then(({ data }) => setFiscalActive(Boolean((data as { active?: boolean } | null)?.active)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Pede a factura com NUIT para o pedido acabado de criar, antes de a pessoa pagar. Best-effort: se falhar, o pedido
   * segue como consumidor final e a loja reemite com NUIT a pedido (a venda nunca pára, regra 1).
   */
  async function stageInvoice(orderId: string) {
    if (!wantInvoice) return;
    const check = checkFiscalBuyer(fiscalBuyer);
    if (!check.ok) return;
    try {
      await supabase.rpc('stage_checkout_fiscal_buyer', {
        p_store_slug: storeSlug, p_checkout_id: orderId, p_nuit: check.buyer.nuit, p_name: check.buyer.name,
        p_address: check.buyer.address || null,
      });
    } catch { /* fica consumidor final */ }
  }

  async function resumePendingCheckout(): Promise<boolean> {
    const pendingId = getPendingCheckout(localStorage, storeSlug, cart);
    if (!pendingId) return false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch('/api/payments/verify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: pendingId }),
        signal: controller.signal,
      });
      const data = await res.json();
      if (res.ok && data.status === 'failed') {
        clearPendingCheckout(localStorage, pendingId);
        return false;
      }
    } catch { /* Resposta incerta acompanha a mesma encomenda. */ }
    finally { window.clearTimeout(timer); }
    router.push(`/payment/return/${pendingId}`);
    return true;
  }

  // Voltar da aplicação do M-Pesa não recomeça o pedido. O ecrã de pagamento
  // só vive em memória: um telemóvel que despeja a página devolvia a pessoa ao
  // formulário, onde ela encomendava outra vez — duas encomendas iguais no
  // painel, uma sem comprovativo. Se ficou um pedido desta loja à espera do
  // comprovativo, é a ele que ela volta, com o mesmo `orderId` (regra 4).
  const pendingChecked = useRef(false);
  useEffect(() => {
    // Sem bandeira de cancelamento: o StrictMode desmonta e remonta o efeito, e
    // um cleanup que abortasse esta consulta deixava o ecrã a carregar para
    // sempre. A guarda é o `ref` — a consulta acontece uma vez.
    if (pendingChecked.current) return;
    pendingChecked.current = true;
    const pending = readPendingProof(localStorage, storeSlug);
    if (!pending) { setCheckingPending(false); return; }
    // Rede fraca não deixa ninguém num ecrã a carregar: ao fim de oito
    // segundos vale a nota do browser e a pessoa anexa o comprovativo.
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8_000);
    void (async () => {
      try {
        const res = await fetch(`/api/order-status/${pending.orderId}`, { signal: controller.signal });
        if (!res.ok) { clearPendingProof(localStorage, pending.orderId); return; }
        const order = await res.json();
        // Aprovado, cancelado ou já pago por outra via: a loja está a tratar
        // dele e não há comprovativo a enviar. O formulário abre limpo.
        if (order?.status !== 'awaiting_approval') { clearPendingProof(localStorage, pending.orderId); return; }
        setManualOrderId(pending.orderId);
        setManualMethod(order.payment_method === 'emola' ? 'emola' : 'mpesa');
        setResumed({
          // O valor é o do pedido, não o do carrinho de agora: é por ele que a
          // loja reconhece o pagamento na conta dela.
          totalCents: Number.isSafeInteger(order.total_cents) ? order.total_cents : pending.totalCents,
          orderNumber: typeof order.order_number === 'string' ? order.order_number : pending.orderNumber,
        });
        setShowPaymentScreen(true);
      } catch {
        // Sem resposta não se apaga nada: na dúvida volta-se ao mesmo pedido,
        // que é o que não deixa encomendar duas vezes.
        setManualOrderId(pending.orderId);
        setManualMethod(pending.method);
        setResumed({ totalCents: pending.totalCents, orderNumber: pending.orderNumber });
        setShowPaymentScreen(true);
      } finally {
        window.clearTimeout(timer);
        setCheckingPending(false);
      }
    })();
  }, [storeSlug]);

  /** Desiste do pedido por pagar e volta ao formulário para fazer outro. */
  function startOverFromPending() {
    clearPendingProof(localStorage, manualOrderId ?? undefined);
    setManualOrderId(null);
    setResumed(null);
    setPaymentProof(null);
    setShowPaymentScreen(false);
  }

  // Voltar no navegador não deve duplicar um pagamento ainda por resolver.
  const handleCreateManualOrder = async () => {
    if (submissionInProgress.current) return;
    const values = validate();
    if (!values) return;
    submissionInProgress.current = true;
    setAutoSubmitting(true);
    try {
      if (await resumePendingCheckout()) return;
      rememberCustomer(values);
      trackAddPaymentInfo(cartTrackItems(), manualMethod);
      const created = await createOrderMutation.mutateAsync(buildOrderPayload(manualMethod, values));
      // A partir daqui o pedido existe. Guardar a referência antes de a pessoa
      // sair para o M-Pesa é o que a traz de volta a ESTE pedido.
      if (typeof created?.orderId === 'string') {
        await stageInvoice(created.orderId);
        setManualOrderId(created.orderId);
        rememberPendingProof(localStorage, {
          orderId: created.orderId, storeSlug, method: manualMethod,
          totalCents: dueCents, orderNumber: null,
        });
      }
    } catch { /* A mutation apresenta o erro ao cliente. */ }
    finally { submissionInProgress.current = false; setAutoSubmitting(false); }
  };

  // Submissão automática: cria pedido digital e redireciona para Paysuite
  const handleCreateAutoOrder = async () => {
    if (submissionInProgress.current || !autoMethod) return;
    const values = validate();
    if (!values) return;
    submissionInProgress.current = true;
    setPaymentError(null);
    setAutoSubmitting(true);
    try {
      if (await resumePendingCheckout()) return;
      rememberCustomer(values);
      trackAddPaymentInfo(cartTrackItems(), autoMethod);
      const payload = {
        ...buildOrderPayload(autoMethod, values),
        ...(isDirectPayment ? { msisdn: (isEmolaDirect ? emolaPhone : mpesaPhone) || values.phone } : {}),
      };
      const clientCheckoutId = await getCheckoutAttempt(localStorage, payload);
      const res = await fetch('/api/payments', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ ...payload, clientCheckoutId }),
      });
      const dados = await res.json();
      if (dados.status === 'unavailable' && !dados.orderId) {
        setPaymentError(dados.message ?? 'Pagamento automático indisponível. Usa o comprovativo.');
        setManualMethod(autoMethod === 'emola' ? 'emola' : 'mpesa');
        setPaymentFlow('manual');
        return;
      }
      if (!res.ok) {
        // O servidor manda a razão em português quando é o número que está mal.
        if (dados.error === 'invalid_msisdn') {
          setPaymentError(dados.message ?? 'Número inválido.');
          return;
        }
        throw new Error(dados.message || dados.error || 'Falha ao iniciar pagamento');
      }
      const newOrderId = dados.orderId as string | undefined;
      // Não apagar o carrinho aqui — só depois de o pagamento ser confirmado
      // em /payment/return. Se o utilizador voltar atrás, o carrinho mantém-se.
      if (newOrderId) {
        await stageInvoice(newOrderId);
        localStorage.setItem('pending_order_id', newOrderId);
        rememberPendingCheckout(localStorage, newOrderId, storeSlug, cart, clientCheckoutId);
      }

      if (dados.status === 'failed') {
        if (newOrderId) clearPendingCheckout(localStorage, newOrderId);
        clearCheckoutAttempt(localStorage, clientCheckoutId);
        setPaymentError(dados.message ?? 'O pagamento não foi concluído.');
        return;
      }

      if (newOrderId && dados.status === 'cancelled') {
        clearPendingCheckout(localStorage, newOrderId);
        router.push(`/order-status/${newOrderId}`);
        return;
      }

      // Já há uma encomenda: uma resposta incerta acompanha essa referência,
      // sem abrir outra através do comprovativo ou de um novo checkout.
      if (newOrderId && (dados.status === 'pending' || dados.status === 'unavailable' || dados.status === 'paid')) {
        router.push(`/payment/return/${newOrderId}`);
        return;
      }

      // Fluxo directo (M-Pesa): não há para onde redireccionar — a cobrança já
      // aconteceu. `pending` também segue para o ecrã de espera, que pergunta o
      // estado: o cliente pode ter pago e a resposta não ter chegado a tempo.
      if (isDirectPayment) {
        if (!newOrderId) throw new Error('Não foi possível obter a referência do pedido.');
        router.push(`/payment/return/${newOrderId}`);
        return;
      }

      if (!dados.checkoutUrl) throw new Error('Não foi possível abrir o pagamento. Verifica o estado do pedido antes de tentar novamente.');
      router.push(dados.checkoutUrl);
    } catch (err) {
      setPaymentError(err instanceof Error && !(err instanceof TypeError) ? err.message
        : 'Não conseguimos confirmar a resposta. Tenta novamente para recuperar esta encomenda com a mesma referência.');
    } finally {
      submissionInProgress.current = false;
      setAutoSubmitting(false);
    }
  };

  const handleUploadProof = async () => {
    if (!paymentProof) { alert('Por favor, selecione o comprovativo'); return; }
    const orderId = manualOrderId ?? createOrderMutation.data?.orderId;
    if (!orderId) { alert('Pedido não encontrado. Tente novamente.'); return; }

    setUploading(true);
    try {
      const fileExt  = paymentProof.name.split('.').pop();
      const filePath = `${orderId}/${Date.now()}.${fileExt}`;

      const { error: uploadError } = await supabase.storage
        .from('payment-proofs')
        .upload(filePath, paymentProof);

      if (uploadError) throw uploadError;

      const res = await fetch('/api/attach-proof', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ orderId, path: filePath }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Falha ao anexar comprovativo');
      }

      // Comprovativo entregue: o pedido deixa de estar à espera desta pessoa.
      clearPendingProof(localStorage, orderId);
      localStorage.removeItem('cart');
      router.push(`/order-status/${orderId}`);
    } catch (error) {
      alert('Erro ao carregar comprovativo: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setUploading(false);
    }
  };

  useEffect(() => {
    try {
      agentCheckout.current = Boolean(sessionStorage.getItem(AGENT_CHECKOUT_KEY));
    } catch { /* O checkout normal funciona sem armazenamento de sessão. */ }
    const saved = localStorage.getItem('cart');
    if (saved) setCart(JSON.parse(saved));
    const savedCode = localStorage.getItem('referral_code');
    if (savedCode) {
      setCouponInput(savedCode);
      setShowCoupon(true);
      // Revalida com a loja (1113): a pré-visualização precisa do tipo e do
      // valor, e um código entretanto esgotado ou de outra loja diz-se já aqui,
      // não no fim da compra.
      void applyCoupon(savedCode);
    }

    // O que o cliente escreveu da última vez, neste browser.
    const known = readSavedCustomer(localStorage);
    if (known) {
      setCustomerName((n) => n || known.name);
      setCustomerPhone((p) => p || known.phone);
      setCustomerEmail((e) => e || known.email);
    }
    // Uma selecção assistida traz a sua zona: a morada de memória não se mete.
    const lastAddress = agentCheckout.current ? null : readSavedAddress(localStorage);
    if (lastAddress) {
      rememberedAddress.current = lastAddress;
      setAddress((a) => a || lastAddress.address);
      setAddressRestored(true);
    }
    setCartHydrated(true);
  }, []);

  useEffect(() => {
    // Só persistir depois de ler o carrinho: StrictMode repete os efeitos de
    // montagem e não pode gravar o [] inicial por cima da selecção guardada.
    if (cartHydrated) localStorage.setItem('cart', JSON.stringify(cart));
  }, [cart, cartHydrated]);

  // Preenche o que o cliente já nos deu. Só toca em campos vazios — se ele
  // escreveu outra coisa nesta sessão, é a dele que vale.
  useEffect(() => {
    if (!profile) return;
    setCustomerName((n) => n || profile.name || '');
    setCustomerPhone((p) => p || profile.phone || '');
    const favourite = profile.addresses.find((a) => a.is_default) ?? profile.addresses[0];
    // Uma selecção assistida já tem zona: a morada automática não a substitui.
    if (favourite && !agentCheckout.current) setAddressId((cur) => cur || favourite.id);
  }, [profile]);

  // A zona pertence à loja: uma morada guardada com zona de Maputo não
  // pré-selecciona nada quando o carrinho é da Matola. A morada continua a
  // servir; a taxa é que tem de ser escolhida outra vez.
  useEffect(() => {
    if (!addressId || !profile) return;
    const saved = profile.addresses.find((a) => a.id === addressId);
    if (!saved) return;
    setAddress(saved.address);
    setAddressLabel(saved.label);
    const zoneBelongsHere = zones?.some((z: any) => z.id === saved.delivery_zone_id);
    setDeliveryZoneId(zoneBelongsHere ? String(saved.delivery_zone_id) : '');
  }, [addressId, profile, zones]);

  useEffect(() => {
    if (agentPreferencesConsumed.current || !menuData || parseStoreCookie(document.cookie) !== storeSlug) return;
    agentPreferencesConsumed.current = true;
    try {
      const preference = consumeAgentCheckout(sessionStorage, storeSlug, zones.map((zone: { id: string }) => zone.id));
      if (preference) {
        setFulfillmentType(preference.fulfillmentType);
        setDeliveryZoneId(preference.deliveryZoneId);
      }
    } catch { /* Storage recusado pelo browser: preencher o canal normalmente. */ }
  }, [menuData, storeSlug, zones]);

  // Zona da morada de memória: só se for desta loja (a de Maputo não serve à
  // Matola). Vem depois da selecção assistida e nunca pisa uma zona já escolhida.
  useEffect(() => {
    const zoneId = rememberedAddress.current?.zoneId;
    if (!zoneId || addressId || !zones.some((z: any) => z.id === zoneId)) return;
    setDeliveryZoneId((cur) => cur || zoneId);
  }, [zones, addressId]);

  // Guarda o que o cliente escreveu para a próxima encomenda: no browser
  // sempre, e na conta quando o telemóvel já é reconhecido. Fire and forget —
  // a venda nunca espera nem pára por causa disto (§1, regra 1).
  function rememberCustomer(values: CheckoutValues) {
    const delivery = values.delivery && values.address.trim() !== '';
    rememberCheckout(
      localStorage,
      { name: values.name, phone: values.phone, email: values.email },
      delivery ? { address: values.address, zoneId: values.zoneId || null } : null,
    );
    if (!profile || !delivery || addressId) return;
    saveAddress({
      label: addressLabel || 'Morada',
      address: values.address,
      zoneId: values.zoneId || null,
    }).catch(() => {});
  }

  /** Vai entregar noutro sítio: esquece a morada guardada neste browser. */
  function forgetAddress() {
    forgetSavedAddress(localStorage);
    rememberedAddress.current = null;
    setAddress('');
    setAddressRestored(false);
  }

  /** Telemóvel partilhado: sai da conta e esquece os dados deste cliente. */
  function notMe() {
    void logout();
    forgetCheckout(localStorage);
    rememberedAddress.current = null;
    setCustomerName('');
    setCustomerPhone('');
    setCustomerEmail('');
    setAddressId('');
    setAddress('');
    setDeliveryZoneId('');
    setAddressRestored(false);
  }

  const fmt = (cents: number) => formatMT(cents as Cents);
  const dueCents = Math.max(0, total - discountPreview());
  const storeName: string | undefined = menuData?.store?.short_name;

  // ─── Loading ───────────────────────────────────────────────────────────────

  // Também espera pela verificação do pedido por pagar: sem isso o formulário
  // pisca antes de o ecrã do comprovativo voltar.
  if (isLoadingMenu || checkingPending) {
    return (
      <div className="hs hf" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16 }}>
        <div style={{ textAlign: 'center' }}>
          <div className="hf-spin" style={{ width: 32, height: 32, margin: '0 auto 16px', borderRadius: '50%', border: '2px solid var(--hs-line)', borderTopColor: 'var(--hs-gold)' }} />
          <p style={{ color: 'var(--hs-ink-mute)', fontSize: 14 }}>A carregar…</p>
        </div>
      </div>
    );
  }

  // ─── Ecrã de pagamento manual ──────────────────────────────────────────────

  if (showPaymentScreen) {
    const isMpesa = manualMethod === 'mpesa';
    const number  = isMpesa ? menuData?.mpesa_number : menuData?.emola_number;
    const holder  = isMpesa ? menuData?.mpesa_name   : menuData?.emola_name;
    // Num pedido recuperado manda o total do servidor: o carrinho pode já ter
    // sido mexido, o pedido não.
    const payableCents = resumed ? resumed.totalCents : dueCents;

    return (
      <div className="hs hf" style={{ minHeight: '100vh' }}>
        <div className="hf-page">
          <FunnelRail step={2} storeName={storeName} />

          {/* Quem volta do M-Pesa precisa de saber, antes de tudo, que não tem
              de encomendar outra vez. */}
          {resumed && (
            <section className="hf-sec">
              <div className="hf-panel is-ok" style={{ padding: 16 }}>
                <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.24em', textTransform: 'uppercase', color: 'var(--hs-ink-mute)' }}>
                  O teu pedido está guardado
                </div>
                <p style={{ margin: '10px 0 0', fontSize: 14, lineHeight: 1.45, color: 'var(--hs-ink-dim)' }}>
                  {resumed.orderNumber
                    ? <>O pedido <strong className="num" style={{ color: 'var(--hs-ink)' }}>{resumed.orderNumber}</strong> está à espera do comprovativo. Não encomendes outra vez — anexa aqui em baixo.</>
                    : <>O teu pedido está à espera do comprovativo. Não encomendes outra vez — anexa aqui em baixo.</>}
                </p>
              </div>
            </section>
          )}

          {/* O valor é a capa: é por ele que a loja reconhece o pagamento. */}
          <section className="hf-hero hf-hero-glow-c" style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.28em', textTransform: 'uppercase', color: 'var(--hs-ink-mute)' }}>
              Total a pagar
            </div>
            <div
              className="num"
              style={{ fontFamily: 'var(--font-display)', fontSize: 68, lineHeight: .94, letterSpacing: '-.01em', color: 'var(--hs-gold)', marginTop: 12 }}
            >
              {fmt(payableCents)}
            </div>
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(String(payableCents / 100))}
              className="hf-btn hf-btn-ghost hf-btn-sm"
              style={{ margin: '14px auto 0' }}
            >
              <IcoCopy size={14} />
              Copiar valor
            </button>
            <p className="hf-lead is-centered" style={{ fontSize: 11, color: 'var(--hs-ink-faint)', maxWidth: 280 }}>
              Transfere este valor exacto. É assim que sabemos que o pagamento é teu.
            </p>
          </section>

          {/* Método + número */}
          <section className="hf-sec">
            <div className="hf-seg">
              <button type="button" onClick={() => setManualMethod('mpesa')} className={`hf-seg-opt${isMpesa ? ' is-on' : ''}`}>M-Pesa</button>
              <button type="button" onClick={() => setManualMethod('emola')} className={`hf-seg-opt${!isMpesa ? ' is-on' : ''}`}>e-Mola</button>
            </div>

            {number ? (
              <div className="hf-panel is-gold" style={{ marginTop: 18, padding: 20 }}>
                <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.24em', textTransform: 'uppercase', color: 'var(--hs-ink-mute)' }}>Enviar para</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12 }}>
                  <span className="num" style={{ fontFamily: 'var(--font-condensed)', fontSize: 30, lineHeight: 1, letterSpacing: '.08em', color: 'var(--hs-ink)' }}>
                    {number}
                  </span>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(String(number))}
                    className="hf-btn hf-btn-ghost hf-btn-sm"
                    style={{ marginLeft: 'auto' }}
                  >
                    <IcoCopy size={14} />
                    Copiar
                  </button>
                </div>
                {holder && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--hs-line)' }}>
                    <span style={{ color: 'var(--hs-ink-mute)', display: 'flex' }}><IcoUser size={16} /></span>
                    <span style={{ fontSize: 14, color: 'var(--hs-ink-dim)' }}>{holder}</span>
                    <span style={{ marginLeft: 'auto', fontSize: 9, fontWeight: 700, letterSpacing: '.18em', textTransform: 'uppercase', color: 'var(--hs-ink-faint)' }}>
                      Conta oficial
                    </span>
                  </div>
                )}
                {/* Anti-burla: o nome que aparece no telemóvel é a única
                    verificação que o cliente tem antes de largar o dinheiro. */}
                <p className="hf-note" style={{ marginTop: 12 }}>
                  <span className="hf-warn" style={{ display: 'flex' }}><IcoShield size={15} /></span>
                  Se o nome que aparece no teu telemóvel for outro, não envies — fala connosco.
                </p>
              </div>
            ) : (
              <p className="hf-note" style={{ marginTop: 18 }}>
                Esta loja ainda não tem número de {isMpesa ? 'M-Pesa' : 'e-Mola'} configurado. Escolhe o outro método ou fala com a loja.
              </p>
            )}
          </section>

          {/* Três passos */}
          <section className="hf-sec">
            <SectionHead>Três passos</SectionHead>
            <ol style={{ margin: 0, padding: 0, listStyle: 'none' }}>
              {[
                <>Envia <strong className="num" style={{ color: 'var(--hs-ink)' }}>{fmt(payableCents)}</strong> para o número acima.</>,
                <>Guarda o SMS de confirmação ou tira print.</>,
                <>Anexa aqui em baixo. Confirmamos em poucos minutos e a chapa arranca.</>,
              ].map((text, i) => (
                <li key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 14, padding: '13px 0', borderBottom: i < 2 ? '1px solid rgba(255,255,255,.07)' : undefined }}>
                  <span className="hf-num" style={{ minWidth: 22, lineHeight: 1.3 }}>{`0${i + 1}`}</span>
                  <span style={{ fontSize: 14, lineHeight: 1.45, color: 'var(--hs-ink-dim)' }}>{text}</span>
                </li>
              ))}
            </ol>
          </section>

          {/* Anexo */}
          <section className="hf-sec">
            {paymentProof ? (
              <div className="hf-panel is-ok" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: 16 }}>
                <span className="hf-ok" style={{ display: 'flex' }}><IcoCheck size={20} /></span>
                <div style={{ flex: '1 1 auto', minWidth: 0 }}>
                  <div style={{ fontSize: 14, color: 'var(--hs-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{paymentProof.name}</div>
                  <div className="num" style={{ fontSize: 11, color: 'var(--hs-ink-mute)', marginTop: 4 }}>
                    {(paymentProof.size / 1024 / 1024).toFixed(1)} MB · anexado
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPaymentProof(null)}
                  aria-label="Remover comprovativo"
                  style={{ width: 44, height: 44, display: 'grid', placeItems: 'center', color: 'var(--hs-ink-mute)', flexShrink: 0 }}
                >
                  ✕
                </button>
              </div>
            ) : (
              <label
                style={{
                  display: 'block', textAlign: 'center', cursor: 'pointer',
                  border: '1.5px dashed color-mix(in srgb, var(--hs-gold) 45%, transparent)',
                  borderRadius: 12, padding: '30px 20px',
                  background: 'color-mix(in srgb, var(--hs-gold) 4%, transparent)',
                }}
              >
                <span style={{ width: 52, height: 52, borderRadius: '50%', margin: '0 auto', display: 'grid', placeItems: 'center', color: 'var(--hs-gold)', border: '1px solid color-mix(in srgb, var(--hs-gold) 40%, transparent)', background: 'color-mix(in srgb, var(--hs-gold) 8%, transparent)' }}>
                  <IcoUpload size={22} />
                </span>
                <span style={{ display: 'block', fontFamily: 'var(--font-condensed)', fontSize: 20, letterSpacing: '.12em', textTransform: 'uppercase', color: 'var(--hs-ink)', marginTop: 14 }}>
                  Anexar comprovativo
                </span>
                <span style={{ display: 'block', fontSize: 11, color: 'var(--hs-ink-mute)', marginTop: 6 }}>Print, foto ou PDF</span>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={(e) => setPaymentProof(e.target.files?.[0] || null)}
                  disabled={uploading}
                  className="sr-only"
                  style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
                />
              </label>
            )}
          </section>

          <div className="hf-bar">
            <button onClick={handleUploadProof} disabled={uploading || !paymentProof} className="hf-btn hf-btn-gold">
              {uploading ? 'A enviar…' : 'Enviar comprovativo'}
              {!uploading && <IcoArrow />}
            </button>
            <p className="hf-note" style={{ justifyContent: 'center', marginTop: 14, color: 'var(--hs-ink-faint)' }}>
              O teu comprovativo só é visto pela equipa da loja.
            </p>
            {/* Quem já desistiu deste não fica preso ao ecrã de pagamento. */}
            {resumed && (
              <button type="button" onClick={startOverFromPending} className="hf-act" style={{ margin: '10px auto 0', display: 'block' }}>
                Já não vou pagar este — fazer outro pedido
              </button>
            )}
          </div>
          <FunnelFoot />
        </div>
      </div>
    );
  }

  // ─── Formulário principal ──────────────────────────────────────────────────

  const isSubmitting = createOrderMutation.isPending || autoSubmitting;
  const ctaLabel = isSubmitting
    ? (activePaymentFlow === 'auto' ? (isDirectPayment ? 'A iniciar pagamento…' : 'A redirecionar…') : 'A criar pedido…')
    : `Pagar ${fmt(dueCents)}`;

  return (
    <div className="hs hf hs-checkout" style={{ minHeight: '100vh' }}>
      <div className="hf-page">
        <FunnelRail step={1} storeName={storeName} onBack={() => router.push(`/l/${storeSlug}`)} />

        <section className="hf-hero hf-hero-glow">
          <p className="hf-eyebrow">Finalizar pedido</p>
          <h1 className="hf-display">
            Quase<br />na <span className="hf-flame">chapa.</span>
          </h1>
        </section>

        {/* Recapitulação: o cliente sabe o que compra e quanto custa antes de
            preencher o que quer que seja. */}
        <div className="hf-recap">
          <span style={{ fontSize: 14, color: 'var(--hs-ink-mute)' }}>
            {cart.length} {cart.length === 1 ? 'artigo' : 'artigos'}
          </span>
          <span style={{ width: 3, height: 3, borderRadius: '50%', background: 'var(--hs-ink-faint)' }} />
          <span className="hf-recap-total num">{fmt(dueCents)}</span>
          <button type="button" onClick={() => router.push(`/l/${storeSlug}`)} className="hf-act">
            Editar
          </button>
        </div>

        {/* ── 01 Os teus dados ─────────────────────────────────────────── */}
        {/* Sempre os três campos, já preenchidos para quem voltou — com conta
            ou só com a memória deste browser. Editáveis: quem encomenda para
            outra pessoa corrige ali mesmo. */}
        <section className="hf-sec">
          <SectionHead n={1}>Os teus dados</SectionHead>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <label style={{ display: 'block' }}>
              <span className="hf-lbl">Nome *</span>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <span style={{ position: 'absolute', left: 16, color: 'var(--hs-ink-mute)', display: 'flex', pointerEvents: 'none' }}><IcoUser /></span>
                <input ref={fieldRefs.name} type="text" name="name" required autoComplete="name" value={customerName} onChange={(e) => { setCustomerName(e.target.value); clearFieldError('name'); }} aria-invalid={fieldErrors.name ? true : undefined} aria-describedby={fieldErrors.name ? 'err-name' : undefined} className="hf-fld" style={{ paddingLeft: 46 }} placeholder="O teu nome" />
              </div>
              {fieldErrors.name && <p id="err-name" role="alert" className="hf-fld-err">{fieldErrors.name}</p>}
            </label>
            <label style={{ display: 'block' }}>
              <span className="hf-lbl">Telefone *</span>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <span style={{ position: 'absolute', left: 16, color: 'var(--hs-ink-mute)', display: 'flex', pointerEvents: 'none' }}><IcoPhone /></span>
                <input ref={fieldRefs.phone} type="tel" name="tel" required autoComplete="tel" value={customerPhone} onChange={(e) => { setCustomerPhone(e.target.value); clearFieldError('phone'); }} aria-invalid={fieldErrors.phone ? true : undefined} aria-describedby={fieldErrors.phone ? 'err-phone' : undefined} className="hf-fld num" style={{ paddingLeft: 46 }} placeholder="+258 XX XXX XXXX" />
              </div>
              {fieldErrors.phone && <p id="err-phone" role="alert" className="hf-fld-err">{fieldErrors.phone}</p>}
            </label>
            <label style={{ display: 'block' }}>
              <span className="hf-lbl">Email *</span>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <span style={{ position: 'absolute', left: 16, color: 'var(--hs-ink-mute)', display: 'flex', pointerEvents: 'none' }}><IcoMail /></span>
                <input ref={fieldRefs.email} type="email" name="email" required autoComplete="email" inputMode="email" value={customerEmail} onChange={(e) => { setCustomerEmail(e.target.value); clearFieldError('email'); }} aria-invalid={fieldErrors.email ? true : undefined} aria-describedby={fieldErrors.email ? 'err-email' : undefined} className="hf-fld" style={{ paddingLeft: 46 }} placeholder="email@exemplo.com" />
              </div>
              {fieldErrors.email && <p id="err-email" role="alert" className="hf-fld-err">{fieldErrors.email}</p>}
            </label>

            {fiscalActive && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, cursor: 'pointer' }}>
                  <input type="checkbox" checked={wantInvoice} onChange={(e) => setWantInvoice(e.target.checked)} style={{ width: 20, height: 20 }} />
                  <span style={{ fontSize: 15 }}>Quero factura com NUIT</span>
                </label>
                {wantInvoice && (
                  <>
                    <label style={{ display: 'block' }}>
                      <span className="hf-lbl">NUIT *</span>
                      <input type="text" inputMode="numeric" autoComplete="off" value={fiscalBuyer.nuit} onChange={(e) => setFiscalBuyer({ ...fiscalBuyer, nuit: e.target.value })} className="hf-fld num" placeholder="9 dígitos" />
                    </label>
                    <label style={{ display: 'block' }}>
                      <span className="hf-lbl">Nome ou empresa na factura *</span>
                      <input type="text" autoComplete="organization" value={fiscalBuyer.name} onChange={(e) => setFiscalBuyer({ ...fiscalBuyer, name: e.target.value })} className="hf-fld" />
                    </label>
                    <label style={{ display: 'block' }}>
                      <span className="hf-lbl">Morada na factura</span>
                      <input type="text" autoComplete="street-address" value={fiscalBuyer.address} onChange={(e) => setFiscalBuyer({ ...fiscalBuyer, address: e.target.value })} className="hf-fld" />
                    </label>
                  </>
                )}
              </div>
            )}

            {profile ? (
              <button type="button" onClick={notMe} style={{ display: 'flex', alignItems: 'center', gap: 11, minHeight: 44, color: 'var(--hs-ink-mute)' }}>
                <IcoUser />
                <span style={{ fontSize: 14 }}>Este telemóvel já te conhece.</span>
                <span className="hf-act">Não sou eu</span>
              </button>
            ) : accountReady && (
              /* Telemóvel novo: entrar em vez de escrever tudo de novo. */
              <LoginInline requestCode={requestCode} verifyCode={verifyCode} defaultPhone={customerPhone} />
            )}
          </div>
        </section>

        {/* ── 02 Como e quando ─────────────────────────────────────────── */}
        <section className="hf-sec">
          <SectionHead n={2}>Como e quando</SectionHead>
          <div className="hf-tiles is-2">
            <Tile
              selected={fulfillmentType === 'pickup'}
              onClick={() => setFulfillmentType('pickup')}
              icon={<IcoStore />}
              title="Levantar"
              sub="No balcão"
            />
            <Tile
              selected={fulfillmentType === 'delivery'}
              onClick={() => setFulfillmentType('delivery')}
              icon={<IcoScooter />}
              title="Entrega"
              sub="Na tua morada"
            />
          </div>

          {fulfillmentType === 'delivery' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 14 }}>
              {/* Moradas guardadas. Só aparecem com sessão NESTE dispositivo —
                  nunca a partir de um número de telefone escrito por alguém. */}
              {profile && profile.addresses.length > 0 && (
                <div>
                  <span className="hf-lbl">Onde entregamos</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                    {profile.addresses.map((saved) => (
                      <button
                        key={saved.id}
                        type="button"
                        onClick={() => setAddressId(saved.id)}
                        aria-pressed={addressId === saved.id}
                        className={`hf-chip${addressId === saved.id ? ' is-on' : ''}`}
                      >
                        <IcoPin size={15} />
                        {saved.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        rememberedAddress.current = null;
                        setAddressId(''); setAddress(''); setDeliveryZoneId(''); setAddressLabel('Outra'); setAddressRestored(false);
                      }}
                      aria-pressed={addressId === ''}
                      className={`hf-chip${addressId === '' ? ' is-on' : ''}`}
                    >
                      <IcoPlus size={14} />
                      Nova morada
                    </button>
                  </div>
                </div>
              )}

              <label style={{ display: 'block' }}>
                <span className="hf-lbl">Zona de entrega *</span>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <span style={{ position: 'absolute', left: 16, color: 'var(--hs-ink-mute)', display: 'flex', pointerEvents: 'none' }}><IcoPin /></span>
                  <select
                    ref={fieldRefs.zone}
                    value={deliveryZoneId}
                    onChange={(e) => { setDeliveryZoneId(e.target.value); clearFieldError('zone'); }}
                    aria-invalid={fieldErrors.zone ? true : undefined}
                    aria-describedby={fieldErrors.zone ? 'err-zone' : undefined}
                    className="hf-fld"
                    style={{ paddingLeft: 46 }}
                  >
                    <option value="">Selecciona uma zona</option>
                    {zones?.map((zone: any) => (
                      <option key={zone.id} value={zone.id}>{zone.name} (+{fmt(zone.fee_cents)})</option>
                    ))}
                  </select>
                </div>
                {fieldErrors.zone && <p id="err-zone" role="alert" className="hf-fld-err">{fieldErrors.zone}</p>}
              </label>
              <label style={{ display: 'block' }}>
                <span className="hf-lbl">Morada *</span>
                <input
                  ref={fieldRefs.address}
                  type="text"
                  name="address"
                  autoComplete="street-address"
                  value={address}
                  onChange={(e) => { setAddress(e.target.value); setAddressRestored(false); clearFieldError('address'); }}
                  aria-invalid={fieldErrors.address ? true : undefined}
                  aria-describedby={fieldErrors.address ? 'err-address' : undefined}
                  className="hf-fld"
                  placeholder="Rua, número, bairro, ponto de referência…"
                />
                {fieldErrors.address && <p id="err-address" role="alert" className="hf-fld-err">{fieldErrors.address}</p>}
              </label>
              {addressRestored && !addressId && address !== '' && (
                <p className="hf-note" style={{ alignItems: 'center', marginTop: -6 }}>
                  <span className="hf-ok" style={{ display: 'flex' }}><IcoCheck size={14} /></span>
                  <span>Morada da tua última encomenda.</span>
                  <button type="button" onClick={forgetAddress} className="hf-act" style={{ minHeight: 32 }}>
                    Outra morada
                  </button>
                </p>
              )}

              {profile && !addressId && address.trim() !== '' && (
                <div>
                  <span className="hf-lbl">Guardar esta morada como</span>
                  <div style={{ display: 'flex', gap: 10 }}>
                    {['Casa', 'Trabalho', 'Outra'].map((option) => (
                      <button
                        key={option}
                        type="button"
                        onClick={() => setAddressLabel(option)}
                        aria-pressed={addressLabel === option}
                        className={`hf-chip${addressLabel === option ? ' is-on' : ''}`}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div style={{ marginTop: 14 }}>
            {scheduledFor === null ? (
              <div className="hf-fld">
                <span style={{ color: 'var(--hs-ink-mute)', display: 'flex' }}><IcoClock /></span>
                <span style={{ flex: '1 1 auto' }}>Agora</span>
                <button
                  type="button"
                  onClick={() => setScheduledFor(scheduleSlots[0]?.iso ?? null)}
                  disabled={scheduleSlots.length === 0}
                  className="hf-act"
                  style={{ opacity: scheduleSlots.length === 0 ? .4 : 1 }}
                >
                  {scheduleSlots.length === 0 ? 'Sem horários' : 'Agendar'}
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {/* Só horários em que esta loja abre — o servidor volta a validar. */}
                <select
                  value={scheduledFor}
                  onChange={(e) => setScheduledFor(e.target.value)}
                  aria-label="Horário de entrega"
                  className="hf-fld"
                >
                  {scheduleSlots.map((slot) => (
                    <option key={slot.iso} value={slot.iso}>{slot.label}</option>
                  ))}
                </select>
                <button type="button" onClick={() => setScheduledFor(null)} className="hf-act" style={{ marginLeft: 0 }}>
                  Quero agora
                </button>
              </div>
            )}
          </div>
        </section>

        {/* ── 03 Pagamento ─────────────────────────────────────────────── */}
        <section className="hf-sec">
          <SectionHead n={3}>Pagamento</SectionHead>

          {/* Toggle manual/auto — só aparece se o gateway estiver configurado */}
          {hasAutoPayment && (
            <div className="hf-seg" style={{ marginBottom: 16 }}>
              <button type="button" onClick={() => { setPaymentFlow('auto'); setPaymentError(null); }} className={`hf-seg-opt${activePaymentFlow === 'auto' ? ' is-on' : ''}`}>
                Pagar agora
                <small>pagas aqui</small>
              </button>
              <button type="button" onClick={() => { setPaymentFlow('manual'); setPaymentError(null); }} className={`hf-seg-opt${activePaymentFlow === 'manual' ? ' is-on' : ''}`}>
                Comprovativo
                <small>já paguei</small>
              </button>
            </div>
          )}

          {activePaymentFlow === 'manual' ? (
            <div className="hf-tiles is-2">
              <Tile tight selected={manualMethod === 'mpesa'} onClick={() => setManualMethod('mpesa')} title="M-Pesa" sub="Comprovativo" />
              <Tile tight selected={manualMethod === 'emola'} onClick={() => setManualMethod('emola')} title="e-Mola" sub="Comprovativo" />
            </div>
          ) : (
            <>
              <div className={`hf-tiles is-${onlineMethods.length === 3 ? '3' : '2'}`} style={{ marginBottom: 16 }}>
                {onlineMethods.map((method) => (
                  <Tile
                    key={method}
                    tight
                    selected={autoMethod === method}
                    onClick={() => { setAutoMethod(method); setPaymentError(null); }}
                    title={method === 'mpesa' ? 'M-Pesa' : method === 'emola' ? 'e-Mola' : 'Cartão'}
                    sub={getPaymentMode(paymentProvider, menuData?.emola_provider, method).endsWith('_sim') ? 'Simulação'
                      : method === 'credit_card' ? 'Visa · MC' : 'Online'}
                  />
                ))}
              </div>
              {isDirectPayment ? (
                <>
                  <label style={{ display: 'block' }}>
                    <span className="hf-lbl">Número {isEmolaDirect ? 'e-Mola' : 'M-Pesa'} *</span>
                    <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                      <span style={{ position: 'absolute', left: 16, color: 'var(--hs-ink-mute)', display: 'flex', pointerEvents: 'none' }}><IcoPhone /></span>
                      <input
                        type="tel"
                        inputMode="numeric"
                        autoComplete="tel"
                        className="hf-fld num"
                        style={{ paddingLeft: 46 }}
                        placeholder={isEmolaDirect ? '+258 XX XXX XXXX' : '84 123 4567'}
                        value={(isEmolaDirect ? emolaPhone : mpesaPhone) || customerPhone}
                        onChange={(e) => {
                          if (isEmolaDirect) setEmolaPhone(e.target.value);
                          else setMpesaPhone(e.target.value);
                          setPaymentError(null);
                        }}
                      />
                    </div>
                  </label>

                  {isSimulatedPayment ? (
                    <p role="status" className="hf-note" style={{ marginTop: 14 }}>
                      Simulação {isEmolaDirect ? 'e-Mola' : 'M-Pesa'}: este teste não contacta a operadora nem movimenta dinheiro.
                    </p>
                  ) : isEmolaDirect ? (
                    <p className="hf-note" style={{ marginTop: 14 }}>
                      O pagamento e-Mola directo está em preparação. Se estiver indisponível, podes usar comprovativo.
                    </p>
                  ) : (
                    <p className="hf-note" style={{ marginTop: 14 }}>
                      Vais receber um pedido de PIN neste número. Confirma no telemóvel e
                      <strong> não feches esta página</strong> — ela avisa-te quando estiver pago.
                    </p>
                  )}
                </>
              ) : (
                <p className="hf-note" style={{ marginTop: 14 }}>
                  {autoMethod === 'emola' ? 'Vais continuar para o pagamento e-Mola.'
                    : autoMethod === 'credit_card' ? 'Vais continuar para o pagamento com cartão.'
                    : 'Vais continuar para o pagamento M-Pesa.'}
                  {' '}Confirma o pagamento na página seguinte e regressa para acompanhar o pedido.
                </p>
              )}
            </>
          )}

          {paymentError && (
            <p role="status" className="hf-note" style={{ marginTop: 10, color: 'var(--hs-ember)' }}>
              {paymentError}
            </p>
          )}

          <p className="hf-note" style={{ marginTop: 14 }}>
            <span className="hf-ok" style={{ display: 'flex' }}><IcoShield /></span>
            Pagamento seguro.
          </p>
        </section>

        {/* ── Resumo ───────────────────────────────────────────────────── */}
        <section className="hf-sec is-raised">
          <SectionHead action={<button type="button" onClick={() => router.push(`/l/${storeSlug}`)} className="hf-act">Editar</button>}>
            O teu pedido
          </SectionHead>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {cart.map((item, idx) => {
              const menuItem = menuData?.categories
                .flatMap((c: any) => c.items)
                .find((i: any) => i.id === item.menuItemId);
              const variant = item.variantId ? menuItem?.variants?.find((v: MenuVariant) => v.id === item.variantId) : undefined;
              const addons = (menuItem?.addons ?? []).filter((a: MenuAddon) => (item.addonIds ?? []).includes(a.id));
              const detail = [variant?.name, ...addons.map((a: MenuAddon) => a.name)].filter(Boolean).join(' · ');
              return (
                <div key={idx} className="hf-line">
                  <span className="hf-line-q num">{item.qty}x</span>
                  <span className="hf-line-n">
                    {menuItem?.name}
                    {detail && <small>{detail}</small>}
                  </span>
                  <span className="hf-line-p num">
                    {fmt(lineUnitPrice(menuItem, item.variantId, item.addonIds, item.modifiers) * item.qty)}
                  </span>
                </div>
              );
            })}
          </div>

          <hr className="hf-div" />

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <dl className="hf-sum"><dt>Subtotal</dt><dd className="num">{fmt(subtotal)}</dd></dl>
            {deliveryFee > 0 && (
              <dl className="hf-sum"><dt>Entrega</dt><dd className="num">+ {fmt(deliveryFee)}</dd></dl>
            )}
            {promo.deliveryDiscountCents > 0 && (
              <dl className="hf-sum is-off"><dt>Entrega</dt><dd>Grátis</dd></dl>
            )}
            {promo.bogoDiscountCents > 0 && (
              <dl className="hf-sum is-off"><dt>2x1 — {promo.bogoFreeItem} grátis</dt><dd className="num">− {fmt(promo.bogoDiscountCents)}</dd></dl>
            )}
            {promo.couponDiscountCents > 0 && (
              <dl className="hf-sum is-off"><dt>Desconto ({referralCode})</dt><dd className="num">− {fmt(promo.couponDiscountCents)}</dd></dl>
            )}
            {promo.bogoOneAway && (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--hs-gold, #e5a93c)' }}>
                {promotions?.bogo?.label || '2x1'}: junta mais {promotions?.bogo?.same_item_only === false ? 'um produto da promo' : 'um igual'} e o segundo sai grátis.
              </p>
            )}
            {promo.missingForFreeDeliveryCents > 0 && (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--hs-ink-dim)' }}>
                Faltam <strong className="num">{fmt(promo.missingForFreeDeliveryCents)}</strong> para a entrega ficar grátis.
              </p>
            )}
            {couponResult?.valid && couponResult.reward_type === 'free_item' && (
              <dl className="hf-sum is-off"><dt>{couponResult.gift_item_name ?? 'Item grátis'}</dt><dd>Grátis</dd></dl>
            )}

            {/* Cupão: link discreto, não uma secção com número próprio. */}
            {referralCode && couponResult?.valid ? (
              <div className="hf-panel is-ok" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 14 }}>
                <span className="hf-ok" style={{ display: 'flex' }}><IcoCheck size={16} /></span>
                <span className="num" style={{ flex: '1 1 auto', fontFamily: 'var(--font-condensed)', fontSize: 20, letterSpacing: '.18em', color: 'var(--hs-ink)' }}>
                  {referralCode}
                </span>
                <button type="button" onClick={removeCoupon} aria-label="Remover código" style={{ width: 44, height: 44, display: 'grid', placeItems: 'center', color: 'var(--hs-ink-mute)' }}>✕</button>
              </div>
            ) : showCoupon ? (
              <div>
                <div className="hf-fld-row">
                  <input
                    type="text"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                    onKeyDown={(e) => e.key === 'Enter' && applyCoupon()}
                    placeholder="O TEU CÓDIGO"
                    maxLength={50}
                    className="hf-fld num"
                    style={{ letterSpacing: '.16em' }}
                    aria-label="Código de desconto"
                  />
                  <button
                    type="button"
                    onClick={applyCoupon}
                    disabled={couponLoading || !couponInput.trim()}
                    className="hf-btn hf-btn-ghost hf-btn-sm"
                  >
                    {couponLoading ? '…' : 'Aplicar'}
                  </button>
                </div>
                {couponResult && !couponResult.valid && (
                  <p style={{ margin: '10px 0 0', fontSize: 13, color: 'var(--hs-ember)' }}>
                    {couponResult.reason === 'auto_redemption'          ? 'Não podes usar o teu próprio código.' :
                     couponResult.reason === 'already_redeemed'        ? 'Já usaste este código antes.' :
                     couponResult.reason === 'max_redemptions_reached' ? 'Este código atingiu o limite de utilizações.' :
                     couponResult.reason === 'wrong_store'             ? 'Este código não vale nesta loja.' :
                     'Código inválido ou expirado.'}
                  </p>
                )}
              </div>
            ) : (
              <button type="button" onClick={() => setShowCoupon(true)} style={{ display: 'flex', alignItems: 'center', gap: 11, minHeight: 44, color: 'var(--hs-ink-dim)' }}>
                <IcoTicket />
                <span style={{ fontSize: 14 }}>Tenho um código de desconto</span>
              </button>
            )}

            {referralCode && (
              <p style={{ margin: 0, fontSize: 11, color: 'var(--hs-ink-faint)' }}>
                O desconto final é confirmado pelo servidor.
              </p>
            )}
          </div>
        </section>

        {/* ── Barra de acção ───────────────────────────────────────────── */}
        <div className="hf-bar">
          <dl className="hf-bar-total">
            <dt>{referralCode || promo.discountCents > 0 ? 'Total estimado' : 'Total'}</dt>
            <dd className="num">{fmt(dueCents)}</dd>
          </dl>
          <button
            onClick={activePaymentFlow === 'auto' ? handleCreateAutoOrder : handleCreateManualOrder}
            disabled={cart.length === 0 || isSubmitting}
            className="hf-btn hf-btn-gold"
          >
            <span className="num">{ctaLabel}</span>
            {!isSubmitting && <IcoArrow />}
          </button>
        </div>
        <FunnelFoot />
      </div>
    </div>
  );
}
