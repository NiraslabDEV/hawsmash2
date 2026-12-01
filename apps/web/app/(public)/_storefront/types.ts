/**
 * Forma do cardápio tal como `get_menu(p_store_slug)` o devolve.
 *
 * O servidor é a verdade: preço efectivo por loja, disponibilidade já cruzada
 * com o stock, números de pagamento e zonas da loja escolhida (CLAUDE §5.3).
 * O front nunca calcula preço — só mostra.
 */

export interface MenuVariant {
  id: string;
  name: string;
  price_cents: number;
  is_default?: boolean;
  available?: boolean;
  /** Foto do sabor (bebidas): a foto do cartão troca com a escolha. */
  photo_url?: string | null;
}

/** Extra pago do produto (`menu_addons`). O preço que vale é o do servidor. */
export interface MenuAddon {
  id: string;
  name: string;
  price_cents: number;
  /** Foto do ingrediente (1078). */
  photo_url?: string | null;
}

export interface MenuItem {
  seasonal?: {
    title: string; badge: string; includes: string; startsAt: string; endsAt: string;
    state: 'upcoming' | 'live';
  };
  id: string;
  name: string;
  description: string | null;
  price_cents: number;
  photo_url: string | null;
  available?: boolean;
  /** Oferecido no ecrã de upsell (marcado no painel). */
  is_upsell?: boolean;
  variants?: MenuVariant[];
  addons?: MenuAddon[];
}

export interface MenuCategory {
  id: string;
  name: string;
  items: MenuItem[];
}

export interface MenuStore {
  id: string;
  slug: string;
  name: string;
  short_name: string;
  address: string | null;
  maps_url: string | null;
  phone: string | null;
  delivery_enabled: boolean;
  pickup_enabled: boolean;
  counter_enabled: boolean;
}

export interface MenuHour {
  dow: number;
  opens: string;
  closes: string;
  active: boolean;
}

export interface MenuPayload {
  store: MenuStore;
  categories: MenuCategory[];
  accepting_orders: boolean;
  mpesa_number: string | null;
  mpesa_name: string | null;
  emola_number: string | null;
  emola_name: string | null;
  zones: { id: string; name: string; fee_cents: number; sort: number }[];
  hours: MenuHour[];
  upsell_enabled?: boolean;
  upsell_title?: string;
  upsell_subtitle?: string;
  /** Promoções da loja (1113), juntas pela /api/menu. null = sem promoções ou BD antiga. */
  promotions?: StorefrontPromotions | null;
  /** Atalhos de observação da loja (1131) — os mesmos do balcão. Ausente = BD antiga. */
  quick_notes?: string[];
}

export interface StorefrontPromotions {
  bogo: { live: boolean; label: string; same_item_only: boolean; item_ids: string[] } | null;
  free_delivery: { live: boolean; label: string; min_subtotal_cents: number } | null;
}

/** Linha do carrinho já cruzada com o cardápio (para o drawer mostrar nome e preço). */
export interface CartView {
  index: number;
  item: MenuItem;
  variant: MenuVariant | null;
  /** Extras desta linha, pela ordem do Cardápio. O preço deles já está em `unitCents`. */
  addons: MenuAddon[];
  qty: number;
  unitCents: number;
  notes: string;
}
