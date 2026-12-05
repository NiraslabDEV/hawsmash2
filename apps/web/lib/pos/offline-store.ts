import type { UpsellAttribution } from '../analytics/upsell-attribution';
import { z } from 'zod';

// Nome da base local do POS. Neutro de propósito: o produto não sabe o nome
// do cliente (§18.3).
//
// ATENÇÃO ao mudar isto outra vez: um dispositivo com vendas por sincronizar
// deixa de as encontrar. Antes de alterar, confirmar que a fila está vazia em
// todos os balcões.
const DATABASE_NAME = 'pos-offline';
const DATABASE_VERSION = 2;
const MENU_STORE = 'menu';
const SALES_STORE = 'sales';
const COUNTERS_STORE = 'counters';

// 15 s, o mesmo ritmo do polling que assume quando o realtime cai (CLAUDE
// §11.3). A 2 min, um produto marcado como esgotado continuava à venda no
// balcão até ao ciclo seguinte — e o quiosque nunca é recarregado à mão.
export const MENU_REFRESH_MS = 15_000;

const rawMenuVariantSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  price_cents: z.number().int().nonnegative(),
  photo_url: z.string().nullable().optional(),
  is_default: z.boolean().optional(),
  // Itens de estoque contados que não chegam para esta variante (1144).
  ingredient_short: z.array(z.string()).optional(),
});

// Os extras ("Queijo", "Bacon") são os adicionais do produto (menu_addons).
// O get_menu já os trazia; o Zod é que os deitava fora (1077).
const rawMenuAddonSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  price_cents: z.number().int().nonnegative(),
  // A foto do botão (1078). Opcional: sem ela o botão fica só com texto.
  photo_url: z.string().nullable().optional(),
});

const rawMenuItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable(),
  photo_url: z.string().nullable().optional(),
  price_cents: z.number().int().nonnegative(),
  available: z.boolean().optional(),
  track_stock: z.boolean().optional(),
  stock_qty: z.number().int().nonnegative().nullable().optional(),
  // O funil de upsell do balcão precisa destes dois. Sem eles o Zod deitava-os
  // fora em silêncio — foi o que aconteceu ao photo_url e por isso o POS nunca
  // teve fotos. Ficam também na cache IndexedDB, logo o funil funciona offline.
  is_upsell: z.boolean().optional(),
  variants: z.array(rawMenuVariantSchema).optional(),
  addons: z.array(rawMenuAddonSchema).optional(),
  // O que falta na contagem para fazer uma unidade (1144). Só no cardápio do
  // balcão: o site nem chega a ver o produto.
  ingredient_short: z.array(z.string()).optional(),
});

const rawMenuCategorySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  station: z.enum(['kitchen', 'cold_kitchen', 'bar']).default('kitchen'),
  items: z.array(rawMenuItemSchema),
});

const menuSchema = z.array(rawMenuCategorySchema).transform((categories) =>
  categories.map((category) => ({
    ...category,
    items: category.items.map((item) => ({
      ...item,
      station: category.station === 'cold_kitchen' ? ('kitchen' as const) : category.station,
    })),
  })),
);

export type PosMenuCategory = z.infer<typeof menuSchema>[number];
export type PosMenuItem = PosMenuCategory['items'][number];

/**
 * As categorias do `get_menu`, validadas como o POS as valida. Também as usa o
 * telemóvel do garçom (1122), que lança no mesmo carrinho. Rebenta com lixo.
 */
export function parseMenuCategories(raw: unknown): PosMenuCategory[] {
  return menuSchema.parse(raw);
}

export type PosItemAvailability = {
  sellable: boolean;
  badge: string | null;
};

/**
 * O POS mostra o esgotado a cinzento em vez de o fazer desaparecer a meio do
 * turno. O stock que chega aqui é o da loja do terminal (store_items).
 */
export function posItemAvailability(item: PosMenuItem): PosItemAvailability {
  const tracked = item.track_stock === true && typeof item.stock_qty === 'number';
  if (item.available === false || (tracked && (item.stock_qty as number) <= 0)) {
    return { sellable: false, badge: 'ESGOTADO' };
  }
  // DECISÃO (1144): a contagem a zero avisa mas não bloqueia — pode haver
  // carne que a contagem não viu, e a venda nunca pára (regra 1). O saldo
  // fica negativo e o painel pede a contagem.
  const short = item.ingredient_short ?? [];
  if (short.length > 0) {
    const more = short.length > 1 ? ` +${short.length - 1}` : '';
    return { sellable: true, badge: `Estoque 0 · ${short[0]}${more}` };
  }
  if (tracked) {
    return { sellable: true, badge: `Restam ${item.stock_qty}` };
  }
  return { sellable: true, badge: null };
}

const paymentMethodSchema = z.enum(['cash', 'mpesa', 'emola', 'credit_card']);

export type OfflineSaleDraft = {
  clientSaleId: string;
  deviceId: string;
  storeSlug: string;
  storeName: string;
  createdAt: string;
  items: Array<{
    menuItemId: string;
    upsell?: UpsellAttribution;
    /**
     * Variante escolhida (HAW/WAGYU, Zero, 6 unidades…). Sem isto uma venda
     * feita sem rede sincronizava ao **preço base** — um WAGYU cobrado ao
     * cliente a 400 e lançado no servidor a 300. É dinheiro a fugir num
     * caminho que ninguém olha.
     */
    variantId?: string;
    /** Extras da linha (menu_addons). O preço deles já está em `unitPriceCents`. */
    addonIds?: string[];
    /** Os nomes dos extras, para a comanda impressa na LAN sem rede. */
    extras?: string[];
    name: string;
    qty: number;
    unitPriceCents: number;
    station: 'kitchen' | 'bar';
    /** "SEM JALAPENO". Vai na comanda impressa na LAN e sobe na sincronização. */
    notes?: string;
  }>;
  payments: Array<{ method: z.infer<typeof paymentMethodSchema>; amountCents: number }>;
  cashReceivedCents?: number;
  totalCents: number;
  /**
   * Cupão e desconto manual (1113). Sem isto uma venda com desconto que caísse
   * na fila sincronizava sem ele — o pagamento deixava de bater com o total e
   * a venda ficava presa.
   */
  discount?: {
    referralCode?: string;
    customerPhone?: string;
    manualDiscount?: { type: 'pct' | 'cents'; value: number; reason: string };
  };
  /** Factura com NUIT (1140): pedida à BD antes de sincronizar, pela chave da venda. */
  fiscalBuyer?: { nuit: string; name: string; address?: string };
};

export type OfflineSale = OfflineSaleDraft & {
  localNumber: number;
  localOrderNumber: string;
  status: 'pending';
  attempts: number;
  nextAttemptAt: number;
  lastError: string | null;
  localPrint: { receipt: boolean; drawer: boolean; stations: Array<'kitchen' | 'bar'> };
};

const offlineSaleDraftSchema: z.ZodType<OfflineSaleDraft> = z.object({
  clientSaleId: z.string().uuid(),
  deviceId: z.string().uuid(),
  storeSlug: z.string().min(1),
  storeName: z.string().min(1),
  createdAt: z.string().datetime(),
  items: z.array(z.object({
    menuItemId: z.string().uuid(),
    upsell: z.object({ kind: z.enum(['companion','upgrade']), qty: z.number().int().positive(), placement: z.string().max(60), fromVariantId: z.string().uuid().optional() }).optional().catch(undefined),
    variantId: z.string().uuid().optional(),
    addonIds: z.array(z.string().uuid()).max(20).optional(),
    extras: z.array(z.string().min(1).max(80)).max(20).optional(),
    name: z.string().min(1),
    qty: z.number().int().positive(),
    unitPriceCents: z.number().int().nonnegative(),
    station: z.enum(['kitchen', 'bar']),
    notes: z.string().min(1).max(120).optional(),
  })).min(1),
  payments: z.array(z.object({
    method: paymentMethodSchema,
    amountCents: z.number().int().positive(),
  })).min(1),
  cashReceivedCents: z.number().int().nonnegative().optional(),
  totalCents: z.number().int().positive(),
  discount: z.object({
    referralCode: z.string().min(2).max(40).optional(),
    customerPhone: z.string().min(1).max(40).optional(),
    manualDiscount: z.object({
      type: z.enum(['pct', 'cents']),
      value: z.number().int().positive(),
      reason: z.string().min(3).max(200),
    }).optional(),
  }).optional(),
  fiscalBuyer: z.object({
    nuit: z.string().regex(/^\d{9}$/),
    name: z.string().min(1).max(120),
    address: z.string().max(200).optional(),
  }).optional().catch(undefined),
});

export type CachedMenu = {
  storeSlug: string;
  categories: PosMenuCategory[];
  refreshedAt: number;
};

type MenuLoadResult = Omit<CachedMenu, 'storeSlug'> & { source: 'network' | 'cache' };

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Falha na IndexedDB do POS'));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(MENU_STORE)) {
        database.createObjectStore(MENU_STORE, { keyPath: 'storeSlug' });
      }
      if (!database.objectStoreNames.contains(SALES_STORE)) {
        database.createObjectStore(SALES_STORE, { keyPath: 'clientSaleId' });
      }
      if (!database.objectStoreNames.contains(COUNTERS_STORE)) {
        database.createObjectStore(COUNTERS_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Não foi possível abrir a cache do POS'));
  });
}

function transactionResult(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Falha na fila offline do POS'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Operação offline cancelada'));
  });
}

function maputoDay(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Maputo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

function storePrefix(storeSlug: string): string {
  if (storeSlug === 'maputo') return 'MPT';
  if (storeSlug === 'matola') return 'MAT';
  return storeSlug.replace(/[^a-z0-9]/gi, '').slice(0, 3).toUpperCase().padEnd(3, 'X');
}

export async function enqueueOfflineSale(input: OfflineSaleDraft): Promise<OfflineSale> {
  const draft = offlineSaleDraftSchema.parse(input);
  const database = await openDatabase();
  try {
    const transaction = database.transaction([SALES_STORE, COUNTERS_STORE], 'readwrite');
    const sales = transaction.objectStore(SALES_STORE);
    const existing = await requestResult<OfflineSale | undefined>(sales.get(draft.clientSaleId));
    if (existing) return existing;

    const counterId = `${draft.storeSlug}:${maputoDay(draft.createdAt)}`;
    const counters = transaction.objectStore(COUNTERS_STORE);
    const counter = await requestResult<{ id: string; count: number } | undefined>(counters.get(counterId));
    const localNumber = (counter?.count ?? 0) + 1;
    const sale: OfflineSale = {
      ...draft,
      localNumber,
      localOrderNumber: `${storePrefix(draft.storeSlug)}-OFF-${String(localNumber).padStart(3, '0')}`,
      status: 'pending',
      attempts: 0,
      nextAttemptAt: 0,
      lastError: null,
      localPrint: { receipt: false, drawer: false, stations: [] },
    };
    counters.put({ id: counterId, count: localNumber });
    sales.put(sale);
    await transactionResult(transaction);
    return sale;
  } finally {
    database.close();
  }
}

export async function getOfflineSale(clientSaleId: string): Promise<OfflineSale | null> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(SALES_STORE, 'readonly');
    return (await requestResult<OfflineSale | undefined>(
      transaction.objectStore(SALES_STORE).get(clientSaleId),
    )) ?? null;
  } finally {
    database.close();
  }
}

export async function listOfflineSales(): Promise<OfflineSale[]> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(SALES_STORE, 'readonly');
    const sales = await requestResult<OfflineSale[]>(transaction.objectStore(SALES_STORE).getAll());
    return sales.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  } finally {
    database.close();
  }
}

export async function updateOfflineSale(sale: OfflineSale): Promise<void> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(SALES_STORE, 'readwrite');
    transaction.objectStore(SALES_STORE).put(sale);
    await transactionResult(transaction);
  } finally {
    database.close();
  }
}

export async function removeOfflineSale(clientSaleId: string): Promise<void> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(SALES_STORE, 'readwrite');
    transaction.objectStore(SALES_STORE).delete(clientSaleId);
    await transactionResult(transaction);
  } finally {
    database.close();
  }
}

export async function getCachedMenu(storeSlug: string): Promise<CachedMenu | null> {
  const database = await openDatabase();
  try {
    const transaction = database.transaction(MENU_STORE, 'readonly');
    const record = await requestResult<CachedMenu | undefined>(
      transaction.objectStore(MENU_STORE).get(storeSlug),
    );
    if (!record) return null;
    return { ...record, categories: menuSchema.parse(record.categories) };
  } finally {
    database.close();
  }
}

export async function writeCachedMenu(
  storeSlug: string,
  categories: PosMenuCategory[],
  refreshedAt = Date.now(),
): Promise<CachedMenu> {
  const record: CachedMenu = {
    storeSlug,
    categories: menuSchema.parse(categories),
    refreshedAt,
  };
  const database = await openDatabase();
  try {
    const transaction = database.transaction(MENU_STORE, 'readwrite');
    await requestResult(transaction.objectStore(MENU_STORE).put(record));
    return record;
  } finally {
    database.close();
  }
}

export async function loadMenuWithFallback(
  storeSlug: string,
  fetchMenu: () => Promise<unknown>,
  now = Date.now(),
): Promise<MenuLoadResult> {
  try {
    const categories = menuSchema.parse(await fetchMenu());
    const saved = await writeCachedMenu(storeSlug, categories, now);
    return { categories: saved.categories, refreshedAt: saved.refreshedAt, source: 'network' };
  } catch (networkError) {
    const cached = await getCachedMenu(storeSlug);
    if (cached) {
      return { categories: cached.categories, refreshedAt: cached.refreshedAt, source: 'cache' };
    }
    throw new Error('Cardápio offline indisponível. Liga o POS à internet para a primeira carga.', {
      cause: networkError,
    });
  }
}

export async function clearPosOfflineDatabase(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DATABASE_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('Não foi possível limpar a cache do POS'));
    request.onblocked = () => reject(new Error('A cache do POS está em utilização'));
  });
}
