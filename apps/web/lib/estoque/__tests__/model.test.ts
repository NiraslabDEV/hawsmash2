import { describe, expect, it } from 'vitest';

import {
  addonGroups,
  countEntries,
  fichaChips,
  fichaCost,
  fichaScopes,
  filterItems,
  formatQty,
  groupNames,
  makeableUnits,
  notaDoMovimento,
  parseQtyInput,
  semNivelDeAviso,
  productsWithoutRecipe,
  stockErrorMessage,
  stockState,
  summarize,
  unitLabel,
  usagesOf,
  type Addon,
  type Product,
  type RecipeLine,
  type StockItem,
  type Variant,
} from '../model';

function item(over: Partial<StockItem> = {}): StockItem {
  return {
    ingredient_id: 'raw',
    name: 'Carne RAW',
    unit: 'un',
    cost_cents: 7500,
    active: true,
    sort: 1,
    photo_url: null,
    group_name: 'Carnes',
    track: true,
    qty: 10,
    low_qty: 5,
    value_cents: 75000,
    level: 'ok',
    negative: false,
    recipe_uses: 3,
    addon_uses: 0,
    ...over,
  };
}

function line(over: Partial<RecipeLine>): RecipeLine {
  return {
    recipe_item_id: Math.random().toString(16),
    menu_item_id: 'double',
    item_name: 'Double Smash',
    variant_id: null,
    variant_name: null,
    ingredient_id: 'queijo',
    ingredient_name: 'Queijo',
    unit: 'un',
    qty: 1,
    cost_cents: 2000,
    ...over,
  };
}

const variants: Variant[] = [
  { id: 'wagyu', menu_item_id: 'double', name: 'WAGYU', price_cents: 50000, photo_url: null, sort: 2 },
  { id: 'haw', menu_item_id: 'double', name: 'HAW', price_cents: 40000, photo_url: null, sort: 1 },
];

const doubleRecipe: RecipeLine[] = [
  line({ ingredient_id: 'queijo', ingredient_name: 'Queijo', qty: 1, cost_cents: 2000 }),
  line({ ingredient_id: 'pao', ingredient_name: 'Pão', qty: 1, cost_cents: 5000 }),
  line({ variant_id: 'haw', variant_name: 'HAW', ingredient_id: 'raw', ingredient_name: 'Carne RAW', qty: 2, cost_cents: 15000 }),
  line({ variant_id: 'wagyu', variant_name: 'WAGYU', ingredient_id: 'wagyu', ingredient_name: 'Carne WAGYU', qty: 2, cost_cents: 20000 }),
];

describe('estado do cartão', () => {
  it('distingue não contado, negativo, esgotado, a acabar e em stock', () => {
    expect(stockState({ track: false, qty: 1000, low_qty: 0 }).state).toBe('nao_contado');
    expect(stockState({ track: true, qty: -3, low_qty: 5 })).toMatchObject({ state: 'negativo', label: 'Conta já' });
    expect(stockState({ track: true, qty: 0, low_qty: 5 }).state).toBe('esgotado');
    expect(stockState({ track: true, qty: 5, low_qty: 5 }).state).toBe('baixo');
    expect(stockState({ track: true, qty: 6, low_qty: 5 }).state).toBe('ok');
    expect(stockState({ track: true, qty: 1, low_qty: 0 }).state).toBe('ok');
  });

  it('escreve a quantidade e a unidade como se lê', () => {
    expect(formatQty(-3)).toBe('−3');
    expect(formatQty(12)).toBe('12');
    expect(unitLabel('un', 1)).toBe('unidade');
    expect(unitLabel('un', -1)).toBe('unidade');
    expect(unitLabel('un', 80)).toBe('unidades');
    expect(unitLabel('g', 500)).toBe('g');
  });

  it('não repete "Entrada" na nota de uma entrada de mercadoria', () => {
    expect(notaDoMovimento('receive', 'Entrada · Entrega do fornecedor')).toBe('Entrega do fornecedor');
    expect(notaDoMovimento('receive', 'Entrada de mercadoria')).toBeNull();
    expect(notaDoMovimento('receive', 'Padaria')).toBe('Padaria');
    expect(notaDoMovimento('waste', 'Entrada · não mexe')).toBe('Entrada · não mexe');
    expect(notaDoMovimento('manual', '  ')).toBeNull();
    expect(notaDoMovimento('sale', null)).toBeNull();
  });
});

describe('procura, grupos e resumo', () => {
  const items = [
    item({ ingredient_id: 'raw', name: 'Carne RAW', qty: -2 }),
    item({ ingredient_id: 'pao', name: 'Pão de brioche', group_name: 'Pão e queijo', qty: 3, low_qty: 10 }),
    item({ ingredient_id: 'coca', name: 'Coca-Cola · Zero', group_name: null, track: false, qty: 0 }),
    item({ ingredient_id: 'velho', name: 'Bacon', active: false }),
  ];

  it('procura sem acentos e esconde o inactivo', () => {
    expect(filterItems(items, { search: 'pao' }).map((row) => row.ingredient_id)).toEqual(['pao']);
    expect(filterItems(items, {}).map((row) => row.ingredient_id)).not.toContain('velho');
  });

  it('filtra o que pede atenção e o que falta contar', () => {
    expect(filterItems(items, { filter: 'atencao' }).map((row) => row.ingredient_id)).toEqual(['raw', 'pao']);
    expect(filterItems(items, { filter: 'nao_contados' }).map((row) => row.ingredient_id)).toEqual(['coca']);
    expect(filterItems(items, { group: 'Outros' }).map((row) => row.ingredient_id)).toEqual(['coca']);
  });

  it('põe "Outros" no fim dos grupos', () => {
    expect(groupNames([item({ group_name: null }), item({ group_name: 'Carnes' })])).toEqual(['Carnes', 'Outros']);
  });

  it('o grupo com mais itens contados vem primeiro; empate mantém a ordem da BD', () => {
    expect(
      groupNames([
        item({ group_name: 'Acompanhamentos', track: true }),
        item({ group_name: 'Bebidas', track: false }),
        item({ group_name: 'Bebidas', track: false }),
        item({ group_name: 'Carnes', track: true }),
        item({ group_name: 'Carnes', track: true }),
        item({ group_name: null, track: true }),
        item({ group_name: 'Sobremesas', track: false }),
      ]),
    ).toEqual(['Carnes', 'Acompanhamentos', 'Bebidas', 'Sobremesas', 'Outros']);
  });

  it('o resumo conta só o activo e o valor só do que é contado', () => {
    expect(summarize(items)).toMatchObject({ total: 3, contados: 2, atencao: 2, negativos: 1, valorCents: 150000 });
  });
});

describe('contagem', () => {
  it('só aceita inteiros sem sinal', () => {
    expect(parseQtyInput('80')).toBe(80);
    expect(parseQtyInput(' 1 000 ')).toBe(1000);
    expect(parseQtyInput('')).toBeNull();
    expect(parseQtyInput('-3')).toBeNull();
    expect(parseQtyInput('2,5')).toBeNull();
  });

  it('envia o que muda e o que passa a ser contado; ignora o vazio', () => {
    const items = [
      item({ ingredient_id: 'raw', qty: 10 }),
      item({ ingredient_id: 'pao', qty: 10 }),
      item({ ingredient_id: 'coca', track: false, qty: 0 }),
      item({ ingredient_id: 'queijo', qty: 4 }),
    ];
    expect(countEntries(items, { raw: '80', pao: '10', coca: '0', queijo: '' })).toEqual([
      { ingredient_id: 'raw', qty: 80 },
      { ingredient_id: 'coca', qty: 0 },
    ]);
  });
});

describe('ficha técnica', () => {
  it('arruma por "todas as variantes" e cada variante, pela ordem do cardápio', () => {
    const scopes = fichaScopes('double', doubleRecipe, variants);
    expect(scopes.map((scope) => scope.label)).toEqual(['Todas as variantes', 'HAW', 'WAGYU']);
    expect(scopes[0].lines.map((row) => row.ingredient_id)).toEqual(['queijo', 'pao']);
    expect(scopes[1].lines.map((row) => row.ingredient_id)).toEqual(['raw']);
  });

  it('um produto sem variantes tem um âmbito só', () => {
    expect(fichaScopes('signature', [], variants).map((scope) => scope.label)).toEqual(['Cada unidade']);
  });

  it('o custo de uma variante é a linha comum mais a dela', () => {
    expect(fichaCost('double', 'haw', doubleRecipe)).toBe(2000 + 5000 + 15000);
    expect(fichaCost('double', 'wagyu', doubleRecipe)).toBe(2000 + 5000 + 20000);
  });

  it('diz quantas unidades se fazem com o que está contado', () => {
    const stock = [
      { ingredient_id: 'raw', track: true, qty: 9 },
      { ingredient_id: 'queijo', track: true, qty: 3 },
      { ingredient_id: 'pao', track: false, qty: 0 },
    ];
    // 9 carnes / 2 = 4; 3 queijos / 1 = 3 → 3. O pão não é contado: não limita.
    expect(makeableUnits('double', 'haw', doubleRecipe, stock)).toBe(3);
    expect(makeableUnits('double', 'haw', doubleRecipe, [{ ingredient_id: 'raw', track: true, qty: -4 }])).toBe(0);
    expect(makeableUnits('double', 'haw', doubleRecipe, [])).toBeNull();
  });

  it('resume a ficha em pastilhas e encontra o que não tem ficha', () => {
    expect(fichaChips('double', doubleRecipe)).toContain('HAW: 2× Carne RAW');
    const products = [
      { id: 'double', name: 'Double Smash' },
      { id: 'haw-dog', name: 'Haw Dog' },
    ] as Product[];
    expect(productsWithoutRecipe(products, doubleRecipe).map((product) => product.id)).toEqual(['haw-dog']);
  });

  it('"usado em" junta as linhas de cada produto', () => {
    const products = [{ id: 'double', name: 'Double Smash', photo_url: '/double.webp' }] as Product[];
    expect(usagesOf('raw', doubleRecipe, products)).toEqual([
      { productId: 'double', productName: 'Double Smash', photoUrl: '/double.webp', lines: [{ variantName: 'HAW', qty: 2 }] },
    ]);
  });
});

describe('extras', () => {
  const products = [
    { id: 'classic', name: 'Classic Smash' },
    { id: 'double', name: 'Double Smash' },
    { id: 'pizza', name: 'Pizza Margherita' },
  ] as Product[];

  function addon(over: Partial<Addon>): Addon {
    return {
      id: Math.random().toString(16),
      menu_item_id: 'classic',
      name: 'Macon',
      price_cents: 5000,
      photo_url: null,
      active: true,
      ingredient_id: null,
      ingredient_qty: 1,
      ...over,
    };
  }

  it('junta o mesmo extra de vários produtos e separa a porção da pizza', () => {
    const groups = addonGroups(
      [
        addon({ menu_item_id: 'classic' }),
        addon({ menu_item_id: 'double', name: 'macon ' }),
        addon({ menu_item_id: 'pizza', price_cents: 10000 }),
        addon({ menu_item_id: 'pizza', name: 'Atum', active: false }),
      ],
      products,
    );
    expect(groups.map((group) => [group.name, group.priceCents, group.addonIds.length])).toEqual([
      ['Macon', 5000, 2],
      ['Macon', 10000, 1],
    ]);
    expect(groups[0].productNames).toEqual(['Classic Smash', 'Double Smash']);
  });

  it('marca "misto" quando os produtos gastam coisas diferentes', () => {
    const [group] = addonGroups(
      [addon({ ingredient_id: 'macon', ingredient_qty: 2 }), addon({ menu_item_id: 'double', ingredient_id: null })],
      products,
    );
    expect(group.ingredientId).toBe('misto');
  });
});

describe('mensagens', () => {
  it('traduz os erros da BD para quem está a usar', () => {
    expect(stockErrorMessage('recipe_access_denied')).toContain('Só o dono');
    expect(stockErrorMessage('duplicate key value violates unique constraint "ingredients_name_key"')).toBe(
      'Já existe um item com esse nome.',
    );
    expect(stockErrorMessage('boom')).toBe('Não foi possível guardar: boom');
  });
});

describe('nível de aviso (5 Dez)', () => {
  const items = [
    item({ ingredient_id: 'raw', qty: 0, low_qty: 5 }),
    item({ ingredient_id: 'pao', name: 'Pão', qty: 30, low_qty: 0 }),
    item({ ingredient_id: 'coca', name: 'Coca', track: false, qty: 0, low_qty: 0 }),
    item({ ingredient_id: 'velho', name: 'Velho', active: false, qty: 3, low_qty: 0 }),
    item({ ingredient_id: 'neg', name: 'Batata', qty: -2, low_qty: 0 }),
  ];

  it('contado sem "Avisar quando ficar com" só avisa quando acaba', () => {
    expect(semNivelDeAviso(items[1])).toBe(true);
    expect(semNivelDeAviso(items[0])).toBe(false);
    expect(semNivelDeAviso(items[2])).toBe(false);
    expect(semNivelDeAviso(items[3])).toBe(false);
  });

  it('o filtro e o resumo contam o que falta configurar e o que acabou', () => {
    expect(filterItems(items, { filter: 'sem_aviso' }).map((row) => row.ingredient_id)).toEqual(['pao', 'neg']);
    expect(summarize(items)).toMatchObject({ acabados: 2, semAviso: 2 });
  });
});
