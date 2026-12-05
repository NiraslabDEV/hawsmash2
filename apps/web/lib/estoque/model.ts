/**
 * Estoque único (1144) — as regras do ecrã que se testam sem browser.
 *
 * Um só estoque: os itens de estoque (`ingredients` + `store_ingredients`). A
 * ficha técnica diz quanto cada produto, variante e extra gasta. Este módulo
 * só lê: quem decide saldos, permissões e o que sai na venda é sempre a BD.
 */

export type StockUnit = 'un' | 'g' | 'ml';
export type StockLevel = 'ok' | 'low' | 'out';

export type StockItem = {
  ingredient_id: string;
  name: string;
  unit: StockUnit;
  cost_cents: number;
  active: boolean;
  sort: number;
  photo_url: string | null;
  group_name: string | null;
  track: boolean;
  qty: number;
  low_qty: number;
  value_cents: number;
  level: StockLevel;
  negative: boolean;
  recipe_uses: number;
  addon_uses: number;
};

export type RecipeLine = {
  recipe_item_id: string;
  menu_item_id: string;
  item_name: string;
  variant_id: string | null;
  variant_name: string | null;
  ingredient_id: string;
  ingredient_name: string;
  unit: string;
  qty: number;
  cost_cents: number;
};

export type Product = {
  id: string;
  name: string;
  photo_url: string | null;
  category_id: string | null;
  category_name: string | null;
  category_sort: number;
  price_cents: number;
  sort: number;
};

export type Variant = {
  id: string;
  menu_item_id: string;
  name: string;
  price_cents: number;
  photo_url: string | null;
  sort: number;
};

export type Addon = {
  id: string;
  menu_item_id: string;
  name: string;
  price_cents: number;
  photo_url: string | null;
  active: boolean;
  ingredient_id: string | null;
  ingredient_qty: number;
};

export const OUTROS = 'Outros';
export const QUICK_ADDS = [1, 5, 10, 20, 50] as const;

// ─── Estado de um cartão ──────────────────────────────────────────────────────

export type StockState = 'nao_contado' | 'ok' | 'baixo' | 'esgotado' | 'negativo';

export type StockStateInfo = {
  state: StockState;
  label: string;
  tone: 'muted' | 'ok' | 'warn' | 'danger';
};

/**
 * O que o cartão diz. "Negativo" não é um erro do sistema: é uma venda que
 * aconteceu sem a contagem ter visto o produto — a acção é contar.
 */
export function stockState(item: Pick<StockItem, 'track' | 'qty' | 'low_qty'>): StockStateInfo {
  if (!item.track) return { state: 'nao_contado', label: 'Ainda não contado', tone: 'muted' };
  if (item.qty < 0) return { state: 'negativo', label: 'Conta já', tone: 'danger' };
  if (item.qty === 0) return { state: 'esgotado', label: 'Esgotado', tone: 'danger' };
  if (item.low_qty > 0 && item.qty <= item.low_qty) return { state: 'baixo', label: 'A acabar', tone: 'warn' };
  return { state: 'ok', label: 'Em stock', tone: 'ok' };
}

export function unitLabel(unit: StockUnit, qty: number): string {
  if (unit === 'g') return 'g';
  if (unit === 'ml') return 'ml';
  return Math.abs(qty) === 1 ? 'unidade' : 'unidades';
}

/** Quantidade como se escreve no cartão: "−3" com sinal tipográfico. */
export function formatQty(qty: number): string {
  return qty < 0 ? `−${Math.abs(qty)}` : String(qty);
}

/**
 * A nota de um movimento para mostrar ao lado do rótulo ("Entrada", "Perda"…).
 * A entrada de mercadoria (1148) grava "Entrada · <nota>" ou "Entrada de
 * mercadoria", e ao lado de "Entrada" isso lia-se "Entrada · Entrada · …".
 */
export function notaDoMovimento(reason: string, note: string | null | undefined): string | null {
  const nota = note?.trim() || null;
  if (!nota || reason !== 'receive') return nota;
  if (nota === 'Entrada de mercadoria') return null;
  return nota.startsWith('Entrada · ') ? nota.slice('Entrada · '.length).trim() || null : nota;
}

// ─── Procura e grupos ─────────────────────────────────────────────────────────

export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

export function groupOf(item: Pick<StockItem, 'group_name'>): string {
  const group = item.group_name?.trim();
  return group ? group : OUTROS;
}

/**
 * Os grupos pela ordem do que se conta: primeiro os que têm mais itens
 * contados (a carne antes de dezoito latas por contar), depois pela ordem em
 * que aparecem (a BD já ordena por grupo). "Outros" fica sempre no fim.
 */
export function groupNames(items: (Pick<StockItem, 'group_name'> & Partial<Pick<StockItem, 'track'>>)[]): string[] {
  const seen: string[] = [];
  const tracked = new Map<string, number>();
  for (const item of items) {
    const group = groupOf(item);
    if (!seen.includes(group)) seen.push(group);
    if (item.track) tracked.set(group, (tracked.get(group) ?? 0) + 1);
  }
  const ordered = seen
    .filter((group) => group !== OUTROS)
    .sort((a, b) => (tracked.get(b) ?? 0) - (tracked.get(a) ?? 0) || seen.indexOf(a) - seen.indexOf(b));
  return [...ordered, ...seen.filter((group) => group === OUTROS)];
}

export type StockFilter = 'todos' | 'atencao' | 'nao_contados' | 'sem_aviso';

/**
 * Contado mas sem "Avisar quando ficar com": só avisa quando acaba, nunca
 * antes (avisos de 5 Dez). É o que o dono tem de configurar.
 */
export function semNivelDeAviso(item: Pick<StockItem, 'active' | 'track' | 'low_qty'>): boolean {
  return item.active && item.track && item.low_qty <= 0;
}

/**
 * Atenção = o que pede uma acção hoje: negativo, esgotado ou a acabar.
 * O inactivo nunca aparece — saiu do catálogo e já não se conta.
 */
export function filterItems(
  items: StockItem[],
  options: { search?: string; group?: string | null; filter?: StockFilter },
): StockItem[] {
  const term = normalize(options.search ?? '');
  return items.filter((item) => {
    if (!item.active) return false;
    if (options.group && groupOf(item) !== options.group) return false;
    if (term && !normalize(item.name).includes(term)) return false;
    const { state } = stockState(item);
    if (options.filter === 'atencao') return state === 'negativo' || state === 'esgotado' || state === 'baixo';
    if (options.filter === 'nao_contados') return state === 'nao_contado';
    if (options.filter === 'sem_aviso') return semNivelDeAviso(item);
    return true;
  });
}

export function summarize(items: StockItem[]) {
  const active = items.filter((item) => item.active);
  const states = active.map((item) => stockState(item).state);
  return {
    total: active.length,
    contados: states.filter((state) => state !== 'nao_contado').length,
    atencao: states.filter((state) => state === 'negativo' || state === 'esgotado' || state === 'baixo').length,
    negativos: states.filter((state) => state === 'negativo').length,
    acabados: states.filter((state) => state === 'negativo' || state === 'esgotado').length,
    semAviso: active.filter(semNivelDeAviso).length,
    valorCents: active.reduce((total, item) => total + (item.track ? item.value_cents : 0), 0),
  };
}

// ─── Entradas e contagens ─────────────────────────────────────────────────────

/** Só inteiros sem sinal. "" → null (campo por preencher, não zero). */
export function parseQtyInput(text: string): number | null {
  const clean = text.replace(/\s/g, '');
  if (!/^\d{1,7}$/.test(clean)) return null;
  return Number.parseInt(clean, 10);
}

export type CountEntry = { ingredient_id: string; qty: number };

/**
 * O que a contagem geral envia: só os campos preenchidos que mudam alguma
 * coisa — um número diferente, ou um item que ainda não era contado (contar
 * liga o controlo, mesmo que o número coincida).
 */
export function countEntries(items: StockItem[], inputs: Record<string, string>): CountEntry[] {
  const entries: CountEntry[] = [];
  for (const item of items) {
    const raw = inputs[item.ingredient_id];
    if (raw === undefined) continue;
    const qty = parseQtyInput(raw);
    if (qty === null) continue;
    if (item.track && item.qty === qty) continue;
    entries.push({ ingredient_id: item.ingredient_id, qty });
  }
  return entries;
}

// ─── Ficha técnica ────────────────────────────────────────────────────────────

export type FichaScope = { key: string; variantId: string | null; label: string; lines: RecipeLine[] };

/**
 * A ficha de um produto por "âmbito": "Todas as variantes" (a linha comum, o
 * pão e o queijo) e uma por variante (o que muda: a carne). Variantes sem
 * linhas próprias aparecem na mesma — é aí que se acrescenta.
 */
export function fichaScopes(productId: string, recipes: RecipeLine[], variants: Variant[]): FichaScope[] {
  const own = recipes.filter((line) => line.menu_item_id === productId);
  const productVariants = variants
    .filter((variant) => variant.menu_item_id === productId)
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));

  const scopes: FichaScope[] = [
    {
      key: 'base',
      variantId: null,
      label: productVariants.length > 0 ? 'Todas as variantes' : 'Cada unidade',
      lines: own.filter((line) => line.variant_id === null),
    },
  ];
  for (const variant of productVariants) {
    scopes.push({
      key: variant.id,
      variantId: variant.id,
      label: variant.name,
      lines: own.filter((line) => line.variant_id === variant.id),
    });
  }
  return scopes;
}

/** O que UMA unidade de (produto, variante) gasta: a linha comum mais a da variante. */
export function unitNeeds(
  productId: string,
  variantId: string | null,
  recipes: RecipeLine[],
): Map<string, number> {
  const needs = new Map<string, number>();
  for (const line of recipes) {
    if (line.menu_item_id !== productId) continue;
    if (line.variant_id !== null && line.variant_id !== variantId) continue;
    needs.set(line.ingredient_id, (needs.get(line.ingredient_id) ?? 0) + line.qty);
  }
  return needs;
}

/**
 * Quantas unidades a loja consegue fazer com o que está contado. `null` quando
 * nenhum item da ficha é contado (não há número honesto para mostrar).
 */
export function makeableUnits(
  productId: string,
  variantId: string | null,
  recipes: RecipeLine[],
  stock: Pick<StockItem, 'ingredient_id' | 'track' | 'qty'>[],
): number | null {
  const byId = new Map(stock.map((item) => [item.ingredient_id, item]));
  let result: number | null = null;
  for (const [ingredientId, need] of unitNeeds(productId, variantId, recipes)) {
    const item = byId.get(ingredientId);
    if (!item?.track || need <= 0) continue;
    const units = Math.max(0, Math.floor(item.qty / need));
    result = result === null ? units : Math.min(result, units);
  }
  return result;
}

export function fichaCost(productId: string, variantId: string | null, recipes: RecipeLine[]): number {
  return recipes
    .filter(
      (line) =>
        line.menu_item_id === productId && (line.variant_id === null || line.variant_id === variantId),
    )
    .reduce((total, line) => total + line.cost_cents, 0);
}

/** "2× Carne RAW · 1× Queijo" — o resumo que cabe num cartão. */
export function fichaChips(productId: string, recipes: RecipeLine[]): string[] {
  const chips: string[] = [];
  for (const line of recipes) {
    if (line.menu_item_id !== productId) continue;
    const prefix = line.variant_name ? `${line.variant_name}: ` : '';
    chips.push(`${prefix}${line.qty}× ${line.ingredient_name}`);
  }
  return chips;
}

export function productsWithoutRecipe(products: Product[], recipes: RecipeLine[]): Product[] {
  const withRecipe = new Set(recipes.map((line) => line.menu_item_id));
  return products.filter((product) => !withRecipe.has(product.id));
}

// ─── "Usado em" (a ficha vista do lado do item) ───────────────────────────────

export type Usage = {
  productId: string;
  productName: string;
  photoUrl: string | null;
  lines: { variantName: string | null; qty: number }[];
};

export function usagesOf(ingredientId: string, recipes: RecipeLine[], products: Product[]): Usage[] {
  const byProduct = new Map<string, Usage>();
  for (const line of recipes) {
    if (line.ingredient_id !== ingredientId) continue;
    const product = products.find((entry) => entry.id === line.menu_item_id);
    const usage = byProduct.get(line.menu_item_id) ?? {
      productId: line.menu_item_id,
      productName: line.item_name,
      photoUrl: product?.photo_url ?? null,
      lines: [],
    };
    usage.lines.push({ variantName: line.variant_name, qty: line.qty });
    byProduct.set(line.menu_item_id, usage);
  }
  return [...byProduct.values()];
}

// ─── Extras ───────────────────────────────────────────────────────────────────

export type AddonGroup = {
  key: string;
  name: string;
  priceCents: number;
  photoUrl: string | null;
  addonIds: string[];
  productNames: string[];
  /** O item que gastam; `'misto'` quando produtos diferentes gastam coisas diferentes. */
  ingredientId: string | null | 'misto';
  ingredientQty: number;
};

/**
 * O mesmo extra repete-se em cada produto ("Macon" em seis burgers). Junta-se
 * por nome e preço: o Macon do burger (50 MT) e o da pizza (100 MT) são
 * porções diferentes e ficam em grupos diferentes.
 */
export function addonGroups(addons: Addon[], products: Product[]): AddonGroup[] {
  const groups = new Map<string, AddonGroup>();
  for (const addon of addons) {
    if (!addon.active) continue;
    const key = `${normalize(addon.name)}|${addon.price_cents}`;
    const productName = products.find((product) => product.id === addon.menu_item_id)?.name ?? '';
    const group = groups.get(key);
    if (!group) {
      groups.set(key, {
        key,
        name: addon.name,
        priceCents: addon.price_cents,
        photoUrl: addon.photo_url,
        addonIds: [addon.id],
        productNames: productName ? [productName] : [],
        ingredientId: addon.ingredient_id,
        ingredientQty: addon.ingredient_qty,
      });
      continue;
    }
    group.addonIds.push(addon.id);
    if (productName) group.productNames.push(productName);
    group.photoUrl = group.photoUrl ?? addon.photo_url;
    if (group.ingredientId !== addon.ingredient_id || group.ingredientQty !== addon.ingredient_qty) {
      group.ingredientId = 'misto';
    }
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name) || a.priceCents - b.priceCents);
}

// ─── Mensagens de erro da BD em português ─────────────────────────────────────

export function stockErrorMessage(message: string): string {
  if (message.includes('recipe_access_denied')) return 'Só o dono mexe na ficha técnica, no custo e na foto.';
  if (message.includes('stock_access_denied') || message.includes('store_access_denied')) {
    return 'Não tens acesso a esta loja.';
  }
  if (message.includes('ingredient_not_tracked')) return 'Conta primeiro este item — a contagem é que liga o controlo.';
  if (message.includes('insufficient_stock')) return 'A perda é maior do que o que o sistema tem. Faz antes uma contagem.';
  if (message.includes('invalid_counts')) return 'Há uma quantidade inválida na contagem (só números inteiros, sem sinal).';
  if (message.includes('invalid_photo_url')) return 'Essa foto não é válida.';
  if (message.includes('variant_not_in_item')) return 'Essa variante é de outro produto.';
  if (message.includes('invalid_recipe_qty')) return 'A quantidade tem de ser um número inteiro maior que zero.';
  if (message.includes('duplicate key') || message.includes('ingredients_name_key')) {
    return 'Já existe um item com esse nome.';
  }
  return `Não foi possível guardar: ${message}`;
}
