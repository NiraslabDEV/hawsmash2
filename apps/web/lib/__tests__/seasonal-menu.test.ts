import { describe, expect, it } from 'vitest';
import { seasonalForStore, decorateSeasonalMenu } from '../seasonal-menu';

const campaign = { itemId: 'item-1', storeSlug: 'store-a', previewAt: '2026-11-30T00:00:00+02:00', startsAt: '2026-12-01T00:00:00+02:00', endsAt: '2027-01-01T00:00:00+02:00', title: 'Edição mensal', badge: 'Só este mês', includes: 'Combo completo' };
const item = { id: 'item-1', category_id: 'cat-1', name: 'Combo', price_cents: 75000, photo_url: '/photo.png', description: 'Ingredientes', available: false };

describe('montra sazonal por loja', () => {
  it('não revela o exclusivo noutra loja nem fora do período', () => {
    expect(seasonalForStore([campaign], 'store-b', Date.parse(campaign.previewAt))).toBeNull();
    expect(seasonalForStore([campaign], 'store-a', Date.parse(campaign.previewAt) - 1)).toBeNull();
    expect(seasonalForStore([campaign], 'store-a', Date.parse(campaign.endsAt))).toBeNull();
  });
  it('mostra antecipação sem autorizar venda mesmo se a BD estiver disponível', () => {
    const result = decorateSeasonalMenu([], { ...item, available: true }, 'Especial', campaign, Date.parse(campaign.startsAt) - 1);
    expect(result[0].items[0].available).toBe(false);
    expect(result[0].items[0].seasonal?.state).toBe('upcoming');
    expect(result[0].items[0].price_cents).toBe(75000);
  });
  it('no lançamento só permite comprar quando o menu da loja permite', () => {
    const menu = [{ id: 'cat-1', name: 'Especial', items: [{ ...item, available: true }] }];
    expect(decorateSeasonalMenu(menu, item, 'Especial', campaign, Date.parse(campaign.startsAt))[0].items[0].available).toBe(true);
    expect(decorateSeasonalMenu([], item, 'Especial', campaign, Date.parse(campaign.startsAt))[0].items[0].available).toBe(false);
  });
  it('preserva os preços e as fotos das opções do cardápio efetivo da loja', () => {
    const variants = [
      { id: 'solo', name: 'Lanche', price_cents: 60000, photo_url: '/lanche.png', is_default: true },
      { id: 'combo', name: 'Combo', price_cents: 75000, photo_url: '/combo.png' },
    ];
    const menu = [{ id: 'cat-1', name: 'Especial', items: [{ ...item, available: true, variants }] }];
    const result = decorateSeasonalMenu(menu, item, 'Especial', campaign, Date.parse(campaign.startsAt));
    expect(result[0].items[0].variants).toEqual(variants);
  });
  it('ignora configuração inválida e não repete o produto', () => {
    expect(seasonalForStore([{ ...campaign, endsAt: 'invalid' }], 'store-a', Date.now())).toBeNull();
    const menu = [{ id: 'cat-1', name: 'Especial', items: [item] }];
    expect(decorateSeasonalMenu(menu, item, 'Especial', campaign, Date.parse(campaign.startsAt))[0].items).toHaveLength(1);
  });
});
