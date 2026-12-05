import { expect, test } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Estoque único (1144): o gerente abre o cartão de um item, dá entrada com os
 * toques rápidos e vê o movimento na folha do item. Corre contra staging com
 * um item próprio, que apaga no fim — nunca mexe no estoque da loja.
 */

const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !serviceKey || !anonKey) {
  throw new Error(
    'E2E do estoque exige SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY e SUPABASE_SERVICE_ROLE_KEY de staging.',
  );
}

let admin: SupabaseClient;
let storeId: string;
let ingredientId: string;
let userId: string;

const password = 'E2E-Estoque-2026-Seguro!';
const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const email = `estoque-e2e-${suffix}@delivery.test`;
const itemName = `Carne E2E ${suffix.slice(-6)}`;

test.beforeAll(async () => {
  admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: store, error: storeError } = await admin
    .from('stores')
    .select('id')
    .eq('slug', 'maputo')
    .single();
  if (storeError || !store) throw new Error(`E2E estoque: loja — ${storeError?.message}`);
  storeId = store.id;

  const { data: ingredient, error: ingredientError } = await admin
    .from('ingredients')
    .insert({ name: itemName, unit: 'un', cost_cents: 7500, group_name: 'E2E' })
    .select('id')
    .single();
  if (ingredientError || !ingredient) throw new Error(`E2E estoque: item — ${ingredientError?.message}`);
  ingredientId = ingredient.id;

  const { error: stockError } = await admin
    .from('store_ingredients')
    .upsert({ store_id: storeId, ingredient_id: ingredientId, track: true, qty: 2, low_qty: 2 });
  if (stockError) throw new Error(`E2E estoque: saldo — ${stockError.message}`);

  const { data: user, error: userError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (userError || !user.user) throw new Error(`E2E estoque: gerente — ${userError?.message}`);
  userId = user.user.id;

  const { error: profileError } = await admin.from('staff_profiles').insert({
    user_id: userId,
    full_name: 'Gerente E2E Estoque',
    role: 'manager',
    active: true,
  });
  if (profileError) throw new Error(`E2E estoque: perfil — ${profileError.message}`);

  const { error: accessError } = await admin
    .from('staff_stores')
    .insert({ user_id: userId, store_id: storeId });
  if (accessError) throw new Error(`E2E estoque: acesso — ${accessError.message}`);
});

test.afterAll(async () => {
  if (!admin) return;
  if (ingredientId) {
    await admin.from('ingredient_movements').delete().eq('ingredient_id', ingredientId);
    await admin.from('store_ingredients').delete().eq('ingredient_id', ingredientId);
    await admin.from('ingredients').delete().eq('id', ingredientId);
  }
  if (userId) {
    await admin.from('stock_receipts').delete().eq('received_by', userId);
    await admin.from('event_log').delete().eq('actor_user_id', userId);
    await admin.auth.admin.deleteUser(userId);
  }
});

test('dá entrada num item pelo cartão e vê o movimento', async ({ page }) => {
  await page.goto('/login?next=/estoque');
  await page.waitForLoadState('networkidle');
  const rejectCookies = page.getByRole('button', { name: 'Recusar' });
  if (await rejectCookies.isVisible()) await rejectCookies.click();
  await page.getByPlaceholder('dono@restaurante.com').fill(email);
  await page.getByPlaceholder('••••••••').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(/\/estoque$/);

  const card = page.getByRole('button', { name: new RegExp(itemName) });
  await expect(card).toBeVisible();
  await expect(card.getByText('A acabar')).toBeVisible();
  await card.click();

  const sheet = page.getByRole('dialog', { name: itemName });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: '+5', exact: true }).click();
  await sheet.getByRole('button', { name: '+1', exact: true }).click();
  await sheet.getByLabel('Nota').fill('Entrega do fornecedor');
  await sheet.getByRole('button', { name: 'Adicionar 6 → fica 8' }).click();

  await expect(page.getByText(`${itemName}: +6, fica 8.`)).toBeVisible();
  await expect(sheet.getByText('Entrada · Entrega do fornecedor')).toBeVisible();

  await expect
    .poll(async () => {
      const { data } = await admin
        .from('store_ingredients')
        .select('qty')
        .eq('store_id', storeId)
        .eq('ingredient_id', ingredientId)
        .single();
      return data?.qty ?? null;
    })
    .toBe(8);

  const { data: movement } = await admin
    .from('ingredient_movements')
    .select('delta,reason,qty_after,note,created_by')
    .eq('ingredient_id', ingredientId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  // A entrada de um item é a mesma entrada de mercadoria (1149): o rasto leva
  // "Entrada · <nota>" e fica um recibo, que é o que vai no e-mail ao dono.
  expect(movement).toMatchObject({
    delta: 6,
    reason: 'receive',
    qty_after: 8,
    note: 'Entrada · Entrega do fornecedor',
    created_by: userId,
  });
  const { data: receipt } = await admin
    .from('stock_receipts')
    .select('note,received_by')
    .eq('store_id', storeId)
    .eq('received_by', userId)
    .maybeSingle();
  expect(receipt).toMatchObject({ note: 'Entrega do fornecedor', received_by: userId });
});
