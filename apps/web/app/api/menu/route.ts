import { createClient } from '@/utils/supabase/server';
import { NextResponse } from 'next/server';
import { InvalidStoreSlugError, resolveStoreSlug } from '@/lib/store-context';
import { seasonalForStore, decorateSeasonalMenu } from '@/lib/seasonal-menu';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const supabase = await createClient();
    const { searchParams } = new URL(request.url);
    const channel = searchParams.get('channel'); // 'delivery' | 'dine_in' | null (tudo)
    const storeSlug = resolveStoreSlug(searchParams.get('store'));

    const [{ data, error }, promos] = await Promise.all([
      supabase.rpc('get_menu', {
        p_store_slug: storeSlug,
        p_channel: channel,
      }),
      // Best-effort: sem promoções (ou antes da 1113 estar aplicada) o
      // cardápio abre na mesma. O desconto real é sempre do create_order.
      supabase.rpc('get_store_promotions', { p_store_slug: storeSlug }),
    ]);

    if (error) {
      console.error('Error fetching menu:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Montra antecipada: apenas campos públicos e apenas a campanha da loja pedida.
    // Best-effort: a falha do destaque nunca impede carregar o cardápio normal.
    let categories = data.categories;
    try {
      const { data: brand } = await supabase.rpc('get_brand');
      const now = Date.now();
      // Pré-visualização local sem modificar dados da marca em produção.
      const config = process.env.NODE_ENV === 'development' && process.env.SEASONAL_MENU_PREVIEW
        ? JSON.parse(process.env.SEASONAL_MENU_PREVIEW) : brand?.storefront?.seasonalMenu;
      const campaign = seasonalForStore(config, storeSlug, now);
      if (campaign) {
        const { data: item } = await supabase.from('menu_items')
          .select('id,category_id,name,description,price_cents,photo_url,available')
          .eq('id', campaign.itemId).single();
        if (item) {
          const { data: category } = await supabase.from('menu_categories')
            .select('name,active').eq('id', item.category_id).single();
          if (category?.active) categories = decorateSeasonalMenu(categories, item, category.name, campaign, now);
        }
      }
    } catch (error) {
      console.error('Não foi possível carregar o destaque sazonal.', error);
    }
    return NextResponse.json({ ...data, categories, promotions: promos.error ? null : promos.data });
  } catch (error) {
    if (error instanceof InvalidStoreSlugError) {
      return NextResponse.json({ error: 'Loja inválida.' }, { status: 400 });
    }
    console.error('Unexpected error:', error);
    return NextResponse.json({ error: 'Erro interno. Tenta novamente.' }, { status: 500 });
  }
}
