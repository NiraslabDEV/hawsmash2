import { describe, expect, it } from 'vitest';

import type { StockItem } from '../model';
import {
  entradaResumo,
  lancarEntries,
  lancarErrorMessage,
  lancarItems,
  lancarPreview,
  quickAdd,
  receiveEntries,
} from '../lancar';

function item(id: string, over: Partial<StockItem> = {}): StockItem {
  return {
    ingredient_id: id,
    name: id,
    unit: 'un',
    cost_cents: 1000,
    active: true,
    sort: 1,
    photo_url: null,
    group_name: 'Carnes',
    track: true,
    qty: 10,
    low_qty: 0,
    value_cents: 10000,
    level: 'ok',
    negative: false,
    recipe_uses: 1,
    addon_uses: 0,
    ...over,
  };
}

const items = [
  item('carne', { qty: -2 }),
  item('pao', { qty: 10 }),
  item('coca', { track: false, qty: 0 }),
  item('velho', { active: false }),
];

describe('lançar no painel', () => {
  it('a entrada mostra só o que é contado; a contagem mostra todos os activos', () => {
    expect(lancarItems(items, 'entrada').map((row) => row.ingredient_id)).toEqual(['carne', 'pao']);
    expect(lancarItems(items, 'contagem').map((row) => row.ingredient_id)).toEqual(['carne', 'pao', 'coca']);
  });

  it('os atalhos somam ao que está escrito', () => {
    expect(quickAdd('', 50)).toBe('50');
    expect(quickAdd('12', 10)).toBe('22');
    expect(quickAdd('999990', 50)).toBe('999999');
  });

  it('a entrada envia só números maiores que zero de itens contados', () => {
    expect(receiveEntries(items, { carne: '50', pao: '0', coca: '24', velho: '3' })).toEqual([
      { ingredient_id: 'carne', qty: 50 },
    ]);
  });

  it('a contagem envia o que muda e o que passa a ser contado', () => {
    expect(lancarEntries(items, { carne: '5', pao: '10', coca: '0' }, 'contagem')).toEqual([
      { ingredient_id: 'carne', qty: 5 },
      { ingredient_id: 'coca', qty: 0 },
    ]);
  });

  it('mostra quanto fica: a entrada soma, a contagem substitui', () => {
    expect(lancarPreview({ qty: -2, track: true }, '50', 'entrada')).toEqual({ after: 48, difference: null });
    expect(lancarPreview({ qty: 10, track: true }, '8', 'contagem')).toEqual({ after: 8, difference: -2 });
    expect(lancarPreview({ qty: 0, track: false }, '8', 'contagem')).toEqual({ after: 8, difference: null });
    expect(lancarPreview({ qty: 10, track: true }, '', 'entrada')).toEqual({ after: null, difference: null });
  });

  it('o rodapé e as mensagens falam como quem usa', () => {
    expect(entradaResumo([])).toContain('Toca num cartão');
    expect(entradaResumo([{ ingredient_id: 'a', qty: 50 }, { ingredient_id: 'b', qty: 24 }])).toBe('2 itens · 74 a entrar');
    expect(lancarErrorMessage('ingredient_not_tracked')).toContain('Conta-o primeiro');
    expect(lancarErrorMessage('stock_access_denied')).toContain('dono e o gerente');
  });
});
