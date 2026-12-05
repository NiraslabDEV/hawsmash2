// Estoque no POS (1149): a caixa vê o que o site esconde, dá entrada do que
// chegou e o produto volta ao site. Fotografa a 1366x768 (AnyPOS100) e no
// telemóvel.
//
// Mexe no estoque de Maputo: SÓ corre contra o Supabase local. Desde a ADR
// 0008 o "staging" é a base onde a loja vende.
import { expect, test, type Page } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const local = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(supabaseUrl);

test.skip(!local || !serviceKey, 'Mexe no estoque de Maputo: só contra o Supabase local.');

const DIR = 'output/pos-estoque';
const ITEM = 'Carne RAW';
const password = 'E2E-Estoque-POS-2026!';
const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const emails = { pc: `pos-estoque-pc-${suffix}@delivery.test`, tel: `pos-estoque-tel-${suffix}@delivery.test` };

let admin: SupabaseClient;
let storeId: string;
const userIds: string[] = [];
let deviceId: string;
let ingredientId: string;
let original: { qty: number; track: boolean } | null = null;

test.beforeAll(async () => {
  admin = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  const { data: store } = await admin.from('stores').select('id').eq('slug', 'maputo').single();
  storeId = store!.id;
  const { data: ingredient } = await admin.from('ingredients').select('id').eq('name', ITEM).single();
  ingredientId = ingredient!.id;
  const { data: saldo } = await admin
    .from('store_ingredients')
    .select('qty,track')
    .eq('store_id', storeId)
    .eq('ingredient_id', ingredientId)
    .single();
  original = saldo;
  // A carne "acabou" no sistema: o site esconde o que a leva.
  await admin.from('store_ingredients').update({ qty: 0, track: true }).eq('store_id', storeId).eq('ingredient_id', ingredientId);

  for (const email of Object.values(emails)) {
    const { data: user } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    const userId = user.user!.id;
    userIds.push(userId);
    await admin.from('staff_profiles').insert({ user_id: userId, full_name: 'Caixa Estoque', role: 'cashier', active: true });
    await admin.from('staff_stores').insert({ user_id: userId, store_id: storeId });
  }
  const { data: device } = await admin
    .from('devices')
    .insert({ store_id: storeId, kind: 'pos', label: 'POS Estoque', device_key_hash: `estoque-${suffix}`, active: true })
    .select('id')
    .single();
  deviceId = device!.id;
});

test.afterAll(async () => {
  if (!admin) return;
  if (original && ingredientId) {
    await admin.from('store_ingredients').update(original).eq('store_id', storeId).eq('ingredient_id', ingredientId);
  }
  if (deviceId) await admin.from('devices').delete().eq('id', deviceId);
  for (const userId of userIds) {
    await admin.from('staff_stores').delete().eq('user_id', userId);
    await admin.from('staff_profiles').delete().eq('user_id', userId);
    await admin.auth.admin.deleteUser(userId);
  }
});

async function entrarNoPos(page: Page, email: string) {
  await page.addInitScript((id) => window.localStorage.setItem('hs_pos_device_id', id), deviceId);
  await page.goto('/login?next=/pos');
  await page.getByRole('button', { name: 'Recusar' }).click({ timeout: 5000 }).catch(() => {});
  await page.getByPlaceholder('dono@restaurante.com').fill(email);
  await page.getByPlaceholder('••••••••').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(/\/pos$/);
  await expect(page.getByText('CRIAR PIN')).toBeVisible();
  await page.getByLabel('PIN', { exact: true }).fill('4826');
  await page.getByLabel('Confirmar PIN').fill('4826');
  await page.getByRole('button', { name: 'Guardar PIN' }).click();
  await page.getByRole('button', { name: 'Recusar' }).click({ timeout: 5000 }).catch(() => {});
}

test.describe('no PC da loja', () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  test('a caixa vê o que o site esconde, dá entrada e o produto volta', async ({ page }) => {
    await entrarNoPos(page, emails.pc);

    // O separador acende-se com quantos produtos estão fora do site. Nome
    // exacto: o cartão do produto em falta também começa por "Estoque 0 ·".
    const separador = page.getByRole('button', { name: /^Estoque( \d+)?$/ });
    await expect(separador).toContainText(/\d+/);
    await separador.click();

    const aviso = page.getByRole('alert').filter({ hasText: 'O site está a esconder' });
    await expect(aviso).toContainText(ITEM);
    await page.screenshot({ path: `${DIR}/01-estoque-aviso.png` });

    await aviso.getByRole('button', { name: 'DAR ENTRADA DO QUE CHEGOU' }).click();
    const folha = page.getByRole('dialog', { name: 'Entrada de mercadoria' });
    await expect(folha).toBeVisible();
    // O item em falta vem primeiro, marcado.
    const cartao = folha.getByRole('button', { name: new RegExp(`^${ITEM} \\(fora do site\\)`) });
    await expect(cartao).toBeVisible();
    await cartao.click();
    await folha.getByRole('button', { name: '2', exact: true }).click();
    await folha.getByRole('button', { name: '0', exact: true }).click();
    await folha.getByPlaceholder(/pão da padaria/).fill('Talho, guia 77');
    await page.screenshot({ path: `${DIR}/02-entrada.png` });

    await folha.getByRole('button', { name: 'Guardar entrada (1)' }).click();
    await expect(folha.getByText('Entrada guardada')).toBeVisible();
    await page.screenshot({ path: `${DIR}/03-entrada-guardada.png` });
    await folha.getByRole('button', { name: 'Concluir' }).click();

    // Entrou: 0 + 20, e o aviso deixa de falar da carne.
    const { data: saldo } = await admin
      .from('store_ingredients')
      .select('qty')
      .eq('store_id', storeId)
      .eq('ingredient_id', ingredientId)
      .single();
    expect(saldo!.qty).toBe(20);
    // Quem deu entrada foi a caixa, com a sua sessão (não o terminal), e fica no rasto.
    const { data: rasto } = await admin
      .from('event_log')
      .select('actor_user_id,payload')
      .eq('store_id', storeId)
      .eq('type', 'stock.received')
      .eq('actor_user_id', userIds[0]);
    expect(rasto).toHaveLength(1);
    expect(rasto![0].payload).toMatchObject({ note: 'Talho, guia 77' });
    await expect(page.getByRole('alert').filter({ hasText: ITEM })).toHaveCount(0);
    await page.screenshot({ path: `${DIR}/04-depois.png` });
  });
});

test.describe('no telemóvel', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('o Estoque está no "Mais", com o aviso', async ({ page }) => {
    await admin.from('store_ingredients').update({ qty: 0 }).eq('store_id', storeId).eq('ingredient_id', ingredientId);
    await entrarNoPos(page, emails.tel);
    await page.getByRole('button', { name: /^Mais/ }).click();
    await page.getByRole('button', { name: /^Estoque · \d+ fora do site/ }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'O site está a esconder' })).toContainText(ITEM);
    await page.screenshot({ path: `${DIR}/05-telemovel.png`, fullPage: true });
  });
});
