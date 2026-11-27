import { describe, expect, it } from 'vitest';

import {
  historyFromRows,
  historyStatusLabel,
  isOrderOpen,
  mergeIntoCart,
  reorderLines,
  reorderNotice,
  type HistoryOrder,
  type ReorderMenuItem,
} from '../order-history';

const menu: ReorderMenuItem[] = [
  {
    id: 'smash',
    name: 'Smash Duplo',
    variants: [
      { id: 'v-simples', name: 'Simples' },
      { id: 'v-menu', name: 'Menu' },
    ],
    addons: [
      { id: 'a-bacon', name: 'Bacon' },
      { id: 'a-ovo', name: 'Ovo' },
    ],
  },
  { id: 'cola', name: 'Coca-Cola' },
  { id: 'esgotado', name: 'Milkshake', available: false },
];

const order = (items: HistoryOrder['items']): HistoryOrder => ({
  id: 'o1',
  number: 'MPT-0042',
  createdAt: '2026-11-20T18:00:00Z',
  status: 'delivered',
  totalCents: 90000,
  fulfillment: 'delivery',
  storeSlug: 'maputo',
  storeName: 'Maputo',
  items,
});

describe('historyFromRows', () => {
  it('junta os itens ao pedido e lê os extras pelo nome', () => {
    const out = historyFromRows(
      [{ id: 'o1', order_number: 'MPT-1', created_at: 'x', status: 'paid', total_cents: 5000, fulfillment_type: 'pickup', stores: { slug: 'maputo', short_name: 'Maputo' } }],
      [
        { order_id: 'o1', menu_item_id: 'smash', name_snapshot: 'Smash Duplo', qty: 2, variant_name_snapshot: 'Menu', addons: [{ name: 'Bacon', price_cents: 3000 }], notes: ' sem cebola ' },
        { order_id: 'outro', menu_item_id: 'cola', name_snapshot: 'Coca-Cola', qty: 1, variant_name_snapshot: null, addons: null, notes: null },
      ],
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ number: 'MPT-1', storeSlug: 'maputo', fulfillment: 'pickup', totalCents: 5000 });
    expect(out[0].items).toEqual([
      { menuItemId: 'smash', name: 'Smash Duplo', qty: 2, variant: 'Menu', addons: ['Bacon'], notes: 'sem cebola' },
    ]);
  });

  it('pedido sem loja nem itens não rebenta', () => {
    const [o] = historyFromRows(
      [{ id: 'o2', order_number: null, created_at: 'x', status: 'zzz', total_cents: null, fulfillment_type: null, stores: null }],
      [],
    );
    expect(o).toMatchObject({ number: '', storeSlug: null, totalCents: 0, items: [] });
  });
});

describe('reorderLines — o carrinho de hoje com as escolhas de antes', () => {
  it('tamanho e extras voltam pelo nome, com a observação', () => {
    const r = reorderLines(
      order([{ menuItemId: 'smash', name: 'Smash Duplo', qty: 2, variant: 'menu', addons: ['Bacon', 'Ovo'], notes: 'sem cebola' }]),
      menu,
    );
    expect(r.lines).toEqual([
      { menuItemId: 'smash', qty: 2, variantId: 'v-menu', addonIds: ['a-bacon', 'a-ovo'], notes: 'sem cebola' },
    ]);
    expect(r.missing).toEqual([]);
    expect(r.changed).toEqual([]);
  });

  it('o que saiu do cardápio ou está esgotado fica de fora e é dito', () => {
    const r = reorderLines(
      order([
        { menuItemId: 'cola', name: 'Coca-Cola', qty: 1, variant: null, addons: [], notes: null },
        { menuItemId: 'esgotado', name: 'Milkshake', qty: 1, variant: null, addons: [], notes: null },
        { menuItemId: null, name: 'Produto apagado', qty: 1, variant: null, addons: [], notes: null },
        { menuItemId: 'smash', name: 'Smash Duplo', qty: 1, variant: 'Gigante', addons: [], notes: null },
      ]),
      menu,
    );
    expect(r.lines).toEqual([{ menuItemId: 'cola', qty: 1 }]);
    expect(r.missing).toEqual(['Milkshake', 'Produto apagado', 'Smash Duplo (Gigante)']);
    expect(reorderNotice(r)).toMatch(/^Sem Milkshake, Produto apagado/);
  });

  it('extra que deixou de existir: o lanche volta sem ele, e o cliente sabe', () => {
    const r = reorderLines(
      order([{ menuItemId: 'smash', name: 'Smash Duplo', qty: 1, variant: 'Simples', addons: ['Cheddar', 'Bacon'], notes: null }]),
      menu,
    );
    expect(r.lines[0].addonIds).toEqual(['a-bacon']);
    expect(r.changed).toEqual(['Smash Duplo']);
    expect(reorderNotice(r)).toMatch(/extra/);
  });

  it('produto que ganhou tamanhos depois do pedido vai com o primeiro à venda', () => {
    const r = reorderLines(
      order([{ menuItemId: 'smash', name: 'Smash Duplo', qty: 1, variant: null, addons: [], notes: null }]),
      menu,
    );
    expect(r.lines[0].variantId).toBe('v-simples');
  });

  it('tudo igual: sem recado', () => {
    expect(reorderNotice({ missing: [], changed: [] })).toBeNull();
  });
});

describe('mergeIntoCart', () => {
  it('a mesma escolha soma; uma escolha diferente é outra linha', () => {
    const out = mergeIntoCart(
      [{ menuItemId: 'cola', qty: 1 }, { menuItemId: 'smash', qty: 1, variantId: 'v-menu', notes: 'sem molho' }],
      [{ menuItemId: 'cola', qty: 2 }, { menuItemId: 'smash', qty: 1, variantId: 'v-menu' }],
    );
    expect(out).toEqual([
      { menuItemId: 'cola', qty: 3 },
      { menuItemId: 'smash', qty: 1, variantId: 'v-menu', notes: 'sem molho' },
      { menuItemId: 'smash', qty: 1, variantId: 'v-menu' },
    ]);
  });
});

describe('estado', () => {
  it('rótulos e "ainda a andar"', () => {
    expect(historyStatusLabel('delivered')).toBe('Entregue');
    expect(historyStatusLabel('desconhecido')).toBe('Em curso');
    expect(isOrderOpen('in_preparation')).toBe(true);
    expect(isOrderOpen('delivered')).toBe(false);
  });
});
