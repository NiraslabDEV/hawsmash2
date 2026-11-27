/**
 * "Os meus pedidos" e "Repetir pedido" no site.
 *
 * O histórico vem do servidor pela conta do dispositivo (cookie httpOnly,
 * ADR 0003): quem não tem a sessão não vê nada, e saber o telefone de alguém
 * não basta para ler os pedidos dessa pessoa.
 *
 * Repetir não copia preços. Só reconstrói as escolhas (produto, tamanho,
 * extras, observação) contra o cardápio de HOJE da loja; o carrinho mostra o
 * preço actual e o `create_order` recalcula tudo (regra 2). O que saiu do
 * cardápio ou está esgotado fica de fora e é dito ao cliente.
 */
import type { CartLine } from '@/utils/useCart';

/** Uma linha de `order_items` como a rota a lê. */
export interface HistoryItemRow {
  order_id: string;
  menu_item_id: string | null;
  name_snapshot: string | null;
  qty: number | null;
  variant_name_snapshot: string | null;
  addons: unknown;
  notes: string | null;
}

/** Um pedido de `orders` como a rota o lê (com a loja junta). */
export interface HistoryOrderRow {
  id: string;
  order_number: string | null;
  created_at: string;
  status: string;
  total_cents: number | null;
  fulfillment_type: string | null;
  stores: { slug: string | null; short_name: string | null } | null;
}

export interface HistoryItem {
  menuItemId: string | null;
  name: string;
  qty: number;
  variant: string | null;
  addons: string[];
  notes: string | null;
}

export interface HistoryOrder {
  id: string;
  number: string;
  createdAt: string;
  status: string;
  totalCents: number;
  fulfillment: string;
  storeSlug: string | null;
  storeName: string | null;
  items: HistoryItem[];
}

/** Quantos pedidos se mostram. Chega para "o do costume" sem pesar a página. */
export const HISTORY_LIMIT = 15;

const addonNames = (raw: unknown): string[] =>
  (Array.isArray(raw) ? raw : [])
    .map((a) => (a && typeof a === 'object' && typeof (a as { name?: unknown }).name === 'string'
      ? (a as { name: string }).name.trim()
      : ''))
    .filter(Boolean);

export function historyFromRows(orders: HistoryOrderRow[], items: HistoryItemRow[]): HistoryOrder[] {
  const byOrder = new Map<string, HistoryItem[]>();
  for (const row of items) {
    const list = byOrder.get(row.order_id) ?? [];
    list.push({
      menuItemId: row.menu_item_id,
      name: row.name_snapshot?.trim() || 'Produto',
      qty: Math.max(1, Number(row.qty) || 1),
      variant: row.variant_name_snapshot?.trim() || null,
      addons: addonNames(row.addons),
      notes: row.notes?.trim() || null,
    });
    byOrder.set(row.order_id, list);
  }
  return orders.map((o) => ({
    id: o.id,
    number: o.order_number ?? '',
    createdAt: o.created_at,
    status: o.status,
    totalCents: Number(o.total_cents) || 0,
    fulfillment: o.fulfillment_type ?? 'delivery',
    storeSlug: o.stores?.slug ?? null,
    storeName: o.stores?.short_name ?? null,
    items: byOrder.get(o.id) ?? [],
  }));
}

/** Como o cliente lê o estado do pedido (o mesmo texto do acompanhamento). */
const STATUS_LABEL: Record<string, string> = {
  awaiting_approval: 'Aguarda aprovação',
  approved: 'Aprovado',
  awaiting_payment: 'Aguarda pagamento',
  paid: 'Pago',
  payment_failed: 'Pagamento falhou',
  in_preparation: 'Na chapa',
  ready: 'Pronto',
  delivered: 'Entregue',
  cancelled: 'Cancelado',
};

export const historyStatusLabel = (status: string) => STATUS_LABEL[status] ?? 'Em curso';

/** O pedido ainda está a andar — o cartão leva ao acompanhamento. */
export const isOrderOpen = (status: string) =>
  !['delivered', 'cancelled', 'payment_failed'].includes(status);

/** O mínimo do cardápio que repetir precisa (a forma de `get_menu`). */
export interface ReorderMenuItem {
  id: string;
  name: string;
  available?: boolean;
  variants?: { id: string; name: string; available?: boolean; is_default?: boolean }[];
  addons?: { id: string; name: string }[];
}

export interface ReorderResult {
  lines: CartLine[];
  /** Produtos que não voltaram ao carrinho (saíram do cardápio ou esgotados). */
  missing: string[];
  /** Produtos que voltaram, mas sem algum extra que já não existe. */
  changed: string[];
}

const same = (a: string, b: string) => a.trim().toLocaleLowerCase('pt') === b.trim().toLocaleLowerCase('pt');

/**
 * As linhas do carrinho para repetir `order`, contra o cardápio actual.
 * O pedido guardou o tamanho e os extras pelo NOME (o que o talão imprime);
 * aqui volta-se ao id pelo nome, dentro do mesmo produto.
 */
export function reorderLines(order: Pick<HistoryOrder, 'items'>, menu: ReorderMenuItem[]): ReorderResult {
  const byId = new Map(menu.map((m) => [m.id, m]));
  const lines: CartLine[] = [];
  const missing: string[] = [];
  const changed: string[] = [];

  for (const it of order.items) {
    const item = it.menuItemId ? byId.get(it.menuItemId) : undefined;
    if (!item || item.available === false) {
      missing.push(it.name);
      continue;
    }

    let variantId: string | undefined;
    const variants = item.variants ?? [];
    if (it.variant) {
      const v = variants.find((x) => same(x.name, it.variant!));
      if (!v || v.available === false) {
        missing.push(`${it.name} (${it.variant})`);
        continue;
      }
      variantId = v.id;
    } else if (variants.length > 0) {
      // O produto ganhou tamanhos depois: o carrinho e o create_order pedem
      // um. Vai o de origem do cardápio, ou o primeiro que estiver à venda.
      const forSale = variants.filter((x) => x.available !== false);
      const v = forSale.find((x) => x.is_default) ?? forSale[0];
      if (!v) {
        missing.push(it.name);
        continue;
      }
      variantId = v.id;
    }

    const addonIds: string[] = [];
    let lostAddon = false;
    for (const name of it.addons) {
      const a = (item.addons ?? []).find((x) => same(x.name, name));
      if (a) addonIds.push(a.id);
      else lostAddon = true;
    }
    if (lostAddon) changed.push(item.name);

    lines.push({
      menuItemId: item.id,
      qty: it.qty,
      ...(variantId ? { variantId } : {}),
      ...(addonIds.length ? { addonIds } : {}),
      ...(it.notes ? { notes: it.notes.slice(0, 200) } : {}),
    });
  }

  return { lines, missing, changed };
}

/** O que o cliente lê depois de repetir, quando nem tudo voltou igual. */
export function reorderNotice(result: Pick<ReorderResult, 'missing' | 'changed'>): string | null {
  const parts: string[] = [];
  if (result.missing.length) parts.push(`Sem ${result.missing.join(', ')}: não está disponível agora.`);
  if (result.changed.length) parts.push(`${result.changed.join(', ')} sem algum extra que já não existe.`);
  return parts.length ? parts.join(' ') : null;
}

/** Junta as linhas repetidas ao carrinho que já existe (mesma loja). */
export function mergeIntoCart(current: CartLine[], incoming: CartLine[]): CartLine[] {
  const key = (l: CartLine) =>
    [l.menuItemId, l.variantId ?? '', (l.addonIds ?? []).slice().sort().join(','), l.notes ?? ''].join('|');
  const out = current.map((l) => ({ ...l }));
  for (const line of incoming) {
    const twin = out.find((l) => !l.modifiers?.length && key(l) === key(line));
    if (twin) twin.qty += line.qty;
    else out.push({ ...line });
  }
  return out;
}

/** Recado de uma página para a montra: "abre o carrinho e diz isto". */
export const REORDER_NOTICE_KEY = 'hs_reorder_notice';
