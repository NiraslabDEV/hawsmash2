/**
 * Gate de integração da entrada de mercadoria em lote (1148).
 *
 *   · soma a cada item o que chegou, com movimento 'receive' e a nota;
 *   · tudo ou nada: um item inválido não deixa entrar os outros;
 *   · repetir o mesmo pedido não soma duas vezes;
 *   · só itens já contados; só dono e gerente da loja.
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
let manager: SupabaseClient;
let cashier: SupabaseClient;
let maputoManager: SupabaseClient;

let matolaStoreId: string;
let maputoStoreId: string;
let carneId: string;
let paoId: string;
let cocaId: string;

const createdUserIds: string[] = [];
const createdIngredientIds: string[] = [];
const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const PASSWORD = "Entrada-Mercadoria-Teste-2026!";
const request = crypto.randomUUID();

async function createStaff(role: "manager" | "cashier", storeId: string, label: string): Promise<SupabaseClient> {
  const email = `entrada-${label}-${suffix}@delivery.test`;
  const { data: user, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error || !user.user) throw new Error(`Setup entrada: utilizador ${label} — ${error?.message}`);
  createdUserIds.push(user.user.id);
  await admin.from("staff_profiles").insert({ user_id: user.user.id, full_name: `Entrada ${label}`, role, active: true });
  await admin.from("staff_stores").insert({ user_id: user.user.id, store_id: storeId });
  const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { error: loginError } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (loginError) throw new Error(`Setup entrada: login ${label} — ${loginError.message}`);
  return client;
}

async function createItem(name: string, qty: number, track: boolean): Promise<string> {
  const { data, error } = await admin
    .from("ingredients")
    .insert({ name: `${name} ${suffix}`, unit: "un", cost_cents: 1000, group_name: "Entrada teste" })
    .select("id")
    .single();
  if (error || !data) throw new Error(`Setup entrada: item ${name} — ${error?.message}`);
  createdIngredientIds.push(data.id);
  await admin.from("store_ingredients").update({ qty, track }).eq("store_id", matolaStoreId).eq("ingredient_id", data.id);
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

beforeAll(async () => {
  admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: stores } = await admin.from("stores").select("id,slug").in("slug", ["maputo", "matola"]);
  matolaStoreId = stores!.find((s) => s.slug === "matola")!.id;
  maputoStoreId = stores!.find((s) => s.slug === "maputo")!.id;

  manager = await createStaff("manager", matolaStoreId, "gerente");
  cashier = await createStaff("cashier", matolaStoreId, "caixa");
  maputoManager = await createStaff("manager", maputoStoreId, "gerente-maputo");

  carneId = await createItem("Entrada Carne", -2, true);
  paoId = await createItem("Entrada Pão", 10, true);
  cocaId = await createItem("Entrada Coca", 0, false);
});

afterAll(async () => {
  await admin.from("stock_receipts").delete().eq("store_id", matolaStoreId).eq("request_id", request);
  for (const id of createdIngredientIds) {
    await admin.from("ingredient_movements").delete().eq("ingredient_id", id);
    await admin.from("ingredients").delete().eq("id", id);
  }
  for (const userId of createdUserIds) {
    await admin.from("staff_stores").delete().eq("user_id", userId);
    await admin.from("staff_profiles").delete().eq("user_id", userId);
    await admin.auth.admin.deleteUser(userId);
  }
});

describe("entrada de mercadoria em lote (1148)", () => {
  it("tudo ou nada: um item por contar não deixa entrar os outros", async () => {
    const { error } = await manager.rpc("receive_store_ingredients", {
      p_store_id: matolaStoreId,
      p_entries: [
        { ingredient_id: carneId, qty: 50 },
        { ingredient_id: cocaId, qty: 24 },
      ],
      p_request_id: crypto.randomUUID(),
    });
    expect(error?.message).toContain("ingredient_not_tracked");
    expect(await qtyOf(carneId)).toBe(-2);
  });

  it("recusa zero e quem não é da loja", async () => {
    const zero = await manager.rpc("receive_store_ingredients", {
      p_store_id: matolaStoreId,
      p_entries: [{ ingredient_id: carneId, qty: 0 }],
      p_request_id: crypto.randomUUID(),
    });
    expect(zero.error?.message).toContain("invalid_entries");

    // Desde a 1149 o caixa dá entrada no POS — mas só na sua loja.
    const caixaNoutraLoja = await cashier.rpc("receive_store_ingredients", {
      p_store_id: maputoStoreId,
      p_entries: [{ ingredient_id: carneId, qty: 5 }],
      p_request_id: crypto.randomUUID(),
    });
    expect(caixaNoutraLoja.error?.message).toContain("store_access_denied");

    const outraLoja = await maputoManager.rpc("receive_store_ingredients", {
      p_store_id: matolaStoreId,
      p_entries: [{ ingredient_id: carneId, qty: 5 }],
      p_request_id: crypto.randomUUID(),
    });
    expect(outraLoja.error?.message).toContain("store_access_denied");
    expect(await qtyOf(carneId)).toBe(-2);
  });

  it("soma o que chegou, com o rasto; repetir não soma outra vez", async () => {
    const args = {
      p_store_id: matolaStoreId,
      p_entries: [
        { ingredient_id: carneId, qty: 50 },
        { ingredient_id: paoId, qty: 24 },
      ],
      p_note: "Fornecedor da carne",
      p_request_id: request,
    };
    const { data, error } = await manager.rpc("receive_store_ingredients", args);
    expect(error).toBeNull();
    expect(data).toMatchObject({ received: 2, replayed: false });
    expect(await qtyOf(carneId)).toBe(48);
    expect(await qtyOf(paoId)).toBe(34);

    const again = await manager.rpc("receive_store_ingredients", args);
    expect(again.error).toBeNull();
    expect(again.data).toMatchObject({ receipt_id: data.receipt_id, replayed: true });
    expect(await qtyOf(carneId)).toBe(48);

    const { data: moves } = await admin
      .from("ingredient_movements")
      .select("delta,qty_after,reason,note")
      .eq("ingredient_id", carneId)
      .eq("store_id", matolaStoreId);
    expect(moves).toEqual([{ delta: 50, qty_after: 48, reason: "receive", note: "Entrada · Fornecedor da carne" }]);

    const { data: receipt } = await manager.from("stock_receipts").select("note,items").eq("id", data.receipt_id).single();
    expect(receipt?.note).toBe("Fornecedor da carne");
    expect(receipt?.items).toHaveLength(2);

    // 1150: o servidor (service_role) lê o recibo — suporte e limpeza dos testes.
    const asAdmin = await admin.from("stock_receipts").select("id").eq("id", data.receipt_id).single();
    expect(asAdmin.error).toBeNull();
    expect(asAdmin.data?.id).toBe(data.receipt_id);

    // 1150: a ficha do item no painel lê estes movimentos — até aqui dava erro.
    const listed = await manager.rpc("list_ingredient_movements", {
      p_store_id: matolaStoreId,
      p_ingredient_id: carneId,
      p_limit: 15,
    });
    expect(listed.error).toBeNull();
    expect(listed.data).toEqual([
      expect.objectContaining({ delta: 50, qty_after: 48, reason: "receive", note: "Entrada · Fornecedor da carne" }),
    ]);
  });
});
