/**
 * Gate de integração do relatório mensal de vendas e do site na exportação do
 * contabilista (1142) contra o Supabase de teste.
 *
 * O que isto tranca:
 *   (a) o pedido do site pago por comprovativo (sem linha em `payments`) entra
 *       na exportação como pagamento confirmado do total — e o cancelado não;
 *   (b) o relatório conta só pedidos entregues do mês, no fuso de Maputo, com
 *       o balcão e o site juntos, e o mês anterior ao lado;
 *   (c) o cliente é o telefone: novo quando a primeira compra de sempre é do mês;
 *   (d) a porta: dono para todas as lojas, gerente só a sua, anónimo nunca.
 *
 * Usa Junho de 2020 (e Maio, o anterior): nenhum outro teste cria pedidos aí.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL ?? "http://localhost:54731";
const ANON_KEY =
  process.env.SUPABASE_ANON_KEY ??
  "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
const SERVICE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  "sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz";

type Report = {
  month: string;
  store_name: string | null;
  kpi: { pedidos: number; total: number; online_pedidos: number; online_total: number; balcao_pedidos: number };
  anterior: { pedidos: number; total: number; dias: number };
  dia: Array<{ d: string; n: number; t: number }>;
  pagamento: Array<{ m: string; n: number; t: number }>;
  produto: Array<{ p: string; q: number; t: number }>;
  variante: Array<{ p: string; v: string | null; q: number }>;
  cancel: Array<{ channel: string; n: number; t: number }>;
  clientes: { unicos: number; novos: number; recorrentes: number; novos_voltaram: number; pedidos_sem_tel: number };
};

let admin: SupabaseClient;
let anon: SupabaseClient;
let owner: SupabaseClient;
let maputoManager: SupabaseClient;
let matolaManager: SupabaseClient;
let maputoStoreId: string;
const userIds: string[] = [];
const orderIds: string[] = [];
const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const password = "Relatorio-Mensal-1142!";
// Telefones fictícios só deste teste (últimos 9 dígitos únicos por corrida).
const tail = String(Date.now()).slice(-6);
const phoneNew = `+258 84 1${tail}1`.slice(0, 17);
const phoneOld = `+258 84 2${tail}2`.slice(0, 17);

async function createStaff(role: "owner" | "manager", storeIds: string[]) {
  const email = `relatorio-${role}-${userIds.length}-${suffix}@delivery.test`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`Setup relatório: ${role} — ${error?.message}`);
  userIds.push(data.user.id);
  const { error: profileError } = await admin
    .from("staff_profiles")
    .insert({ user_id: data.user.id, full_name: `Relatório ${role}`, role, active: true });
  if (profileError) throw new Error(`Setup relatório: perfil — ${profileError.message}`);
  if (storeIds.length > 0) {
    const { error: accessError } = await admin
      .from("staff_stores")
      .insert(storeIds.map((store_id) => ({ user_id: data.user.id, store_id })));
    if (accessError) throw new Error(`Setup relatório: acesso — ${accessError.message}`);
  }
  const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { error: loginError } = await client.auth.signInWithPassword({ email, password });
  if (loginError) throw new Error(`Setup relatório: login — ${loginError.message}`);
  return client;
}

async function createOrder(input: {
  createdAt: string;
  totalCents: number;
  status: "delivered" | "cancelled" | "approved";
  channel: "counter" | "pickup";
  method: "cash" | "mpesa";
  phone?: string;
  /** Balcão regista o pagamento; o site por comprovativo não. */
  paymentRow: boolean;
  item?: { name: string; variant?: string; qty: number; unitPriceCents: number };
}) {
  const { data: order, error } = await admin
    .from("orders")
    .insert({
      store_id: maputoStoreId,
      order_number: `REL-${suffix}-${orderIds.length + 1}`,
      status: input.status,
      flow: "manual",
      channel: input.channel,
      fulfillment_type: "pickup",
      customer_name: "Teste Relatório Mensal",
      customer_phone: input.phone ?? null,
      subtotal_cents: input.totalCents,
      delivery_fee_cents: 0,
      discount_cents: 0,
      total_cents: input.totalCents,
      payment_method: input.method,
      created_at: input.createdAt,
    })
    .select("id")
    .single();
  if (error || !order) throw new Error(`Criar pedido — ${error?.message}`);
  orderIds.push(order.id);

  if (input.paymentRow) {
    const { error: paymentError } = await admin.from("payments").insert({
      order_id: order.id,
      store_id: maputoStoreId,
      provider: "counter",
      method: input.method,
      amount_cents: input.totalCents,
      status: "confirmed",
      idempotency_key: `rel:${suffix}:${orderIds.length}`,
      created_at: input.createdAt,
    });
    if (paymentError) throw new Error(`Criar pagamento — ${paymentError.message}`);
  }
  if (input.item) {
    const { error: itemError } = await admin.from("order_items").insert({
      order_id: order.id,
      store_id: maputoStoreId,
      name_snapshot: input.item.name,
      variant_name_snapshot: input.item.variant ?? null,
      qty: input.item.qty,
      unit_price_cents: input.item.unitPriceCents,
      station: "kitchen",
    });
    if (itemError) throw new Error(`Criar artigo — ${itemError.message}`);
  }
}

beforeAll(async () => {
  admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

  const { data: stores, error } = await admin.from("stores").select("id,slug").in("slug", ["maputo", "matola"]);
  if (error || stores?.length !== 2) throw new Error(`Setup relatório: lojas — ${error?.message}`);
  maputoStoreId = stores.find((store) => store.slug === "maputo")!.id;
  const matolaStoreId = stores.find((store) => store.slug === "matola")!.id;

  owner = await createStaff("owner", []);
  maputoManager = await createStaff("manager", [maputoStoreId]);
  matolaManager = await createStaff("manager", [matolaStoreId]);

  // Maio: o cliente antigo compra pela primeira vez.
  await createOrder({ createdAt: "2020-05-20T12:00:00Z", totalCents: 20_000, status: "delivered", channel: "counter", method: "cash", phone: phoneOld, paymentRow: true });
  // Junho, balcão: cliente novo, com variante.
  await createOrder({
    createdAt: "2020-06-05T12:00:00Z", totalCents: 80_000, status: "delivered", channel: "counter", method: "cash", phone: phoneNew, paymentRow: true,
    item: { name: "Teste Relatório Burger", variant: "Grande", qty: 2, unitPriceCents: 40_000 },
  });
  // 22h30 UTC de 30 Jun = 00h30 de 1 Jul em Maputo: já não é de Junho.
  await createOrder({ createdAt: "2020-06-30T22:30:00Z", totalCents: 99_000, status: "delivered", channel: "counter", method: "cash", paymentRow: true });
  // Junho, site por comprovativo M-Pesa: sem linha em payments. Mesmo cliente novo (volta).
  await createOrder({
    createdAt: "2020-06-06T18:00:00Z", totalCents: 60_000, status: "delivered", channel: "pickup", method: "mpesa", phone: phoneNew, paymentRow: false,
    item: { name: "Teste Relatório Burger", variant: "Pequeno", qty: 1, unitPriceCents: 60_000 },
  });
  // Junho, cliente antigo volta pelo site.
  await createOrder({ createdAt: "2020-06-07T18:00:00Z", totalCents: 25_000, status: "delivered", channel: "pickup", method: "mpesa", phone: phoneOld, paymentRow: false });
  // Junho, site cancelado: não é venda nem pagamento.
  await createOrder({ createdAt: "2020-06-08T18:00:00Z", totalCents: 30_000, status: "cancelled", channel: "pickup", method: "mpesa", paymentRow: false });

  // O pedido do site de 6 de Junho veio do Instagram (1143). Grava-se pelo
  // caminho do site (record_order_attribution), que só aceita pedidos com
  // menos de 30 minutos: põe-se a hora em "agora", grava-se, e devolve-se Junho.
  const siteOrderId = orderIds[3]!;
  const { error: nowError } = await admin.from("orders").update({ created_at: new Date().toISOString() }).eq("id", siteOrderId);
  if (nowError) throw new Error(`Setup relatório: hora — ${nowError.message}`);
  const { error: attrError } = await admin.rpc("record_order_attribution", {
    p_order_id: siteOrderId,
    p_payload: { channel: "organic_social", source: "instagram", medium: "social" },
  });
  if (attrError) throw new Error(`Setup relatório: origem — ${attrError.message}`);
  const { error: backError } = await admin.from("orders").update({ created_at: "2020-06-06T18:00:00Z" }).eq("id", siteOrderId);
  if (backError) throw new Error(`Setup relatório: hora de volta — ${backError.message}`);
});

afterAll(async () => {
  if (!admin) return;
  if (orderIds.length > 0) {
    await admin.from("event_log").delete().in("order_id", orderIds);
    await admin.from("order_items").delete().in("order_id", orderIds);
    await admin.from("payments").delete().in("order_id", orderIds);
    await admin.from("orders").delete().in("id", orderIds);
  }
  if (userIds.length > 0) await admin.from("event_log").delete().in("actor_user_id", userIds);
  for (const userId of userIds) await admin.auth.admin.deleteUser(userId);
});

const ours = (rows: Array<{ order_number: string }>) => rows.filter((row) => row.order_number.startsWith(`REL-${suffix}-`));

describe("export_sales_for_accounting — o site por comprovativo também é dinheiro", () => {
  it("entra como pagamento confirmado do total, no meio do pedido; o cancelado fica de fora", async () => {
    const { data, error } = await owner.rpc("export_sales_for_accounting", {
      p_store_id: maputoStoreId,
      p_from: "2020-05-31T22:00:00Z",
      p_to: "2020-06-30T22:00:00Z",
    });
    expect(error).toBeNull();
    const rows = ours(data as Array<{ order_number: string; channel: string; payment_method: string; payment_amount_cents: number; payment_status: string }>);
    const site = rows.filter((row) => row.channel === "pickup");
    expect(site).toHaveLength(2);
    expect(site.every((row) => row.payment_status === "confirmed" && row.payment_method === "mpesa")).toBe(true);
    expect(site.map((row) => row.payment_amount_cents).sort()).toEqual([25_000, 60_000]);
    expect(rows.filter((row) => row.channel === "counter")).toHaveLength(1);
  });
});

describe("get_monthly_sales_report — o mês da loja", () => {
  async function june(client: SupabaseClient = owner) {
    const { data, error } = await client.rpc("get_monthly_sales_report", { p_month: "2020-06-17", p_store_id: maputoStoreId });
    expect(error).toBeNull();
    return data as Report;
  }

  it("qualquer dia escolhe o mês; conta só entregues, no fuso de Maputo, balcão e site juntos", async () => {
    const report = await june();
    expect(report.month).toBe("2020-06-01");
    expect(report.store_name).toBeTruthy();
    expect(report.kpi.pedidos).toBe(3);
    expect(report.kpi.total).toBe(165_000);
    expect(report.kpi.online_pedidos).toBe(2);
    expect(report.kpi.online_total).toBe(85_000);
    expect(report.kpi.balcao_pedidos).toBe(1);
    expect(report.anterior).toEqual({ pedidos: 1, total: 20_000, dias: 1 });
    expect(report.dia.map((row) => row.d)).toEqual(["2020-06-05", "2020-06-06", "2020-06-07"]);
  });

  it("os meios somam o que entrou: balcão pelos pagamentos, site pelo pedido", async () => {
    const report = await june();
    const byMethod = Object.fromEntries(report.pagamento.map((row) => [row.m, row.t]));
    expect(byMethod).toEqual({ cash: 80_000, mpesa: 85_000 });
  });

  it("produtos e variantes vêm das linhas vendidas", async () => {
    const report = await june();
    expect(report.produto).toEqual([expect.objectContaining({ p: "Teste Relatório Burger", q: 3, t: 140_000 })]);
    expect(report.variante.map((row) => `${row.v}:${row.q}`).sort()).toEqual(["Grande:2", "Pequeno:1"]);
  });

  it("cancelados à parte; clientes pelo telefone, novos pela primeira compra de sempre", async () => {
    const report = await june();
    expect(report.cancel).toEqual([expect.objectContaining({ channel: "pickup", n: 1, t: 30_000 })]);
    expect(report.clientes.unicos).toBe(2);
    expect(report.clientes.novos).toBe(1);
    expect(report.clientes.recorrentes).toBe(1);
    expect(report.clientes.novos_voltaram).toBe(1);
  });

  it("o gerente lê a sua loja; não lê outra nem todas", async () => {
    expect((await june(maputoManager)).kpi.pedidos).toBe(3);
    const other = await matolaManager.rpc("get_monthly_sales_report", { p_month: "2020-06-01", p_store_id: maputoStoreId });
    expect(other.error).not.toBeNull();
    const all = await maputoManager.rpc("get_monthly_sales_report", { p_month: "2020-06-01", p_store_id: null });
    expect(all.error).not.toBeNull();
  });

  it("o dono lê todas as lojas; o anónimo nada", async () => {
    const { data, error } = await owner.rpc("get_monthly_sales_report", { p_month: "2020-06-01", p_store_id: null });
    expect(error).toBeNull();
    expect((data as Report).store_name).toBeNull();
    expect((data as Report).kpi.pedidos).toBeGreaterThanOrEqual(3);
    const fromAnon = await anon.rpc("get_monthly_sales_report", { p_month: "2020-06-01", p_store_id: maputoStoreId });
    expect(fromAnon.error).not.toBeNull();
  });
});

describe("get_monthly_acquisition_report — de onde vêm os clientes do site (1143)", () => {
  type Acq = {
    month: string;
    funil: { visitas: number };
    pedidos: Array<{ channel: string | null; source: string | null; n: number; t: number }>;
    novos: Array<{ channel: string | null; source: string | null; n: number }>;
    google: Array<{ store_id: string; place_id: string | null }>;
  };

  it("pedidos do site entregues por origem, um por pedido; sem origem à parte", async () => {
    const { data, error } = await owner.rpc("get_monthly_acquisition_report", { p_month: "2020-06-10", p_store_id: maputoStoreId });
    expect(error).toBeNull();
    const acq = data as Acq;
    expect(acq.month).toBe("2020-06-01");
    const instagram = acq.pedidos.find((row) => row.source === "instagram");
    expect(instagram).toMatchObject({ n: 1, t: 60_000 });
    const unknown = acq.pedidos.find((row) => row.source === null);
    expect(unknown).toMatchObject({ n: 1, t: 25_000 });
    // O cliente novo de Junho estreou-se no balcão: não conta como novo do site.
    expect(acq.novos.find((row) => row.source === "instagram")).toBeUndefined();
    expect(acq.google.map((row) => row.store_id)).toEqual([maputoStoreId]);
  });

  it("mesma porta do relatório: gerente só a sua loja, anónimo nada", async () => {
    expect((await maputoManager.rpc("get_monthly_acquisition_report", { p_month: "2020-06-01", p_store_id: maputoStoreId })).error).toBeNull();
    expect((await matolaManager.rpc("get_monthly_acquisition_report", { p_month: "2020-06-01", p_store_id: maputoStoreId })).error).not.toBeNull();
    expect((await maputoManager.rpc("get_monthly_acquisition_report", { p_month: "2020-06-01", p_store_id: null })).error).not.toBeNull();
    expect((await anon.rpc("get_monthly_acquisition_report", { p_month: "2020-06-01", p_store_id: maputoStoreId })).error).not.toBeNull();
  });
});
