import type { SupabaseClient } from "@supabase/supabase-js";
import { cents, formatMT } from "@delivery/core";

import { sendMail, type SendMailResult } from "./transport";

/**
 * Os emails de um pedido — destinatário e conteúdo saem **sempre da BD**.
 *
 * As rotas antigas recebiam `to`, assunto e HTML de quem as chamava e não
 * pediam sessão: qualquer pessoa na internet usava o SMTP do dono para mandar
 * o que quisesse a quem quisesse. Aqui quem chama só diz **que pedido** é; o
 * endereço é o `customer_email` gravado nesse pedido, e o email só sai se o
 * estado do pedido o justificar (aprovação só de pedido aprovado/pago, recusa
 * só de pedido cancelado).
 *
 * Tudo best-effort (CLAUDE §1): nada aqui lança.
 */

const PAID_STATES = [
  "approved",
  "paid",
  "in_preparation",
  "ready",
  "delivered",
] as const;

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function brandName(): string {
  return process.env.BRAND_NAME || "Delivery OS";
}

function money(totalCents: unknown): string {
  const n = Number(totalCents);
  return Number.isInteger(n) && n >= 0 ? formatMT(cents(n)) : "—";
}

export interface OrderEmailData {
  customerName: string | null;
  orderNumber: string;
  totalCents: number;
  paymentMethod: string | null;
  storeName?: string | null;
  storePhone?: string | null;
  /** De onde veio o desconto (1113). Ausente = pedido sem promoção ou BD antiga. */
  promo?: {
    bogoDiscountCents: number;
    bogoFreeItem: string | null;
    couponCode: string | null;
    couponDiscountCents: number;
    manualDiscountCents: number;
    deliveryDiscountCents: number;
  } | null;
  /** O que foi comprado. Ausente/vazio = o email sai sem a lista, como antes. */
  items?: OrderEmailItem[] | null;
  subtotalCents?: number | null;
  deliveryFeeCents?: number | null;
  fulfillmentType?: string | null;
  address?: string | null;
}

export interface OrderEmailItem {
  name: string;
  qty: number;
  /** Preço de uma unidade, já com tamanho, opções e extras (como o servidor o fixou). */
  unitPriceCents: number;
  variant?: string | null;
  /** Opções escolhidas e extras, já em texto ("Molho: Picante", "Extra: Bacon"). */
  details?: string[];
  notes?: string | null;
}

/** A tabela "o teu pedido". Só HTML de email (tabelas e estilos inline). */
function itemsSummary(o: OrderEmailData): string {
  const items = (o.items ?? []).filter((it) => it.name && it.qty > 0);
  if (items.length === 0) return '';
  const cell = 'padding:8px 0;border-bottom:1px solid #3a322c;vertical-align:top;';
  const rows = items.map((it) => {
    const extra = [
      it.variant ? escapeHtml(it.variant) : '',
      ...(it.details ?? []).map(escapeHtml),
      it.notes ? `Nota: ${escapeHtml(it.notes)}` : '',
    ].filter(Boolean);
    return `<tr>
          <td style="${cell}width:36px;color:#e5a93c;font-weight:bold;">${it.qty}×</td>
          <td style="${cell}">${escapeHtml(it.name)}${extra.length ? `<div style="font-size:13px;color:#a8a29e;margin-top:2px;">${extra.join(' · ')}</div>` : ''}</td>
          <td style="${cell}text-align:right;white-space:nowrap;">${money(it.unitPriceCents * it.qty)}</td>
        </tr>`;
  }).join('');
  const line = (label: string, value: string) =>
    `<tr><td></td><td style="padding:6px 0 0;color:#a8a29e;">${label}</td><td style="padding:6px 0 0;text-align:right;white-space:nowrap;color:#a8a29e;">${value}</td></tr>`;
  const subtotal = Number.isInteger(o.subtotalCents) ? line('Subtotal', money(o.subtotalCents)) : '';
  const delivery = o.fulfillmentType === 'delivery' && Number.isInteger(o.deliveryFeeCents)
    ? line('Entrega', o.deliveryFeeCents ? money(o.deliveryFeeCents) : 'Grátis')
    : '';
  return `
          <p style="margin:0 0 8px;"><strong>O seu pedido</strong></p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;color:#e5e5e5;font-size:15px;margin-bottom:12px;">
            ${rows}${subtotal}${delivery}
          </table>`;
}

function fulfillmentLine(o: OrderEmailData): string {
  if (o.fulfillmentType === 'delivery') {
    return `<p><strong>Entrega em:</strong> ${escapeHtml(o.address || '—')}</p>`;
  }
  if (o.fulfillmentType === 'pickup') return '<p><strong>Levantamento</strong> na loja</p>';
  return '';
}

function promoLines(p: OrderEmailData['promo']): string {
  if (!p) return '';
  const out: string[] = [];
  if (p.bogoDiscountCents > 0) {
    out.push(`<p><strong>2x1:</strong> ${escapeHtml(p.bogoFreeItem ?? 'produto')} grátis (−${money(p.bogoDiscountCents)})</p>`);
  }
  if (p.couponDiscountCents > 0) {
    out.push(`<p><strong>Desconto ${escapeHtml(p.couponCode ?? '')}:</strong> −${money(p.couponDiscountCents)}</p>`);
  }
  if (p.manualDiscountCents > 0) out.push(`<p><strong>Desconto:</strong> −${money(p.manualDiscountCents)}</p>`);
  if (p.deliveryDiscountCents > 0) out.push('<p><strong>Entrega grátis</strong></p>');
  return out.join('');
}

export function approvalEmail(o: OrderEmailData): {
  subject: string;
  html: string;
} {
  const store = o.storeName
    ? `<p><strong>Loja:</strong> ${escapeHtml(o.storeName)}${o.storePhone ? ` · ${escapeHtml(o.storePhone)}` : ""}</p>`
    : "";
  const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #e5a93c;">Pagamento Confirmado!</h1>
        <p>Olá ${escapeHtml(o.customerName)},</p>
        <p>O seu pagamento foi confirmado com sucesso.</p>
        <div style="background: #1a1614; color: #e5e5e5; padding: 20px; border-radius: 8px; margin: 20px 0;">
          <p><strong>Número do Pedido:</strong> ${escapeHtml(o.orderNumber)}</p>
          ${store}
          ${fulfillmentLine(o)}
          ${itemsSummary(o)}
          ${promoLines(o.promo)}
          <p><strong>Total Pago:</strong> ${money(o.totalCents)}</p>
          <p><strong>Método de Pagamento:</strong> ${escapeHtml(String(o.paymentMethod ?? "").toUpperCase())}</p>
        </div>
        <p>Obrigado pela sua encomenda!</p>
        <p>Equipa ${escapeHtml(brandName())}</p>
      </div>`;
  const subject = o.storeName
    ? `Pagamento confirmado — Pedido ${o.orderNumber} · ${o.storeName}`
    : `Pagamento confirmado — Pedido ${o.orderNumber}`;
  return { subject, html };
}

export function rejectionEmail(o: OrderEmailData & { reason: string }): {
  subject: string;
  html: string;
} {
  const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #e5a93c;">Pagamento Não Confirmado</h1>
        <p>Olá ${escapeHtml(o.customerName)},</p>
        <p>Lamentamos informar que o seu pagamento não foi confirmado.</p>
        <div style="background: #1a1614; color: #e5e5e5; padding: 20px; border-radius: 8px; margin: 20px 0;">
          <p><strong>Número do Pedido:</strong> ${escapeHtml(o.orderNumber)}</p>
          <p><strong>Método de Pagamento:</strong> ${escapeHtml(String(o.paymentMethod ?? "").toUpperCase())}</p>
          <p><strong>Motivo:</strong> ${escapeHtml(o.reason)}</p>
        </div>
        <p>Por favor, verifique os dados do pagamento ou entre em contacto com o restaurante.</p>
        <p>Equipa ${escapeHtml(brandName())}</p>
      </div>`;
  return {
    subject: `Pagamento Não Confirmado - Pedido ${o.orderNumber}`,
    html,
  };
}

export function ownerProofEmail(
  o: OrderEmailData & { fulfillmentType: string | null },
): { subject: string; html: string } {
  const html = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h1 style="color: #e5a93c;">Novo pedido com comprovativo</h1>
          <div style="background: #1a1614; color: #e5e5e5; padding: 20px; border-radius: 8px; margin: 20px 0;">
            <p><strong>Pedido:</strong> ${escapeHtml(o.orderNumber)}</p>
            <p><strong>Cliente:</strong> ${escapeHtml(o.customerName)}</p>
            <p><strong>Total:</strong> ${money(o.totalCents)}</p>
            <p><strong>Método:</strong> ${escapeHtml(String(o.paymentMethod ?? "").toUpperCase())}</p>
            <p><strong>Tipo:</strong> ${o.fulfillmentType === "delivery" ? "Entrega" : "Levantamento"}</p>
          </div>
          <p>Abre o painel para ver o comprovativo e aprovar/negar o pedido.</p>
        </div>`;
  return {
    subject: `Novo pedido ${o.orderNumber} — comprovativo recebido`,
    html,
  };
}

interface OrderRow {
  store_id: string;
  status: string;
  customer_email: string | null;
  customer_name: string | null;
  order_number: string;
  total_cents: number;
  payment_method: string | null;
  subtotal_cents: number | null;
  delivery_fee_cents: number | null;
  fulfillment_type: string | null;
  address: string | null;
  stores: { name: string | null; phone: string | null } | null;
}

export type OrderEmailOutcome =
  | SendMailResult
  | { ok: false; error: "order_not_found" | "no_recipient" | "invalid_state" };

async function loadOrder(
  svc: SupabaseClient,
  orderId: string,
): Promise<OrderRow | null> {
  try {
    const { data, error } = await svc
      .from("orders")
      .select(
        "store_id,status,customer_email,customer_name,order_number,total_cents,payment_method,subtotal_cents,delivery_fee_cents,fulfillment_type,address,stores(name,phone)",
      )
      .eq("id", orderId)
      .maybeSingle();
    if (error || !data) return null;
    return data as unknown as OrderRow;
  } catch {
    return null;
  }
}

/**
 * De onde veio o desconto (1113). Leitura à parte e best-effort: numa BD sem a
 * 1113 as colunas não existem, e isso nunca pode impedir o email de sair.
 */
async function loadPromo(svc: SupabaseClient, orderId: string): Promise<OrderEmailData["promo"]> {
  try {
    const { data, error } = await svc
      .from("orders")
      .select("discount_cents,bogo_discount_cents,bogo_free_item,manual_discount_cents,delivery_discount_cents,referral_code")
      .eq("id", orderId)
      .maybeSingle();
    if (error || !data) return null;
    const d = data as Record<string, number | string | null>;
    const n = (k: string) => Number(d[k] ?? 0);
    return {
      bogoDiscountCents: n("bogo_discount_cents"),
      bogoFreeItem: (d.bogo_free_item as string | null) ?? null,
      couponCode: (d.referral_code as string | null) ?? null,
      couponDiscountCents: n("discount_cents") - n("bogo_discount_cents") - n("manual_discount_cents"),
      manualDiscountCents: n("manual_discount_cents"),
      deliveryDiscountCents: n("delivery_discount_cents"),
    };
  } catch {
    return null;
  }
}

type ItemRow = {
  name_snapshot: string | null;
  qty: number | null;
  unit_price_cents: number | null;
  variant_name_snapshot?: string | null;
  notes: string | null;
  addons?: unknown;
  modifiers?: unknown;
};

const named = (value: unknown): string =>
  value && typeof value === 'object' && typeof (value as { name?: unknown }).name === 'string'
    ? (value as { name: string }).name.trim()
    : '';

/** Linhas do pedido em texto de email: opções escolhidas e extras como frases curtas. */
export function emailItemsFromRows(rows: ItemRow[]): OrderEmailItem[] {
  return rows.map((row) => {
    const details: string[] = [];
    for (const group of Array.isArray(row.modifiers) ? row.modifiers : []) {
      const g = group as { group_name?: unknown; options?: unknown };
      const options = (Array.isArray(g.options) ? g.options : []).map(named).filter(Boolean);
      if (options.length === 0) continue;
      details.push(typeof g.group_name === 'string' && g.group_name.trim()
        ? `${g.group_name.trim()}: ${options.join(', ')}`
        : options.join(', '));
    }
    const addons = (Array.isArray(row.addons) ? row.addons : []).map(named).filter(Boolean);
    if (addons.length) details.push(`Extras: ${addons.join(', ')}`);
    return {
      name: row.name_snapshot ?? '',
      qty: Number(row.qty) || 0,
      unitPriceCents: Number(row.unit_price_cents) || 0,
      variant: row.variant_name_snapshot ?? null,
      details,
      notes: row.notes?.trim() || null,
    };
  });
}

/**
 * O que foi comprado. Leitura à parte e best-effort como a da promoção: se
 * falhar, o email sai sem a lista — nunca deixa de sair por causa dela.
 */
async function loadItems(svc: SupabaseClient, orderId: string): Promise<OrderEmailItem[] | null> {
  try {
    const { data, error } = await svc
      .from("order_items")
      .select("name_snapshot,qty,unit_price_cents,variant_name_snapshot,notes,addons,modifiers")
      .eq("order_id", orderId)
      .order("id");
    if (error || !data) return null;
    return emailItemsFromRows(data as ItemRow[]);
  } catch {
    return null;
  }
}

function emailData(order: OrderRow): OrderEmailData {
  return {
    customerName: order.customer_name,
    orderNumber: order.order_number,
    totalCents: order.total_cents,
    paymentMethod: order.payment_method,
    storeName: order.stores?.name ?? null,
    storePhone: order.stores?.phone ?? null,
    subtotalCents: order.subtotal_cents,
    deliveryFeeCents: order.delivery_fee_cents,
    fulfillmentType: order.fulfillment_type,
    address: order.address,
  };
}

async function hasSequence(
  svc: SupabaseClient,
  order: OrderRow,
  orderId: string,
  event: string,
) {
  if (!order.store_id) return false;
  const { data } = await svc
    .from("email_jobs")
    .select("id")
    .eq("store_id", order.store_id)
    .eq("event_key", `${orderId}:${event}`)
    .limit(1)
    .maybeSingle();
  if (data) return true;
  // Pausar não pode fazer o transporte antigo contornar a decisão do dono.
  const { data: paused } = await svc
    .from("email_flows")
    .select("id")
    .eq("store_id", order.store_id)
    .eq("kind", "transactional")
    .eq("trigger", event)
    .eq("status", "paused")
    .limit(1)
    .maybeSingle();
  return Boolean(paused);
}

/** Email "pagamento confirmado" ao cliente do pedido — só se o pedido estiver aprovado/pago. */
export async function sendApprovalEmailForOrder(
  svc: SupabaseClient,
  orderId: string,
): Promise<OrderEmailOutcome> {
  const order = await loadOrder(svc, orderId);
  if (!order) return { ok: false, error: "order_not_found" };
  if (!order.customer_email) return { ok: false, error: "no_recipient" };
  if (!(PAID_STATES as readonly string[]).includes(order.status))
    return { ok: false, error: "invalid_state" };
  if (await hasSequence(svc, order, orderId, "paid")) return { ok: true };
  const [promo, items] = await Promise.all([loadPromo(svc, orderId), loadItems(svc, orderId)]);
  const { subject, html } = approvalEmail({ ...emailData(order), promo, items });
  return sendMail({
    to: order.customer_email,
    subject,
    html,
    storeId: order.store_id,
    event: "paid",
    variables: {
      nome: order.customer_name ?? "",
      pedido: String(order.order_number),
    },
  });
}

/** Email "pagamento não confirmado" ao cliente do pedido — só se o pedido estiver cancelado. */
export async function sendRejectionEmailForOrder(
  svc: SupabaseClient,
  orderId: string,
  reason: string,
): Promise<OrderEmailOutcome> {
  const order = await loadOrder(svc, orderId);
  if (!order) return { ok: false, error: "order_not_found" };
  if (!order.customer_email) return { ok: false, error: "no_recipient" };
  if (order.status !== "cancelled")
    return { ok: false, error: "invalid_state" };
  if (await hasSequence(svc, order, orderId, "cancelled")) return { ok: true };
  const { subject, html } = rejectionEmail({ ...emailData(order), reason });
  return sendMail({
    to: order.customer_email,
    subject,
    html,
    storeId: order.store_id,
    event: "cancelled",
    variables: {
      nome: order.customer_name ?? "",
      pedido: String(order.order_number),
    },
  });
}
