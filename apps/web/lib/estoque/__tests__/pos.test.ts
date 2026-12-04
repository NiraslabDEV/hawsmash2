import { describe, expect, it } from 'vitest';

import { entradaErrorMessage, faltasNoSite, itensEmFalta, listaCurta, produtosForaDoSite, referenciaDoEstoque } from '../pos';

// O cardápio do balcão de Maputo a 4 Dez, 18:51: o pão a −1 e a batata a −9.
const menu = [
  {
    items: [
      { name: 'Classic Smash', ingredient_short: ['Pao de Brioche'], variants: [{ name: 'HAW' }, { name: 'WAGYU' }] },
      { name: 'Double Smash', ingredient_short: ['Pao de Brioche'] },
      { name: 'HAW’SMASHROOM', ingredient_short: ['Pao de Brioche', 'Batata (saquinho)'] },
    ],
  },
  { items: [{ name: 'Batata Frita', ingredient_short: ['Batata (saquinho)'] }] },
  {
    items: [
      { name: 'Signature', variants: [{ name: 'HAW', ingredient_short: ['Carne RAW'] }, { name: 'WAGYU' }] },
      { name: 'Coca-Cola' },
    ],
  },
];

describe('o que o site esconde por falta de estoque', () => {
  it('lista o produto inteiro ou só a variante que caiu', () => {
    expect(produtosForaDoSite(menu)).toEqual([
      { nome: 'Classic Smash', falta: ['Pao de Brioche'] },
      { nome: 'Double Smash', falta: ['Pao de Brioche'] },
      { nome: 'HAW’SMASHROOM', falta: ['Pao de Brioche', 'Batata (saquinho)'] },
      { nome: 'Batata Frita', falta: ['Batata (saquinho)'] },
      { nome: 'Signature · HAW', falta: ['Carne RAW'] },
    ]);
  });

  it('agrupa por item em falta, o que mais tira do site primeiro', () => {
    expect(faltasNoSite(menu)).toEqual([
      { item: 'Pao de Brioche', produtos: ['Classic Smash', 'Double Smash', 'HAW’SMASHROOM'] },
      { item: 'Batata (saquinho)', produtos: ['HAW’SMASHROOM', 'Batata Frita'] },
      { item: 'Carne RAW', produtos: ['Signature · HAW'] },
    ]);
    expect(itensEmFalta(menu)).toEqual(['Pao de Brioche', 'Batata (saquinho)', 'Carne RAW']);
  });

  it('sem nada em falta, nada a dizer', () => {
    expect(faltasNoSite([{ items: [{ name: 'Coca-Cola', ingredient_short: [] }] }])).toEqual([]);
  });

  it('a lista cabe numa linha', () => {
    expect(listaCurta(['A'])).toBe('A');
    expect(listaCurta(['A', 'B'])).toBe('A e B');
    expect(listaCurta(['A', 'B', 'C'])).toBe('A, B e C');
    expect(listaCurta(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C e mais 2');
  });
});

describe('erros da entrada no POS', () => {
  it('diz em português o que se passou', () => {
    expect(entradaErrorMessage('store_access_denied')).toBe('Não tens acesso a esta loja.');
    expect(entradaErrorMessage('stock_count_denied')).toBe('Este perfil não dá entrada de mercadoria.');
    expect(entradaErrorMessage('ingredient_not_tracked')).toContain('deixou de ser contado');
    expect(entradaErrorMessage('TypeError: Failed to fetch')).toContain('Sem ligação');
  });
});

describe('o e-mail ao dono depois de guardar', () => {
  it('leva a contagem (caixa ou painel) ou a entrada; sem referência, nada', () => {
    expect(referenciaDoEstoque({ count_id: 'c1', kind: 'spot', counted: 3 })).toEqual({ countId: 'c1' });
    expect(referenciaDoEstoque({ store_id: 's', counted: 2, changed: 1, count_id: 'c2' })).toEqual({ countId: 'c2' });
    expect(referenciaDoEstoque({ receipt_id: 'r1', received: 1 })).toEqual({ receiptId: 'r1' });
    expect(referenciaDoEstoque({ counted: 2, changed: 1 })).toBeNull();
    expect(referenciaDoEstoque(null)).toBeNull();
  });
});
