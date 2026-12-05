'use client';

/**
 * Estoque — um só (1144).
 *
 * Tudo o que se conta é um item de estoque: a carne, o pão, a lata de
 * Coca-Cola. A ficha técnica diz quanto cada produto, variante e extra gasta,
 * e a venda desconta por ela. Não há outro saldo: o antigo "estoque por
 * produto" e o "Controlar estoque" do Cardápio foram retirados.
 *
 *   · Estoque         — cartões com foto: tocar, ver o histórico, ajustar um
 *   · Entrada         — chegou mercadoria: cartões + teclado, soma tudo de uma vez (1148)
 *   · Contagem        — a loja inteira: cartões + teclado, o número passa a ser o que há
 *   · Ficha técnica   — cartões de produto: tocar e montar o que gasta
 *   · Custos (CMV)    — margem real pelo custo gravado na venda
 */

import { useCallback, useEffect, useMemo, useState } from 'react';

import { createClient } from '@/utils/supabase/client';
import type { Addon, Product, RecipeLine, StockFilter, StockItem, Variant } from '@/lib/estoque/model';
import { avisarQueEstoqueMudou } from '@/lib/estoque/use-estoque';

import CmvSection from './cmv-section';
import EstoqueCartoes from './estoque-cartoes';
import FichaCartoes from './ficha-cartoes';
import LancarCartoes from './lancar-cartoes';
import { Aviso } from './ui';

type Aba = 'estoque' | 'entrada' | 'contagem' | 'ficha' | 'cmv';

const ABAS: [Aba, string][] = [
  ['estoque', 'Estoque'],
  ['entrada', 'Entrada'],
  ['contagem', 'Contagem'],
  ['ficha', 'Ficha técnica'],
  ['cmv', 'Custos (CMV)'],
];

type Store = { id: string; slug: string; short_name: string };

export type EstoqueDados = {
  storeId: string;
  storeName: string;
  isOwner: boolean;
  items: StockItem[];
  recipes: RecipeLine[];
  products: Product[];
  variants: Variant[];
  addons: Addon[];
  refresh: () => Promise<void>;
  openProduct: (productId: string) => void;
  openItem: (ingredientId: string) => void;
};

export default function EstoquePage() {
  const supabase = useMemo(() => createClient(), []);

  const [stores, setStores] = useState<Store[]>([]);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [isOwner, setIsOwner] = useState(false);
  const [aba, setAba] = useState<Aba>('estoque');
  const [items, setItems] = useState<StockItem[]>([]);
  const [recipes, setRecipes] = useState<RecipeLine[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [variants, setVariants] = useState<Variant[]>([]);
  const [addons, setAddons] = useState<Addon[]>([]);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [produtoAberto, setProdutoAberto] = useState<string | null>(null);
  const [itemAberto, setItemAberto] = useState<string | null>(null);
  const [filtroPedido, setFiltroPedido] = useState<StockFilter | undefined>(undefined);

  // Ligação directa do Cardápio: /estoque?aba=ficha&produto=<id>. Lido à mão
  // para a página não precisar de um Suspense só por causa dos parâmetros.
  // O aviso de estoque abre /estoque?filtro=atencao&loja=<slug>.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const filtro = params.get('filtro');
    if (filtro === 'atencao' || filtro === 'sem_aviso' || filtro === 'nao_contados') setFiltroPedido(filtro);
    const pedida = params.get('aba');
    if (ABAS.some(([valor]) => valor === pedida)) setAba(pedida as Aba);
    const produto = params.get('produto');
    if (produto) {
      setAba('ficha');
      setProdutoAberto(produto);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      const [{ data: storeRows, error: storeError }, { data: session }] = await Promise.all([
        supabase.from('stores').select('id,slug,short_name').eq('active', true).order('sort'),
        supabase.auth.getSession(),
      ]);
      if (storeError || !storeRows?.length) {
        setErro('Não foi possível listar as lojas a que tens acesso.');
        setLoading(false);
        return;
      }
      setStores(storeRows as Store[]);
      const pedida = new URLSearchParams(window.location.search).get('loja');
      const daLigacao = (storeRows as Store[]).find((store) => store.slug === pedida);
      setStoreId((current) => current ?? daLigacao?.id ?? (storeRows[0] as Store).id);

      const userId = session.session?.user.id;
      if (userId) {
        const { data } = await supabase.from('staff_profiles').select('role').eq('user_id', userId).maybeSingle();
        setIsOwner(data?.role === 'owner');
      }
    })();
  }, [supabase]);

  const refresh = useCallback(async () => {
    if (!storeId) return;
    const [stock, recipeList, productList, variantList, addonList] = await Promise.all([
      supabase.rpc('list_store_ingredients', { p_store_id: storeId }),
      supabase.rpc('list_recipes'),
      supabase
        .from('menu_items')
        .select('id,name,photo_url,price_cents,sort,category_id,menu_categories(name,sort)')
        .order('sort'),
      supabase
        .from('menu_item_variants')
        .select('id,menu_item_id,name,price_cents,photo_url,sort')
        .eq('active', true)
        .order('sort'),
      supabase
        .from('menu_addons')
        .select('id,menu_item_id,name,price_cents,photo_url,active,ingredient_id,ingredient_qty')
        .order('sort'),
    ]);

    if (stock.error) {
      setErro(`Não foi possível carregar o estoque: ${stock.error.message}`);
    } else {
      setErro(null);
      setItems((stock.data ?? []) as StockItem[]);
      // O menu e o aviso do painel acompanham o que se acabou de guardar.
      avisarQueEstoqueMudou();
    }
    if (!recipeList.error) setRecipes((recipeList.data ?? []) as RecipeLine[]);
    if (!productList.error) {
      type Row = {
        id: string;
        name: string;
        photo_url: string | null;
        price_cents: number;
        sort: number;
        category_id: string | null;
        menu_categories: { name: string; sort: number } | { name: string; sort: number }[] | null;
      };
      setProducts(
        ((productList.data ?? []) as Row[])
          .map((row) => {
            const category = Array.isArray(row.menu_categories) ? row.menu_categories[0] : row.menu_categories;
            return {
              id: row.id,
              name: row.name,
              photo_url: row.photo_url,
              price_cents: row.price_cents,
              sort: row.sort,
              category_id: row.category_id,
              category_name: category?.name ?? null,
              category_sort: category?.sort ?? 999,
            };
          })
          .sort((a, b) => a.category_sort - b.category_sort || a.sort - b.sort || a.name.localeCompare(b.name)),
      );
    }
    if (!variantList.error) setVariants((variantList.data ?? []) as Variant[]);
    if (!addonList.error) setAddons((addonList.data ?? []) as Addon[]);
    setLoading(false);
  }, [storeId, supabase]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const selectedStore = stores.find((store) => store.id === storeId) ?? null;

  const dados: EstoqueDados | null =
    storeId && selectedStore
      ? {
          storeId,
          storeName: selectedStore.short_name,
          isOwner,
          items,
          recipes,
          products,
          variants,
          addons,
          refresh,
          openProduct: (productId) => {
            setAba('ficha');
            setItemAberto(null);
            setProdutoAberto(productId);
          },
          openItem: (ingredientId) => {
            setAba('estoque');
            setProdutoAberto(null);
            setItemAberto(ingredientId);
          },
        }
      : null;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-white">Estoque</h1>
          <p className="text-sm text-[#8b8378]">
            Um estoque só. A ficha técnica diz o que cada venda gasta.
          </p>
        </div>
        {stores.length > 1 && (
          <div className="flex gap-2" role="group" aria-label="Loja">
            {stores.map((store) => (
              <button
                key={store.id}
                type="button"
                onClick={() => {
                  setStoreId(store.id);
                  setLoading(true);
                }}
                aria-pressed={store.id === storeId}
                className={`rounded-xl border px-4 py-2 text-sm font-bold transition ${
                  store.id === storeId
                    ? 'border-[#e5a93c] bg-[#e5a93c]/15 text-[#e5a93c]'
                    : 'border-white/10 text-[#C9BCAC] hover:bg-white/[0.04]'
                }`}
              >
                {store.short_name}
              </button>
            ))}
          </div>
        )}
      </header>

      <nav className="-mx-1 flex gap-1 overflow-x-auto border-b border-white/[0.06] px-1 pb-3">
        {ABAS.map(([valor, label]) => (
          <button
            key={valor}
            type="button"
            onClick={() => setAba(valor)}
            aria-current={aba === valor ? 'page' : undefined}
            className={`shrink-0 rounded-xl px-4 py-2 text-sm font-bold transition ${
              aba === valor
                ? 'bg-[#e5a93c]/15 text-[#e5a93c]'
                : 'text-[#8b8378] hover:bg-white/[0.04] hover:text-[#C9BCAC]'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {erro && <Aviso tone="error">{erro}</Aviso>}
      {loading && !erro && <p className="text-sm text-[#8b8378]">A carregar o estoque…</p>}

      {dados && !loading && (
        <>
          {aba === 'estoque' && (
            <EstoqueCartoes
              key={`${dados.storeId}-${filtroPedido ?? ''}`}
              dados={dados}
              aberto={itemAberto}
              setAberto={setItemAberto}
              filtroInicial={filtroPedido}
            />
          )}
          {aba === 'ficha' && (
            <FichaCartoes dados={dados} aberto={produtoAberto} setAberto={setProdutoAberto} />
          )}
          {(aba === 'entrada' || aba === 'contagem') && (
            <LancarCartoes
              key={`${aba}-${dados.storeId}`}
              dados={dados}
              modo={aba}
              onContar={() => setAba('contagem')}
            />
          )}
          {aba === 'cmv' && <CmvSection storeId={dados.storeId} />}
        </>
      )}
    </div>
  );
}
