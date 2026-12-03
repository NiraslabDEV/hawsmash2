/**
 * Gate de integração do estoque único (1144).
 *
 * Um só estoque — os itens de estoque — e a ficha técnica a mandar no que sai:
 *   · a contagem nunca recusa uma venda (regra 1): o saldo fica negativo e
 *     fica registado;
 *   · o extra com ficha gasta o seu item ("+ Macon");
 *   · a bebida conta-se como item próprio, um por venda;
 *   · contar liga o controlo e é idempotente;
 *   · o estoque por produto já não se liga;
 *   · o cardápio público esconde o que não se faz; o balcão vê e é avisado.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL ?? "http://localhost:54731";
const ANON_KEY =
  process.env.SUPABASE_ANON_KEY ??
  "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";
const SERVICE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  "sb_secret_N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz";

let admin: SupabaseClient;
let anon: SupabaseClient;
let owner: SupabaseClient;
let manager: SupabaseClient;
let cashier: SupabaseClient;
let matolaManager: SupabaseClient;

let maputoStoreId: string;
let matolaStoreId: string;
let posDeviceId: string;

let classicId: string;
let signatureId: string;
let cokeId: string;
let classicHawVariantId: string;
let classicWagyuVariantId: string;

let rawId: string;
let wagyuId: string;
let cheeseId: string;
let brisketId: string;
let maconId: string;
let maconAddonId: string;

const createdUserIds: string[] = [];
const createdDeviceIds: string[] = [];
const createdOrderIds: string[] = [];
const createdIngredientIds: string[] = [];
const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const PASSWORD = "Estoque-Unico-Teste-2026!";

async function createStaff(
  role: "owner" | "manager" | "cashier",
  storeId: string,
  label: string,
): Promise<SupabaseClient> {
  const email = `estoque-${label}-${suffix}@delivery.test`;
  const { data: user, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  if (error || !user.user) throw new Error(`Setup estoque: utilizador ${label} — ${error?.message}`);
  createdUserIds.push(user.user.id);

  const { error: profileError } = await admin.from("staff_profiles").insert({
    user_id: user.user.id,
    full_name: `Equipa Estoque ${label}`,
    role,
    active: true,
  });
  if (profileError) throw new Error(`Setup estoque: perfil ${label} — ${profileError.message}`);

  const { error: storeError } = await admin
    .from("staff_stores")
    .insert({ user_id: user.user.id, store_id: storeId });
  if (storeError) throw new Error(`Setup estoque: loja ${label} — ${storeError.message}`);

  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error: loginError } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (loginError) throw new Error(`Setup estoque: login ${label} — ${loginError.message}`);
  return client;
}

async function ingredientId(name: string): Promise<string> {
  const { data, error } = await admin.from("ingredients").select("id").eq("name", name).single();
  if (error || !data) throw new Error(`Setup estoque: item ${name} — ${error?.message}`);
  return data.id;
}

async function setIngredient(
  storeId: string,
  id: string,
  values: { qty: number; track?: boolean; low_qty?: number },
): Promise<void> {
  const { error } = await admin
    .from("store_ingredients")
    .update({ qty: values.qty, track: values.track ?? true, low_qty: values.low_qty ?? 0 })
    .eq("store_id", storeId)
    .eq("ingredient_id", id);
  if (error) throw new Error(`Setup estoque: store_ingredients — ${error.message}`);
}

async function readIngredient(storeId: string, id: string): Promise<{ qty: number; track: boolean }> {
  const { data, error } = await admin
    .from("store_ingredients")
    .select("qty,track")
    .eq("store_id", storeId)
    .eq("ingredient_id", id)
    .single();
  if (error || !data) throw new Error(`Leitura de item — ${error?.message}`);
  return data;
}

type SaleLine = { menuItemId: string; qty: number; variantId?: string; addonIds?: string[] };

async function sell(lines: SaleLine[], totalCents: number) {
  const result = await cashier.rpc("create_counter_sale", {
    p_payload: {
      clientSaleId: crypto.randomUUID(),
      deviceId: posDeviceId,
      items: lines,
      payments: [{ method: "cash", amountCents: totalCents }],
      cashReceivedCents: totalCents,
    },
  });
  if (result.data?.order_id) createdOrderIds.push(result.data.order_id);
  return result;
}

async function priceOf(menuItemId: string, variantId?: string): Promise<number> {
  if (variantId) {
    const { data } = await admin.from("menu_item_variants").select("price_cents").eq("id", variantId).single();
    return data!.price_cents;
  }
  const { data } = await admin.from("menu_items").select("price_cents").eq("id", menuItemId).single();
  return data!.price_cents;
}

type MenuItem = {
  id: string;
  name: string;
  variants?: Array<{ id: string; name: string; ingredient_short?: string[] }>;
  ingredient_short?: string[];
};

async function menuItems(client: SupabaseClient, includeUnavailable: boolean): Promise<MenuItem[]> {
  const { data, error } = await client.rpc("get_menu", {
    p_store_slug: "maputo",
    p_include_unavailable: includeUnavailable,
  });
  if (error) throw new Error(`get_menu — ${error.message}`);
  return (data.categories as Array<{ items: MenuItem[] }>).flatMap((category) => category.items);
}

beforeAll(async () => {
  admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  anon = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: stores } = await admin.from("stores").select("id,slug").in("slug", ["maputo", "matola"]);
  maputoStoreId = stores!.find((store) => store.slug === "maputo")!.id;
  matolaStoreId = stores!.find((store) => store.slug === "matola")!.id;

  const { data: items } = await admin
    .from("menu_items")
    .select("id,name,category_id")
    .in("name", ["Classic Smash", "Hawsmash Signature", "Coca-Cola"]);
  classicId = items!.find((item) => item.name === "Classic Smash")!.id;
  signatureId = items!.find((item) => item.name === "Hawsmash Signature")!.id;
  const drinksCategoryId = items!.find((item) => item.name === "Coca-Cola")!.category_id;

  // Uma bebida só deste teste: as do seed já têm ficha desde a 1145.
  const { data: drink, error: drinkError } = await admin
    .from("menu_items")
    .insert({ category_id: drinksCategoryId, name: `Bebida teste ${suffix}`, price_cents: 5000, available: true })
    .select("id")
    .single();
  if (drinkError || !drink) throw new Error(`Setup estoque: bebida — ${drinkError?.message}`);
  cokeId = drink.id;
  const { error: drinkVariantsError } = await admin.from("menu_item_variants").insert([
    { menu_item_id: cokeId, name: "Normal", price_cents: 5000, sort: 1, active: true },
    { menu_item_id: cokeId, name: "Zero", price_cents: 5000, sort: 2, active: true },
  ]);
  if (drinkVariantsError) throw new Error(`Setup estoque: variantes — ${drinkVariantsError.message}`);

  const { data: variants } = await admin
    .from("menu_item_variants")
    .select("id,name")
    .eq("menu_item_id", classicId);
  classicHawVariantId = variants!.find((variant) => variant.name === "HAW")!.id;
  classicWagyuVariantId = variants!.find((variant) => variant.name === "WAGYU")!.id;

  rawId = await ingredientId("Carne RAW");
  wagyuId = await ingredientId("Carne WAGYU");
  cheeseId = await ingredientId("Queijo cheddar (fatia)");
  brisketId = await ingredientId("Brisket (porção)");

  const { data: macon, error: maconError } = await admin
    .from("ingredients")
    .insert({ name: `Macon teste ${suffix}`, unit: "un", cost_cents: 2500 })
    .select("id")
    .single();
  if (maconError || !macon) throw new Error(`Setup estoque: macon — ${maconError?.message}`);
  maconId = macon.id;
  createdIngredientIds.push(maconId);

  const { data: addon, error: addonError } = await admin
    .from("menu_addons")
    .insert({ menu_item_id: classicId, name: `Macon ${suffix}`, price_cents: 5000, active: true })
    .select("id")
    .single();
  if (addonError || !addon) throw new Error(`Setup estoque: extra — ${addonError?.message}`);
  maconAddonId = addon.id;

  owner = await createStaff("owner", maputoStoreId, "dono");
  manager = await createStaff("manager", maputoStoreId, "gerente");
  cashier = await createStaff("cashier", maputoStoreId, "caixa");
  matolaManager = await createStaff("manager", matolaStoreId, "matola");

  const { data: device, error: deviceError } = await admin
    .from("devices")
    .insert({
      store_id: maputoStoreId,
      kind: "pos",
      label: "POS estoque unico",
      device_key_hash: `teste-estoque-${suffix}`,
    })
    .select("id")
    .single();
  if (deviceError || !device) throw new Error(`Setup estoque: dispositivo — ${deviceError?.message}`);
  posDeviceId = device.id;
  createdDeviceIds.push(device.id);
});

beforeEach(async () => {
  for (const storeId of [maputoStoreId, matolaStoreId]) {
    await setIngredient(storeId, rawId, { qty: 20 });
    await setIngredient(storeId, wagyuId, { qty: 20 });
    await setIngredient(storeId, cheeseId, { qty: 20 });
    await setIngredient(storeId, brisketId, { qty: 20 });
    await setIngredient(storeId, maconId, { qty: 20 });
  }
  await admin
    .from("store_items")
    .update({ track_stock: false, available: true })
    .in("store_id", [maputoStoreId, matolaStoreId]);
  await admin.from("menu_addons").update({ ingredient_id: null, ingredient_qty: 1 }).eq("id", maconAddonId);
});

afterAll(async () => {
  for (const orderId of createdOrderIds) {
    await admin.from("orders").delete().eq("id", orderId);
  }
  await admin.from("menu_addons").delete().eq("id", maconAddonId);
  await admin.from("menu_items").delete().eq("id", cokeId);
  for (const id of createdIngredientIds) {
    await admin.from("ingredient_movements").delete().eq("ingredient_id", id);
    await admin.from("ingredients").delete().eq("id", id);
  }
  for (const deviceId of createdDeviceIds) {
    await admin.from("devices").delete().eq("id", deviceId);
  }
  for (const userId of createdUserIds) {
    await admin.from("staff_stores").delete().eq("user_id", userId);
    await admin.from("staff_profiles").delete().eq("user_id", userId);
    await admin.auth.admin.deleteUser(userId);
  }
});

describe("a contagem nunca recusa uma venda", () => {
  it("sem carne contada, a venda passa e o saldo fica negativo, com rasto", async () => {
    await setIngredient(maputoStoreId, wagyuId, { qty: 0 });
    const total = await priceOf(classicId, classicWagyuVariantId);

    const sale = await sell([{ menuItemId: classicId, qty: 2, variantId: classicWagyuVariantId }], total * 2);
    expect(sale.error).toBeNull();

    expect((await readIngredient(maputoStoreId, wagyuId)).qty).toBe(-2);
    expect((await readIngredient(maputoStoreId, cheeseId)).qty).toBe(18);

    const { data: events } = await admin
      .from("event_log")
      .select("type,payload")
      .eq("order_id", sale.data.order_id as string)
      .eq("type", "order.ingredient_insufficient");
    expect(events).toHaveLength(1);
    expect(events![0].payload.qty_after).toBe(-2);

    const { data: movement } = await admin
      .from("ingredient_movements")
      .select("delta,qty_after,reason")
      .eq("order_id", sale.data.order_id as string)
      .eq("ingredient_id", wagyuId)
      .single();
    expect(movement).toMatchObject({ delta: -2, qty_after: -2, reason: "sale" });
  });

  it("o alerta de 'acabou' sai uma vez, quando o saldo atravessa o zero", async () => {
    await setIngredient(maputoStoreId, wagyuId, { qty: 1 });
    const total = await priceOf(classicId, classicWagyuVariantId);

    const first = await sell([{ menuItemId: classicId, qty: 1, variantId: classicWagyuVariantId }], total);
    const second = await sell([{ menuItemId: classicId, qty: 1, variantId: classicWagyuVariantId }], total);
    expect(first.error).toBeNull();
    expect(second.error).toBeNull();

    const { data: events } = await admin
      .from("event_log")
      .select("order_id")
      .eq("type", "ingredient.out")
      .in("order_id", [first.data.order_id, second.data.order_id]);
    expect(events).toHaveLength(1);
    expect(events![0].order_id).toBe(first.data.order_id);
  });

  it("anular uma venda feita a negativo devolve o que saiu", async () => {
    await setIngredient(maputoStoreId, wagyuId, { qty: 0 });
    const total = await priceOf(classicId, classicWagyuVariantId);
    const sale = await sell([{ menuItemId: classicId, qty: 1, variantId: classicWagyuVariantId }], total);
    expect((await readIngredient(maputoStoreId, wagyuId)).qty).toBe(-1);

    const voided = await owner.rpc("void_sale", { p_order_id: sale.data.order_id, p_reason: "teste negativo" });
    expect(voided.error).toBeNull();
    expect((await readIngredient(maputoStoreId, wagyuId)).qty).toBe(0);
  });
});

describe("ficha do extra", () => {
  it("o '+ Macon' gasta o item ligado, entra no custo e volta na anulação", async () => {
    const linked = await owner.rpc("link_addons_to_ingredient", {
      p_addon_ids: [maconAddonId],
      p_ingredient_id: maconId,
      p_qty: 2,
    });
    expect(linked.error).toBeNull();
    expect(linked.data.updated).toBe(1);

    const total = (await priceOf(classicId, classicHawVariantId)) + 5000;
    const sale = await sell(
      [{ menuItemId: classicId, qty: 1, variantId: classicHawVariantId, addonIds: [maconAddonId] }],
      total,
    );
    expect(sale.error).toBeNull();
    expect((await readIngredient(maputoStoreId, maconId)).qty).toBe(18);
    expect((await readIngredient(maputoStoreId, rawId)).qty).toBe(19);

    const { data: line } = await admin
      .from("order_items")
      .select("cost_cents")
      .eq("order_id", sale.data.order_id as string)
      .single();
    const { data: costs } = await admin.from("ingredients").select("id,cost_cents").in("id", [rawId, cheeseId]);
    const cost = (id: string) => costs!.find((row) => row.id === id)!.cost_cents;
    expect(line!.cost_cents).toBe(cost(rawId) + cost(cheeseId) + 2 * 2500);

    await owner.rpc("void_sale", { p_order_id: sale.data.order_id, p_reason: "teste extra" });
    expect((await readIngredient(maputoStoreId, maconId)).qty).toBe(20);
  });

  it("extra sem item ligado não mexe no estoque", async () => {
    const total = (await priceOf(classicId, classicHawVariantId)) + 5000;
    const sale = await sell(
      [{ menuItemId: classicId, qty: 1, variantId: classicHawVariantId, addonIds: [maconAddonId] }],
      total,
    );
    expect(sale.error).toBeNull();
    expect((await readIngredient(maputoStoreId, maconId)).qty).toBe(20);
  });

  it("só o dono liga um extra a um item", async () => {
    const { error } = await manager.rpc("link_addons_to_ingredient", {
      p_addon_ids: [maconAddonId],
      p_ingredient_id: maconId,
      p_qty: 1,
    });
    expect(error?.message).toContain("recipe_access_denied");
  });
});

describe("contagem", () => {
  it("contar fixa o saldo, liga o controlo e repetir não mexe", async () => {
    await setIngredient(maputoStoreId, brisketId, { qty: 3, track: false });

    const first = await manager.rpc("count_store_ingredients", {
      p_store_id: maputoStoreId,
      p_counts: [{ ingredient_id: brisketId, qty: 12 }],
      p_note: "Contagem de abertura",
    });
    expect(first.error).toBeNull();
    expect(first.data).toMatchObject({ counted: 1, changed: 1 });
    expect(await readIngredient(maputoStoreId, brisketId)).toEqual({ qty: 12, track: true });

    const again = await manager.rpc("count_store_ingredients", {
      p_store_id: maputoStoreId,
      p_counts: [{ ingredient_id: brisketId, qty: 12 }],
    });
    expect(again.data).toMatchObject({ counted: 1, changed: 0 });
  });

  it("corrige um saldo negativo", async () => {
    await setIngredient(maputoStoreId, rawId, { qty: -4 });
    const { error } = await manager.rpc("count_store_ingredients", {
      p_store_id: maputoStoreId,
      p_counts: [{ ingredient_id: rawId, qty: 30 }],
    });
    expect(error).toBeNull();
    expect((await readIngredient(maputoStoreId, rawId)).qty).toBe(30);
  });

  it("recusa quantidade negativa, repetida, e a loja de outrem", async () => {
    const negativa = await manager.rpc("count_store_ingredients", {
      p_store_id: maputoStoreId,
      p_counts: [{ ingredient_id: rawId, qty: -1 }],
    });
    expect(negativa.error?.message).toContain("invalid_counts");

    const repetida = await manager.rpc("count_store_ingredients", {
      p_store_id: maputoStoreId,
      p_counts: [
        { ingredient_id: rawId, qty: 1 },
        { ingredient_id: rawId, qty: 2 },
      ],
    });
    expect(repetida.error?.message).toContain("duplicate_ingredient");

    const alheia = await matolaManager.rpc("count_store_ingredients", {
      p_store_id: maputoStoreId,
      p_counts: [{ ingredient_id: rawId, qty: 1 }],
    });
    expect(alheia.error).not.toBeNull();
    expect((await readIngredient(maputoStoreId, rawId)).qty).toBe(20);
  });
});

describe("bebida conta-se como item, um por venda", () => {
  it("cria um item por variante e a venda da Zero gasta só a Zero", async () => {
    const created = await owner.rpc("create_product_stock_items", { p_menu_item_ids: [cokeId] });
    expect(created.error).toBeNull();
    const rows = created.data.created as Array<{ variant_id: string; ingredient_id: string }>;
    expect(rows.length).toBeGreaterThanOrEqual(2);
    createdIngredientIds.push(...rows.map((row) => row.ingredient_id));

    const { data: cokeVariants } = await admin
      .from("menu_item_variants")
      .select("id,name")
      .eq("menu_item_id", cokeId);
    const zero = cokeVariants!.find((variant) => variant.name === "Zero")!;
    const normal = cokeVariants!.find((variant) => variant.name === "Normal")!;
    const zeroItem = rows.find((row) => row.variant_id === zero.id)!.ingredient_id;
    const normalItem = rows.find((row) => row.variant_id === normal.id)!.ingredient_id;

    const { data: zeroIngredient } = await admin
      .from("ingredients")
      .select("name,group_name")
      .eq("id", zeroItem)
      .single();
    expect(zeroIngredient).toMatchObject({ name: `Bebida teste ${suffix} · Zero`, group_name: "Bebidas" });

    await setIngredient(maputoStoreId, zeroItem, { qty: 10 });
    await setIngredient(maputoStoreId, normalItem, { qty: 10 });

    const sale = await sell([{ menuItemId: cokeId, qty: 3, variantId: zero.id }], 3 * (await priceOf(cokeId, zero.id)));
    expect(sale.error).toBeNull();
    expect((await readIngredient(maputoStoreId, zeroItem)).qty).toBe(7);
    expect((await readIngredient(maputoStoreId, normalItem)).qty).toBe(10);

    // Um produto com ficha não leva um segundo contador.
    const again = await owner.rpc("create_product_stock_items", { p_menu_item_ids: [cokeId] });
    expect(again.data.created).toHaveLength(0);
    expect(again.data.skipped[0].reason).toBe("has_recipe");
  });

  it("só o dono cria itens a partir de produtos", async () => {
    const { error } = await manager.rpc("create_product_stock_items", { p_menu_item_ids: [cokeId] });
    expect(error?.message).toContain("recipe_access_denied");
  });
});

describe("o estoque por produto já não se liga", () => {
  it("set_stock_tracking recusa ligar e aceita desligar", async () => {
    const ligar = await manager.rpc("set_stock_tracking", {
      p_store_id: maputoStoreId,
      p_menu_item_id: cokeId,
      p_track_stock: true,
    });
    expect(ligar.error?.message).toContain("product_stock_retired");

    const desligar = await manager.rpc("set_stock_tracking", {
      p_store_id: maputoStoreId,
      p_menu_item_id: cokeId,
      p_track_stock: false,
    });
    expect(desligar.error).toBeNull();
  });

  it("guardar 0 no catálogo já não esconde o produto", async () => {
    await admin.from("menu_items").update({ available: true }).eq("id", cokeId);
    await admin.from("menu_items").update({ track_stock: true, stock_qty: 0 }).eq("id", cokeId);
    const { data } = await admin.from("menu_items").select("available").eq("id", cokeId).single();
    expect(data!.available).toBe(true);
    await admin.from("menu_items").update({ track_stock: false, stock_qty: 0 }).eq("id", cokeId);
  });
});

describe("o cardápio olha para o estoque", () => {
  it("sem carne RAW contada, o site perde o HAW e o Signature; o balcão vê com aviso", async () => {
    await setIngredient(maputoStoreId, rawId, { qty: 0 });

    const site = await menuItems(anon, false);
    const classic = site.find((item) => item.id === classicId)!;
    expect(classic.variants!.map((variant) => variant.name)).toEqual(["WAGYU"]);
    expect(site.find((item) => item.id === signatureId)).toBeUndefined();

    const balcao = await menuItems(cashier, true);
    const signature = balcao.find((item) => item.id === signatureId)!;
    expect(signature.ingredient_short).toEqual(["Carne RAW"]);
    const classicPos = balcao.find((item) => item.id === classicId)!;
    expect(classicPos.ingredient_short).toBeUndefined();
    expect(classicPos.variants!.find((variant) => variant.name === "HAW")!.ingredient_short).toEqual(["Carne RAW"]);
  });

  it("item não contado nunca esconde nada", async () => {
    await setIngredient(maputoStoreId, rawId, { qty: 0, track: false });
    const site = await menuItems(anon, false);
    expect(site.find((item) => item.id === signatureId)).toBeDefined();
  });

  it("a falta em Maputo não mexe no cardápio da Matola", async () => {
    await setIngredient(maputoStoreId, rawId, { qty: 0 });
    const { data } = await anon.rpc("get_menu", { p_store_slug: "matola" });
    const items = (data.categories as Array<{ items: MenuItem[] }>).flatMap((category) => category.items);
    expect(items.find((item) => item.id === signatureId)).toBeDefined();
  });
});

describe("listagem e detalhes", () => {
  it("list_store_ingredients traz foto, grupo, negativo e onde é usado", async () => {
    await setIngredient(maputoStoreId, wagyuId, { qty: -3 });
    const details = await owner.rpc("set_ingredient_details", {
      p_id: wagyuId,
      p_photo_url: "/assets/storefront/extras/carne.webp",
      p_group_name: "Carnes",
    });
    expect(details.error).toBeNull();

    const { data, error } = await manager.rpc("list_store_ingredients", { p_store_id: maputoStoreId });
    expect(error).toBeNull();
    const wagyu = (data as Array<Record<string, unknown>>).find((row) => row.ingredient_id === wagyuId)!;
    expect(wagyu).toMatchObject({
      photo_url: "/assets/storefront/extras/carne.webp",
      group_name: "Carnes",
      negative: true,
      level: "out",
      value_cents: 0,
    });
    expect(wagyu.recipe_uses as number).toBeGreaterThan(0);
  });

  it("set_ingredient_details recusa foto fora de /… ou https e quem não é dono", async () => {
    const foto = await owner.rpc("set_ingredient_details", {
      p_id: wagyuId,
      p_photo_url: "javascript:alert(1)",
      p_group_name: null,
    });
    expect(foto.error?.message).toContain("invalid_photo_url");

    const gerente = await manager.rpc("set_ingredient_details", {
      p_id: wagyuId,
      p_photo_url: null,
      p_group_name: "Carnes",
    });
    expect(gerente.error?.message).toContain("recipe_access_denied");
  });
});
