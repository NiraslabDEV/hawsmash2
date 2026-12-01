import type { MenuCategory, MenuItem } from '@/app/(public)/_storefront/types';

export interface SeasonalCampaign {
  itemId: string; storeSlug: string; previewAt: string; startsAt: string; endsAt: string;
  title: string; badge: string; includes: string;
}

export function seasonalForStore(value: unknown, slug: string, now: number): SeasonalCampaign | null {
  if (!Array.isArray(value)) return null;
  return value.find((c): c is SeasonalCampaign => {
    if (!c || typeof c !== 'object') return false;
    if (!['itemId', 'storeSlug', 'previewAt', 'startsAt', 'endsAt', 'title', 'badge', 'includes'].every(k => typeof c[k] === 'string')) return false;
    const preview = Date.parse(c.previewAt), start = Date.parse(c.startsAt), end = Date.parse(c.endsAt);
    return c.storeSlug === slug && preview <= start && start < end && now >= preview && now < end;
  }) ?? null;
}

export function decorateSeasonalMenu(
  categories: MenuCategory[], item: MenuItem & { category_id: string }, categoryName: string,
  campaign: SeasonalCampaign, now: number,
): MenuCategory[] {
  const existing = categories.flatMap(c => c.items).find(i => i.id === item.id);
  const upcoming = now < Date.parse(campaign.startsAt);
  const featured: MenuItem = {
    ...(existing ?? item),
    // Mostrar a antecipação não dá permissão de compra. Só o get_menu da loja autoriza.
    available: !upcoming && Boolean(existing && existing.available !== false),
    seasonal: { ...campaign, state: upcoming ? 'upcoming' : 'live' },
  };
  const category = categories.find(c => c.id === item.category_id);
  return [{ id: item.category_id, name: category?.name ?? categoryName,
    items: [featured, ...(category?.items ?? []).filter(i => i.id !== item.id)] },
    ...categories.filter(c => c.id !== item.category_id)];
}
