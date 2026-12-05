/**
 * Gate de integração da contagem do turno (1147).
 *
 * O caixa conta o estoque na abertura e no fecho:
 *   · vê o que se conta, sem o número do sistema (contagem às cegas);
 *   · antes de guardar, sabe QUAIS itens não batem, não por quanto;
 *   · guardar põe o saldo no contado, com movimento, e repetir o mesmo
 *     pedido não conta duas vezes;
 *   · só conta o que já é contado, e só na sua loja; a cozinha não conta;
 *   · o relatório do turno (e-mail do fecho) parte da abertura, junta o que
 *     entrou, saiu e se perdeu, e dá o esperado, o contado e a diferença.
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

let admin: SupabaseClient;
let cashier: SupabaseClient;
let kitchen: SupabaseClient;
let maputoManager: SupabaseClient;

let matolaStoreId: string;
let maputoStoreId: string;
let sessionId: string;
let carneId: string;
let paoId: string;
let cocaId: string;

const createdUserIds: string[] = [];
const createdIngredientIds: string[] = [];
const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const PASSWORD = "Contagem-Turno-Teste-2026!";
const openRequest = crypto.randomUUID();
const closeRequest = crypto.randomUUID();

async function createStaff(
  role: "manager" | "cashier" | "kitchen",
  storeId: string,
  label: string,
): Promise<SupabaseClient> {
  const email = `turno-${label}-${suffix}@delivery.test`;
  const { data: user, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  if (error || !user.user) throw new Error(`Setup turno: utilizador ${label} — ${error?.message}`);
  createdUserIds.push(user.user.id);

  const { error: profileError } = await admin.from("staff_profiles").insert({
    user_id: user.user.id,
    full_name: `Caixa Turno ${label}`,
    role,
    active: true,
  });
  if (profileError) throw new Error(`Setup turno: perfil ${label} — ${profileError.message}`);
  const { error: storeError } = await admin
    .from("staff_stores")
    .insert({ user_id: user.user.id, store_id: storeId });
  if (storeError) throw new Error(`Setup turno: loja ${label} — ${storeError.message}`);

  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error: loginError } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (loginError) throw new Error(`Setup turno: login ${label} — ${loginError.message}`);
  return client;
}

async function createItem(name: string, qty: number, track: boolean): Promise<string> {
  const { data, error } = await admin
    .from("ingredients")
    .insert({ name: `${name} ${suffix}`, unit: "un", cost_cents: 5000, group_name: "Turno teste" })
    .select("id")
    .single();
  if (error || !data) throw new Error(`Setup turno: item ${name} — ${error?.message}`);
  createdIngredientIds.push(data.id);
  const { error: stockError } = await admin
    .from("store_ingredients")
    .update({ qty, track })
    .eq("store_id", matolaStoreId)
    .eq("ingredient_id", data.id);
  if (stockError) throw new Error(`Setup turno: saldo ${name} — ${stockError.message}`);
  return data.id;
}

async function qtyOf(id: string): Promise<number> {
  const { data } = await admin
    .from("store_ingredients")
    .select("qty")
    .eq("store_id", matolaStoreId)
    .eq("ingredient_id", id)
    .single();
  return data!.qty;
}

/** O que uma venda, uma entrega ou uma perda fariam ao saldo, com o rasto. */
async function move(id: string, delta: number, reason: "sale" | "receive" | "waste") {
  const after = (await qtyOf(id)) + delta;
  await admin.from("store_ingredients").update({ qty: after }).eq("store_id", matolaStoreId).eq("ingredient_id", id);
  const { error } = await admin.from("ingredient_movements").insert({
    store_id: matolaStoreId,
    ingredient_id: id,
    delta,
    qty_after: after,
    reason,
  });
  if (error) throw new Error(`Movimento ${reason} — ${error.message}`);
}

beforeAll(async () => {
  admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: stores } = await admin.from("stores").select("id,slug").in("slug", ["maputo", "matola"]);
  matolaStoreId = stores!.find((s) => s.slug === "matola")!.id;
  maputoStoreId = stores!.find((s) => s.slug === "maputo")!.id;

  // Um turno aberto só desta prova, na Matola.
  await admin.from("cash_sessions").delete().eq("store_id", matolaStoreId).is("closed_at", null);
  const { data: session, error } = await admin
    .from("cash_sessions")
    .insert({
      store_id: matolaStoreId,
      shift_label: `Turno contagem ${suffix}`,
      opening_float_cents: 0,
      opened_at: new Date(Date.now() - 60_000).toISOString(),
    })
    .select("id")
    .single();
  if (error || !session) throw new Error(`Setup turno: sessão — ${error?.message}`);
  sessionId = session.id;

  cashier = await createStaff("cashier", matolaStoreId, "caixa");
  kitchen = await createStaff("kitchen", matolaStoreId, "cozinha");
  maputoManager = await createStaff("manager", maputoStoreId, "gerente-maputo");

  carneId = await createItem("Turno Carne", 10, true);
  paoId = await createItem("Turno Pão", 20, true);
  cocaId = await createItem("Turno Coca", 0, false);
});

afterAll(async () => {
  await admin.from("stock_counts").delete().eq("store_id", matolaStoreId).in("request_id", [openRequest, closeRequest]);
  for (const id of createdIngredientIds) {
    await admin.from("ingredient_movements").delete().eq("ingredient_id", id);
    await admin.from("ingredients").delete().eq("id", id);
  }
  if (sessionId) await admin.from("cash_sessions").delete().eq("id", sessionId);
  for (const userId of createdUserIds) {
    await admin.from("staff_stores").delete().eq("user_id", userId);
    await admin.from("staff_profiles").delete().eq("user_id", userId);
    await admin.auth.admin.deleteUser(userId);
  }
});

describe("contagem do turno (1147)", () => {
  it("o caixa vê o que se conta, sem o número do sistema", async () => {
    const { data, error } = await cashier.rpc("list_shift_count_items", { p_store_id: matolaStoreId });
    expect(error).toBeNull();
    expect(data.session_id).toBe(sessionId);
    expect(data.open_counted_at).toBeNull();
    const ids = (data.items as { ingredient_id: string }[]).map((item) => item.ingredient_id);
    expect(ids).toContain(carneId);
    expect(ids).toContain(paoId);
    expect(ids).not.toContain(cocaId);
    const carne = data.items.find((item: { ingredient_id: string }) => item.ingredient_id === carneId);
    expect(carne).not.toHaveProperty("qty");
  });

  it("a cozinha não conta e ninguém conta noutra loja", async () => {
    const naCozinha = await kitchen.rpc("list_shift_count_items", { p_store_id: matolaStoreId });
    expect(naCozinha.error?.message).toContain("stock_count_denied");

    const noutraLoja = await maputoManager.rpc("record_shift_count", {
      p_store_id: matolaStoreId,
      p_kind: "spot",
      p_counts: [{ ingredient_id: carneId, qty: 1 }],
      p_request_id: crypto.randomUUID(),
    });
    expect(noutraLoja.error?.message).toContain("store_access_denied");
    expect(await qtyOf(carneId)).toBe(10);
  });

  it("conferir diz quais não batem, sem mexer no saldo", async () => {
    const { data, error } = await cashier.rpc("check_shift_count", {
      p_store_id: matolaStoreId,
      p_counts: [
        { ingredient_id: carneId, qty: 10 },
        { ingredient_id: paoId, qty: 18 },
      ],
    });
    expect(error).toBeNull();
    expect(data.mismatched).toEqual([paoId]);
    expect(await qtyOf(paoId)).toBe(20);
  });

  it("só conta o que já é contado, com números inteiros", async () => {
    const naoContado = await cashier.rpc("record_shift_count", {
      p_store_id: matolaStoreId,
      p_kind: "open",
      p_counts: [{ ingredient_id: cocaId, qty: 5 }],
      p_request_id: crypto.randomUUID(),
    });
    expect(naoContado.error?.message).toContain("ingredient_not_counted");

    const negativo = await cashier.rpc("check_shift_count", {
      p_store_id: matolaStoreId,
      p_counts: [{ ingredient_id: carneId, qty: -1 }],
    });
    expect(negativo.error?.message).toContain("invalid_counts");
  });

  it("guardar a abertura põe o saldo no contado; repetir não conta duas vezes", async () => {
    const args = {
      p_store_id: matolaStoreId,
      p_kind: "open",
      p_counts: [
        { ingredient_id: carneId, qty: 10 },
        { ingredient_id: paoId, qty: 18 },
      ],
      p_request_id: openRequest,
    };
    const { data, error } = await cashier.rpc("record_shift_count", args);
    expect(error).toBeNull();
    expect(data).toMatchObject({ kind: "open", counted: 2, changed: 1, mismatched: [paoId], replayed: false });
    expect(await qtyOf(paoId)).toBe(18);

    const again = await cashier.rpc("record_shift_count", args);
    expect(again.error).toBeNull();
    expect(again.data).toMatchObject({ count_id: data.count_id, replayed: true, mismatched: [paoId] });

    const { data: moves } = await admin
      .from("ingredient_movements")
      .select("delta,reason,note")
      .eq("ingredient_id", paoId)
      .eq("store_id", matolaStoreId);
    expect(moves).toEqual([{ delta: -2, reason: "count", note: "Contagem de abertura do turno" }]);

    const { data: listed } = await cashier.rpc("list_shift_count_items", { p_store_id: matolaStoreId });
    expect(listed.open_counted_at).not.toBeNull();
  });

  it("o relatório do turno bate a abertura, o que se mexeu e o fecho", async () => {
    // Durante o turno: 3 carnes vendidas, 5 pães entregues, 1 pão perdido.
    await move(carneId, -3, "sale");
    await move(paoId, 5, "receive");
    await move(paoId, -1, "waste");

    // No fecho falta uma carne; o pão bate.
    const { data: fecho, error } = await cashier.rpc("record_shift_count", {
      p_store_id: matolaStoreId,
      p_kind: "close",
      p_counts: [
        { ingredient_id: carneId, qty: 6 },
        { ingredient_id: paoId, qty: 22 },
      ],
      p_request_id: closeRequest,
      p_cash_session_id: sessionId,
    });
    expect(error).toBeNull();
    expect(fecho).toMatchObject({ counted: 2, changed: 1, mismatched: [carneId] });

    await admin.from("cash_sessions").update({ closed_at: new Date().toISOString() }).eq("id", sessionId);

    const { data: report, error: reportError } = await cashier.rpc("shift_stock_report", {
      p_cash_session_id: sessionId,
    });
    expect(reportError).toBeNull();
    expect(report.open_counted_by).toBe("Caixa Turno caixa");
    expect(report.close_counted_at).not.toBeNull();
    // A diferença vem primeiro.
    expect(report.items[0]).toMatchObject({
      ingredient_id: carneId,
      opening: 10,
      sold: 3,
      received: 0,
      wasted: 0,
      expected: 7,
      counted: 6,
      difference: -1,
      cost_cents: 5000,
    });
    expect(report.items[1]).toMatchObject({
      ingredient_id: paoId,
      opening: 18,
      received: 5,
      wasted: 1,
      sold: 0,
      expected: 22,
      counted: 22,
      difference: 0,
    });
    // Só os itens desta prova: o turno abre há um minuto na Matola, e a suite que
    // correu antes pode ter vendido lá nesse minuto (queijo, carne da loja).
    const vendidoNaProva = (report.sold as Array<{ ingredient_id: string }>).filter((line) =>
      [carneId, paoId].includes(line.ingredient_id),
    );
    expect(vendidoNaProva).toEqual([expect.objectContaining({ ingredient_id: carneId, qty: 3 })]);

    const naCozinha = await kitchen.rpc("shift_stock_report", { p_cash_session_id: sessionId });
    expect(naCozinha.error?.message).toContain("stock_count_denied");
  });
});
