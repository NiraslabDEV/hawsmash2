import { describe, expect, it } from 'vitest';

import { posItemAvailability, type PosMenuItem } from '../offline-store';

const item = (overrides: Partial<PosMenuItem> = {}): PosMenuItem => ({
  id: 'classic',
  name: 'Classic Smash',
  description: null,
  price_cents: 30000,
  station: 'kitchen',
  ...overrides,
});

describe('disponibilidade do item no POS', () => {
  it('deixa vender o item sem controlo de stock', () => {
    expect(posItemAvailability(item({ available: true }))).toEqual({
      sellable: true,
      badge: null,
    });
  });

  it('bloqueia o item marcado como indisponível pela loja', () => {
    expect(posItemAvailability(item({ available: false }))).toEqual({
      sellable: false,
      badge: 'ESGOTADO',
    });
  });

  it('bloqueia o item com stock a zero mesmo que a loja o mantenha activo', () => {
    expect(
      posItemAvailability(item({ available: true, track_stock: true, stock_qty: 0 })),
    ).toEqual({ sellable: false, badge: 'ESGOTADO' });
  });

  it('mostra quantas unidades restam quando a loja controla o stock', () => {
    expect(
      posItemAvailability(item({ available: true, track_stock: true, stock_qty: 3 })),
    ).toEqual({ sellable: true, badge: 'Restam 3' });
  });
});

describe('estoque único (1144): a contagem avisa, não bloqueia', () => {
  it('produto sem item contado continua à venda, com aviso do que falta', () => {
    expect(
      posItemAvailability(item({ available: true, ingredient_short: ['Carne RAW'] })),
    ).toEqual({ sellable: true, badge: 'Estoque 0 · Carne RAW' });
  });

  it('com várias faltas mostra a primeira e quantas mais', () => {
    expect(
      posItemAvailability(item({ available: true, ingredient_short: ['Carne RAW', 'Pão de brioche'] })),
    ).toEqual({ sellable: true, badge: 'Estoque 0 · Carne RAW +1' });
  });

  it('o esgotado marcado pela loja continua a mandar', () => {
    expect(
      posItemAvailability(item({ available: false, ingredient_short: ['Carne RAW'] })),
    ).toEqual({ sellable: false, badge: 'ESGOTADO' });
  });
});
