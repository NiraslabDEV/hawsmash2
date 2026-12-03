'use client';

/**
 * Estoque → Ficha técnica, em cartões.
 *
 * Cada produto é um cartão com foto. Tocar abre a ficha: o que UMA unidade
 * gasta — a parte comum (pão, queijo) e a de cada variante (a carne). Tocar
 * num item acrescenta-o; − e + mudam a quantidade. É isto que manda no
 * estoque: a venda desconta exactamente o que a ficha diz.
 *
 * O que se compra feito (bebidas, sobremesas) não precisa de receita: "contar
 * 1 por venda" cria um item com o nome do produto e a ficha de 1 unidade.
 */

import { useMemo, useState } from 'react';
import { formatMT, type Cents } from '@delivery/core';

import {
  addonGroups,
  fichaChips,
  fichaCost,
  fichaScopes,
  formatQty,
  groupOf,
  makeableUnits,
  normalize,
  productsWithoutRecipe,
  stockErrorMessage,
  unitLabel,
  type AddonGroup,
  type Product,
  type StockItem,
} from '@/lib/estoque/model';
import { createClient } from '@/utils/supabase/client';

import type { EstoqueDados } from './page';
import { Aviso, Chip, Contador, Folha, Foto } from './ui';

const mt = (cents: number) => formatMT(cents as Cents);

type Vista = 'produtos' | 'extras';
type Filtro = 'todos' | 'sem_ficha';

export default function FichaCartoes({
  dados,
  aberto,
  setAberto,
}: {
  dados: EstoqueDados;
  aberto: string | null;
  setAberto: (id: string | null) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [vista, setVista] = useState<Vista>('produtos');
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [categoria, setCategoria] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [escolher, setEscolher] = useState(false);
  const [escolhidos, setEscolhidos] = useState<Set<string>>(new Set());
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const semFicha = useMemo(
    () => new Set(productsWithoutRecipe(dados.products, dados.recipes).map((product) => product.id)),
    [dados.products, dados.recipes],
  );
  const categorias = useMemo(() => {
    const nomes: string[] = [];
    for (const product of dados.products) {
      const nome = product.category_name ?? 'Sem categoria';
      if (!nomes.includes(nome)) nomes.push(nome);
    }
    return nomes;
  }, [dados.products]);

  const termo = normalize(busca);
  const visiveis = dados.products.filter((product) => {
    if (filtro === 'sem_ficha' && !semFicha.has(product.id)) return false;
    if (categoria && (product.category_name ?? 'Sem categoria') !== categoria) return false;
    if (termo && !normalize(product.name).includes(termo)) return false;
    return true;
  });
  const porCategoria = categorias
    .map((nome) => [nome, visiveis.filter((product) => (product.category_name ?? 'Sem categoria') === nome)] as const)
    .filter(([, lista]) => lista.length > 0);

  const produtoAberto = dados.products.find((product) => product.id === aberto) ?? null;

  async function contarUmPorVenda() {
    setOcupado(true);
    const { data, error } = await supabase.rpc('create_product_stock_items', {
      p_menu_item_ids: [...escolhidos],
    });
    setOcupado(false);
    if (error) {
      setAviso({ tone: 'error', text: stockErrorMessage(error.message) });
      return;
    }
    const resultado = data as { created: unknown[]; skipped: unknown[] };
    setEscolher(false);
    setEscolhidos(new Set());
    setAviso({
      tone: 'ok',
      text:
        `${resultado.created.length} ${resultado.created.length === 1 ? 'item criado' : 'itens criados'} — cada venda tira 1. ` +
        (resultado.skipped.length > 0 ? `${resultado.skipped.length} já tinham ficha e ficaram como estavam. ` : '') +
        'Falta contá-los no separador Estoque ou na Contagem geral.',
    });
    await dados.refresh();
  }

  return (
    <div className="space-y-5">
      {aviso && <Aviso tone={aviso.tone}>{aviso.text}</Aviso>}

      <div className="grid w-full max-w-sm grid-cols-2 gap-1 rounded-2xl bg-white/[0.04] p-1" role="tablist">
        {(
          [
            ['produtos', 'Produtos'],
            ['extras', 'Extras'],
          ] as [Vista, string][]
        ).map(([valor, label]) => (
          <button
            key={valor}
            type="button"
            role="tab"
            aria-selected={vista === valor}
            onClick={() => setVista(valor)}
            className={`rounded-xl py-2 text-sm font-black transition ${
              vista === valor ? 'bg-[#e5a93c] text-black' : 'text-[#C9BCAC] hover:bg-white/[0.06]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {vista === 'extras' ? (
        <ExtrasFicha dados={dados} onDone={(text) => setAviso({ tone: 'ok', text })} />
      ) : (
        <>
          <section className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-white/[0.08] p-4">
              <span className="text-xs uppercase tracking-wide text-[#8b8378]">Com ficha</span>
              <p className="mt-1 text-2xl font-black text-white">
                {dados.products.length - semFicha.size}{' '}
                <span className="text-base text-[#8b8378]">de {dados.products.length} produtos</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setFiltro('sem_ficha')}
              className={`rounded-2xl border p-4 text-left hover:bg-white/[0.03] ${
                semFicha.size > 0 ? 'border-[#e5a93c]/40 bg-[#e5a93c]/[0.06]' : 'border-white/[0.08]'
              }`}
            >
              <span className="text-xs uppercase tracking-wide text-[#8b8378]">Sem ficha</span>
              <p className={`mt-1 text-2xl font-black ${semFicha.size > 0 ? 'text-[#e5a93c]' : 'text-white'}`}>
                {semFicha.size}
              </p>
              <span className="text-xs text-[#8b8378]">vendem sem tirar nada do estoque</span>
            </button>
          </section>

          <section className="space-y-3">
            <input
              value={busca}
              onChange={(event) => setBusca(event.target.value)}
              placeholder="Procurar produto…"
              aria-label="Procurar produto"
              className="w-full rounded-2xl border border-white/10 bg-[#141210] px-4 py-3 text-sm text-white placeholder:text-[#6f6a62]"
            />
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
              <Chip active={filtro === 'todos'} onClick={() => setFiltro('todos')}>
                Todos
              </Chip>
              <Chip active={filtro === 'sem_ficha'} onClick={() => setFiltro('sem_ficha')}>
                Sem ficha · {semFicha.size}
              </Chip>
              <span className="mx-1 w-px shrink-0 bg-white/10" aria-hidden />
              <Chip active={categoria === null} onClick={() => setCategoria(null)}>
                Todas as categorias
              </Chip>
              {categorias.map((nome) => (
                <Chip key={nome} active={categoria === nome} onClick={() => setCategoria(categoria === nome ? null : nome)}>
                  {nome}
                </Chip>
              ))}
            </div>
          </section>

          {dados.isOwner && semFicha.size > 0 && (
            <section className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-white/[0.08] bg-white/[0.02] p-4">
              <div className="max-w-xl">
                <h3 className="font-black text-white">Bebidas e sobremesas: contar 1 por venda</h3>
                <p className="text-sm text-[#8b8378]">
                  O que se compra feito não tem receita. Escolhe os produtos e o sistema cria um item com o mesmo
                  nome (um por variante) — cada venda tira 1.
                </p>
              </div>
              {escolher ? (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEscolher(false);
                      setEscolhidos(new Set());
                    }}
                    className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-bold text-[#C9BCAC]"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={ocupado || escolhidos.size === 0}
                    onClick={() => void contarUmPorVenda()}
                    className="rounded-xl bg-[#e5a93c] px-4 py-2.5 text-sm font-black text-black disabled:opacity-40"
                  >
                    Criar para {escolhidos.size} {escolhidos.size === 1 ? 'produto' : 'produtos'}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setEscolher(true);
                    setFiltro('sem_ficha');
                  }}
                  className="rounded-xl bg-white/[0.08] px-4 py-2.5 text-sm font-black text-white hover:bg-white/[0.14]"
                >
                  Escolher produtos
                </button>
              )}
            </section>
          )}

          {visiveis.length === 0 && (
            <p className="rounded-2xl border border-white/[0.08] px-4 py-8 text-center text-sm text-[#8b8378]">
              {filtro === 'sem_ficha' ? 'Todos os produtos têm ficha. 👌' : 'Nada corresponde a esta procura.'}
            </p>
          )}

          {porCategoria.map(([nome, lista]) => (
            <section key={nome} className="space-y-3">
              <h2 className="text-xs font-black uppercase tracking-[0.16em] text-[#8b8378]">
                {nome} <span className="text-[#5c564f]">· {lista.length}</span>
              </h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
                {lista.map((product) => {
                  const podeEscolher = escolher && semFicha.has(product.id);
                  const escolhido = escolhidos.has(product.id);
                  return (
                    <CartaoProduto
                      key={product.id}
                      dados={dados}
                      product={product}
                      semFicha={semFicha.has(product.id)}
                      escolha={podeEscolher ? escolhido : undefined}
                      onOpen={() => {
                        if (podeEscolher) {
                          const next = new Set(escolhidos);
                          if (escolhido) next.delete(product.id);
                          else next.add(product.id);
                          setEscolhidos(next);
                          return;
                        }
                        if (!escolher) setAberto(product.id);
                      }}
                    />
                  );
                })}
              </div>
            </section>
          ))}
        </>
      )}

      {produtoAberto && (
        <FolhaFicha
          key={produtoAberto.id}
          dados={dados}
          product={produtoAberto}
          onClose={() => setAberto(null)}
        />
      )}
    </div>
  );
}

type Capacidade = { text: string; tone: 'ok' | 'warn' | 'danger' };

/**
 * Quantas unidades a loja ainda faz com o que está contado. Com variantes que
 * dão números diferentes, diz cada uma ("HAW 0 · WAGYU 20") — um intervalo
 * "0 a 20" esconderia qual é a que acabou.
 */
function daPara(dados: EstoqueDados, product: Product): Capacidade | null {
  const variantes = dados.variants
    .filter((variant) => variant.menu_item_id === product.id)
    .sort((a, b) => a.sort - b.sort);
  const linhas = (variantes.length > 0 ? variantes : [null])
    .map((variant) => ({
      nome: variant?.name ?? null,
      valor: makeableUnits(product.id, variant?.id ?? null, dados.recipes, dados.items),
    }))
    .filter((linha): linha is { nome: string | null; valor: number } => linha.valor !== null);
  if (linhas.length === 0) return null;
  const valores = linhas.map((linha) => linha.valor);
  const min = Math.min(...valores);
  const max = Math.max(...valores);
  if (max === 0) return { text: 'Não dá para fazer', tone: 'danger' };
  const tone = min === 0 ? 'warn' : 'ok';
  if (min === max) return { text: `Dá para ${max}`, tone };
  return { text: linhas.map((linha) => `${linha.nome} ${linha.valor}`).join(' · '), tone };
}

function CartaoProduto({
  dados,
  product,
  semFicha,
  escolha,
  onOpen,
}: {
  dados: EstoqueDados;
  product: Product;
  semFicha: boolean;
  /** undefined = não está em modo de escolha. */
  escolha?: boolean;
  onOpen: () => void;
}) {
  const chips = fichaChips(product.id, dados.recipes);
  const capacidade = semFicha ? null : daPara(dados, product);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-pressed={escolha}
      className={`group relative flex flex-col overflow-hidden rounded-3xl border bg-[#17130f] text-left transition hover:-translate-y-0.5 hover:shadow-[0_12px_30px_rgba(0,0,0,0.35)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#e5a93c] ${
        escolha ? 'border-[#e5a93c]' : 'border-white/[0.08] hover:border-[#e5a93c]/50'
      }`}
    >
      <span className="relative block aspect-[4/3] overflow-hidden bg-[#1d1813]">
        <Foto src={product.photo_url} name={product.name} className="h-full w-full" contain={false} />
        {semFicha && (
          <span className="absolute left-2.5 top-2.5 rounded-full bg-[#e5a93c] px-2.5 py-1 text-[11px] font-black uppercase tracking-wide text-black">
            Sem ficha
          </span>
        )}
        {escolha !== undefined && (
          <span
            className={`absolute right-2.5 top-2.5 grid h-8 w-8 place-items-center rounded-full border-2 text-base font-black ${
              escolha ? 'border-[#e5a93c] bg-[#e5a93c] text-black' : 'border-white/60 bg-black/40 text-transparent'
            }`}
            aria-hidden
          >
            ✓
          </span>
        )}
      </span>
      <span className="flex flex-1 flex-col gap-2 px-3.5 pb-3.5 pt-3">
        <span className="line-clamp-2 text-sm font-bold leading-snug text-white">{product.name}</span>
        {chips.length > 0 ? (
          <span className="line-clamp-2 text-xs text-[#8b8378]">{chips.join(' · ')}</span>
        ) : (
          <span className="text-xs text-[#6f6a62]">Toca para montar a ficha</span>
        )}
        {capacidade && (
          <span
            className={`mt-auto w-fit rounded-full px-2.5 py-1 text-[11px] font-black ${
              capacidade.tone === 'danger'
                ? 'bg-[#7a2b2b]/50 text-[#ffb0b0]'
                : capacidade.tone === 'warn'
                  ? 'bg-[#e5a93c]/20 text-[#e5a93c]'
                  : 'bg-[#16281c] text-[#a8e0b6]'
            }`}
          >
            {capacidade.text}
          </span>
        )}
      </span>
    </button>
  );
}

function FolhaFicha({ dados, product, onClose }: { dados: EstoqueDados; product: Product; onClose: () => void }) {
  const supabase = useMemo(() => createClient(), []);
  const scopes = fichaScopes(product.id, dados.recipes, dados.variants);
  const [scopeKey, setScopeKey] = useState(scopes[0]?.key ?? 'base');
  const [escolherItem, setEscolherItem] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const scope = scopes.find((entry) => entry.key === scopeKey) ?? scopes[0];
  const itemPorId = useMemo(
    () => new Map(dados.items.map((item) => [item.ingredient_id, item])),
    [dados.items],
  );
  const variantes = dados.variants
    .filter((variant) => variant.menu_item_id === product.id)
    .sort((a, b) => a.sort - b.sort);
  const extras = dados.addons.filter((addon) => addon.menu_item_id === product.id && addon.active);
  const podeEditar = dados.isOwner;

  async function correr(acao: () => PromiseLike<{ error: { message: string } | null }>) {
    setOcupado(true);
    setErro(null);
    const { error } = await acao();
    setOcupado(false);
    if (error) {
      setErro(stockErrorMessage(error.message));
      return false;
    }
    await dados.refresh();
    return true;
  }

  const mudarQtd = (ingredientId: string, qty: number) =>
    correr(() =>
      supabase.rpc('save_recipe_item', {
        p_menu_item_id: product.id,
        p_ingredient_id: ingredientId,
        p_qty: qty,
        p_variant_id: scope.variantId,
      }),
    );

  const tirar = (recipeItemId: string) => correr(() => supabase.rpc('delete_recipe_item', { p_id: recipeItemId }));

  async function acrescentar(item: StockItem) {
    const existente = scope.lines.find((line) => line.ingredient_id === item.ingredient_id);
    const ok = await mudarQtd(item.ingredient_id, (existente?.qty ?? 0) + 1);
    if (ok) setEscolherItem(false);
  }

  // Margem por variante (ou do produto, sem variantes): preço − custo da ficha.
  const margens = (variantes.length > 0 ? variantes : [null]).map((variant) => {
    const preco = variant ? variant.price_cents : product.price_cents;
    const custo = fichaCost(product.id, variant?.id ?? null, dados.recipes);
    return {
      key: variant?.id ?? 'base',
      label: variant?.name ?? 'Cada unidade',
      preco,
      custo,
      margem: preco > 0 ? Math.round(((preco - custo) / preco) * 100) : null,
      semCusto: dados.recipes.some(
        (line) =>
          line.menu_item_id === product.id &&
          (line.variant_id === null || line.variant_id === (variant?.id ?? null)) &&
          line.cost_cents === 0,
      ),
    };
  });

  return (
    <Folha
      title={product.name}
      subtitle={`Ficha técnica · ${product.category_name ?? 'Sem categoria'}`}
      onClose={onClose}
      wide
    >
      <div className="space-y-6">
        <div className="flex gap-4">
          <span className="block h-24 w-24 shrink-0 overflow-hidden rounded-3xl bg-[#1d1813]">
            <Foto src={product.photo_url} name={product.name} className="h-full w-full" contain={false} />
          </span>
          <p className="self-center text-sm text-[#C9BCAC]">
            O que <strong className="text-white">uma unidade</strong> gasta. Cada venda tira isto do estoque de{' '}
            {dados.storeName}; a anulação devolve.
            {!podeEditar && <span className="block text-[#8b8378]">Só o dono muda a ficha.</span>}
          </p>
        </div>

        {scopes.length > 1 && (
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Parte da ficha">
            {scopes.map((entry) => (
              <Chip
                key={entry.key}
                active={entry.key === scope.key}
                onClick={() => {
                  setScopeKey(entry.key);
                  setEscolherItem(false);
                }}
              >
                {entry.label} · {entry.lines.length}
              </Chip>
            ))}
          </div>
        )}
        {scopes.length > 1 && (
          <p className="-mt-3 text-xs text-[#8b8378]">
            {scope.variantId === null
              ? 'O que todas as variantes gastam (pão, queijo, molho…).'
              : `Só o que ${scope.label} gasta a mais — a carne, por exemplo. Soma-se à parte comum.`}
          </p>
        )}

        <section className="space-y-2">
          {scope.lines.length === 0 && (
            <Aviso tone="info">
              {scope.variantId === null && scopes.length > 1
                ? 'Nada em comum ainda. Se todas as variantes levam o mesmo pão, põe-no aqui.'
                : 'Ficha vazia: esta venda ainda não tira nada do estoque.'}
            </Aviso>
          )}
          {scope.lines.map((line) => {
            const item = itemPorId.get(line.ingredient_id);
            return (
              <div
                key={line.recipe_item_id}
                className="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-2.5"
              >
                <button
                  type="button"
                  onClick={() => dados.openItem(line.ingredient_id)}
                  className="block h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-[radial-gradient(circle_at_50%_40%,#2a2118,#120f0c)]"
                  aria-label={`Abrir ${line.ingredient_name} no estoque`}
                >
                  <Foto src={item?.photo_url ?? null} name={line.ingredient_name} className="h-full w-full" />
                </button>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-white">{line.ingredient_name}</p>
                  <p className="text-xs text-[#8b8378]">
                    {item?.track ? (
                      <span className={item.qty <= 0 ? 'font-bold text-[#ffb0b0]' : undefined}>
                        {dados.storeName}: {formatQty(item.qty)} {unitLabel(item.unit, item.qty)}
                      </span>
                    ) : (
                      'não contado nesta loja'
                    )}
                    {line.cost_cents > 0 ? ` · custo ${mt(line.cost_cents)}` : ' · sem custo'}
                  </p>
                </div>
                {podeEditar ? (
                  <div className="flex items-center gap-2">
                    <Contador
                      value={line.qty}
                      min={1}
                      disabled={ocupado}
                      label={line.ingredient_name}
                      onChange={(next) => void mudarQtd(line.ingredient_id, next)}
                    />
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => void tirar(line.recipe_item_id)}
                      aria-label={`Tirar ${line.ingredient_name} da ficha`}
                      className="grid h-9 w-9 place-items-center rounded-xl text-lg text-[#8b8378] hover:bg-[#7a2b2b]/40 hover:text-[#ffb0b0]"
                    >
                      ×
                    </button>
                  </div>
                ) : (
                  <span className="text-lg font-black tabular-nums text-white">{line.qty}×</span>
                )}
              </div>
            );
          })}

          {podeEditar && !escolherItem && (
            <button
              type="button"
              onClick={() => setEscolherItem(true)}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-white/15 px-4 py-4 text-sm font-bold text-[#C9BCAC] hover:border-[#e5a93c]/60 hover:text-[#e5a93c]"
            >
              <span className="text-xl leading-none">+</span> Adicionar item
              {scopes.length > 1 ? ` a “${scope.label}”` : ''}
            </button>
          )}
          {podeEditar && escolherItem && (
            <EscolherItem
              dados={dados}
              jaNaFicha={new Set(scope.lines.map((line) => line.ingredient_id))}
              ocupado={ocupado}
              onPick={(item) => void acrescentar(item)}
              onCancel={() => setEscolherItem(false)}
              onCreated={(item) => void acrescentar(item)}
            />
          )}
        </section>

        {erro && <Aviso tone="error">{erro}</Aviso>}

        <section className="space-y-2">
          <h3 className="text-xs font-black uppercase tracking-[0.16em] text-[#8b8378]">Custo e margem</h3>
          <div className="overflow-hidden rounded-2xl border border-white/[0.08]">
            <table className="w-full text-sm">
              <thead className="bg-white/[0.03] text-left text-xs text-[#8b8378]">
                <tr>
                  <th className="px-3 py-2 font-semibold">{variantes.length > 0 ? 'Variante' : 'Produto'}</th>
                  <th className="px-3 py-2 text-right font-semibold">Preço</th>
                  <th className="px-3 py-2 text-right font-semibold">Custo</th>
                  <th className="px-3 py-2 text-right font-semibold">Margem</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {margens.map((row) => (
                  <tr key={row.key}>
                    <td className="px-3 py-2 font-bold text-white">{row.label}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-[#C9BCAC]">{mt(row.preco)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-[#C9BCAC]">
                      {row.custo > 0 ? mt(row.custo) : '—'}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-black tabular-nums ${
                        row.margem === null || row.custo === 0
                          ? 'text-[#6f6a62]'
                          : row.margem < 50
                            ? 'text-[#e5a93c]'
                            : 'text-[#a8e0b6]'
                      }`}
                    >
                      {row.margem === null || row.custo === 0 ? '—' : `${row.margem}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {margens.some((row) => row.semCusto) && (
            <p className="text-xs text-[#8b8378]">
              Há itens sem custo preenchido — a margem real é menor do que a mostrada.
            </p>
          )}
        </section>

        {extras.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-xs font-black uppercase tracking-[0.16em] text-[#8b8378]">Extras deste produto</h3>
            <p className="text-xs text-[#8b8378]">
              Um extra pedido tira o item ligado, além da ficha. Para ligar o mesmo extra em todos os produtos de
              uma vez, usa <strong className="text-[#C9BCAC]">Extras</strong>, no topo desta aba.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {extras.map((addon) => {
                const item = addon.ingredient_id ? itemPorId.get(addon.ingredient_id) : null;
                return (
                  <div key={addon.id} className="flex items-center gap-3 rounded-2xl border border-white/[0.08] p-2.5">
                    <span className="block h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-[radial-gradient(circle_at_50%_40%,#2a2118,#120f0c)]">
                      <Foto src={addon.photo_url ?? item?.photo_url ?? null} name={addon.name} className="h-full w-full" />
                    </span>
                    <span className="min-w-0 text-sm">
                      <span className="block truncate font-bold text-white">
                        {addon.name} · {mt(addon.price_cents)}
                      </span>
                      <span className={`block truncate text-xs ${item ? 'text-[#8b8378]' : 'text-[#e5a93c]'}`}>
                        {item ? `tira ${addon.ingredient_qty}× ${item.name}` : 'não tira nada do estoque'}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </Folha>
  );
}

/** Grelha de itens com foto: tocar acrescenta. Se não existe, cria-se ali mesmo. */
function EscolherItem({
  dados,
  jaNaFicha,
  ocupado,
  onPick,
  onCancel,
  onCreated,
}: {
  dados: EstoqueDados;
  jaNaFicha: Set<string>;
  ocupado: boolean;
  onPick: (item: StockItem) => void;
  onCancel: () => void;
  onCreated: (item: StockItem) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [busca, setBusca] = useState('');
  const [criando, setCriando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const termo = normalize(busca);
  const lista = dados.items.filter((item) => item.active && (!termo || normalize(item.name).includes(termo)));
  const exato = dados.items.some((item) => normalize(item.name) === termo);

  async function criar() {
    setCriando(true);
    setErro(null);
    const { data, error } = await supabase.rpc('save_ingredient', { p_name: busca.trim(), p_cost_cents: 0 });
    setCriando(false);
    if (error || !data) {
      setErro(stockErrorMessage(error?.message ?? 'sem resposta'));
      return;
    }
    const id = (data as { ingredient_id: string }).ingredient_id;
    onCreated({
      ingredient_id: id,
      name: busca.trim(),
      unit: 'un',
      cost_cents: 0,
      active: true,
      sort: 0,
      photo_url: null,
      group_name: null,
      track: false,
      qty: 0,
      low_qty: 0,
      value_cents: 0,
      level: 'ok',
      negative: false,
      recipe_uses: 0,
      addon_uses: 0,
    });
  }

  return (
    <div className="space-y-3 rounded-3xl border border-[#e5a93c]/30 bg-[#e5a93c]/[0.04] p-3">
      <div className="flex gap-2">
        <input
          value={busca}
          onChange={(event) => setBusca(event.target.value.slice(0, 80))}
          autoFocus
          placeholder="Que item gasta? Carne, pão, molho…"
          aria-label="Procurar item para a ficha"
          className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#0f0e0c] px-3 py-2.5 text-sm text-white placeholder:text-[#6f6a62]"
        />
        <button
          type="button"
          onClick={onCancel}
          className="rounded-xl border border-white/10 px-3 text-sm font-bold text-[#C9BCAC]"
        >
          Fechar
        </button>
      </div>
      <div className="grid max-h-80 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
        {lista.map((item) => {
          const ja = jaNaFicha.has(item.ingredient_id);
          return (
            <button
              key={item.ingredient_id}
              type="button"
              disabled={ocupado}
              onClick={() => onPick(item)}
              className={`flex flex-col overflow-hidden rounded-2xl border text-left transition hover:border-[#e5a93c]/60 disabled:opacity-50 ${
                ja ? 'border-[#e5a93c]/60' : 'border-white/[0.08]'
              }`}
            >
              <span className="block aspect-square bg-[radial-gradient(circle_at_50%_40%,#2a2118,#120f0c)]">
                <Foto src={item.photo_url} name={item.name} className="h-full w-full" />
              </span>
              <span className="px-2 py-1.5">
                <span className="line-clamp-2 text-xs font-bold leading-tight text-white">{item.name}</span>
                <span className="text-[10px] text-[#8b8378]">{ja ? 'já está · +1' : groupOf(item)}</span>
              </span>
            </button>
          );
        })}
      </div>
      {termo && !exato && (
        <button
          type="button"
          disabled={criando || busca.trim().length < 2}
          onClick={() => void criar()}
          className="w-full rounded-xl bg-white/[0.08] px-3 py-2.5 text-sm font-bold text-white hover:bg-white/[0.14] disabled:opacity-40"
        >
          + Criar “{busca.trim()}” e pôr na ficha
        </button>
      )}
      {erro && <Aviso tone="error">{erro}</Aviso>}
    </div>
  );
}

/**
 * O mesmo extra em vários produtos liga-se de uma vez. O queijo do burger e o
 * da pizza são porções diferentes (preços diferentes) e aparecem separados.
 */
function ExtrasFicha({ dados, onDone }: { dados: EstoqueDados; onDone: (text: string) => void }) {
  const grupos = addonGroups(dados.addons, dados.products);
  const ligados = grupos.filter((group) => group.ingredientId && group.ingredientId !== 'misto').length;

  return (
    <div className="space-y-4">
      <Aviso tone="info">
        Um extra pedido tira do estoque o item ligado aqui — o queijo a mais sai do queijo, a carne a mais sai da
        carne. {ligados} de {grupos.length} extras já tiram alguma coisa.
        {!dados.isOwner && ' Só o dono muda estas ligações.'}
      </Aviso>
      {grupos.length === 0 && (
        <p className="rounded-2xl border border-white/[0.08] px-4 py-8 text-center text-sm text-[#8b8378]">
          O cardápio ainda não tem extras.
        </p>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {grupos.map((group) => (
          <CartaoExtra key={group.key} dados={dados} group={group} onDone={onDone} />
        ))}
      </div>
    </div>
  );
}

function CartaoExtra({
  dados,
  group,
  onDone,
}: {
  dados: EstoqueDados;
  group: AddonGroup;
  onDone: (text: string) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const inicial = group.ingredientId === 'misto' ? '' : (group.ingredientId ?? '');
  const [ingrediente, setIngrediente] = useState(inicial);
  const [qty, setQty] = useState(group.ingredientQty || 1);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const item = dados.items.find((entry) => entry.ingredient_id === (ingrediente || null));
  const mudou = ingrediente !== inicial || qty !== group.ingredientQty || group.ingredientId === 'misto';

  async function guardar() {
    setOcupado(true);
    setErro(null);
    const { error } = await supabase.rpc('link_addons_to_ingredient', {
      p_addon_ids: group.addonIds,
      p_ingredient_id: ingrediente || null,
      p_qty: qty,
    });
    setOcupado(false);
    if (error) {
      setErro(stockErrorMessage(error.message));
      return;
    }
    onDone(
      ingrediente
        ? `Extra ${group.name} (${mt(group.priceCents)}) tira ${qty}× ${item?.name ?? 'item'} em ${group.addonIds.length} ${group.addonIds.length === 1 ? 'produto' : 'produtos'}.`
        : `Extra ${group.name} (${mt(group.priceCents)}) já não tira nada do estoque.`,
    );
    await dados.refresh();
  }

  return (
    <div className="space-y-3 rounded-3xl border border-white/[0.08] bg-[#17130f] p-3.5">
      <div className="flex items-center gap-3">
        <span className="block h-14 w-14 shrink-0 overflow-hidden rounded-2xl bg-[radial-gradient(circle_at_50%_40%,#2a2118,#120f0c)]">
          <Foto src={group.photoUrl ?? item?.photo_url ?? null} name={group.name} className="h-full w-full" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-black text-white">
            {group.name} <span className="font-semibold text-[#8b8378]">· {mt(group.priceCents)}</span>
          </p>
          <p className="line-clamp-1 text-xs text-[#8b8378]" title={group.productNames.join(', ')}>
            em {group.addonIds.length} {group.addonIds.length === 1 ? 'produto' : 'produtos'}: {group.productNames.join(', ')}
          </p>
        </div>
        {group.ingredientId === 'misto' ? (
          <span className="rounded-full bg-[#e5a93c]/20 px-2.5 py-1 text-[11px] font-black text-[#e5a93c]">MISTO</span>
        ) : group.ingredientId ? (
          <span className="rounded-full bg-[#16281c] px-2.5 py-1 text-[11px] font-black text-[#a8e0b6]">LIGADO</span>
        ) : (
          <span className="rounded-full bg-white/[0.07] px-2.5 py-1 text-[11px] font-black text-[#C9BCAC]">NÃO TIRA</span>
        )}
      </div>
      {group.ingredientId === 'misto' && (
        <p className="text-xs text-[#e5a93c]">
          Os produtos gastam coisas diferentes neste extra. Guardar aqui põe todos iguais.
        </p>
      )}
      {dados.isOwner ? (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={ingrediente}
            onChange={(event) => setIngrediente(event.target.value)}
            aria-label={`Item que o extra ${group.name} tira`}
            className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#0f0e0c] px-3 py-2.5 text-sm text-white"
          >
            <option value="">Não tira nada</option>
            {dados.items
              .filter((entry) => entry.active)
              .map((entry) => (
                <option key={entry.ingredient_id} value={entry.ingredient_id}>
                  {entry.name}
                </option>
              ))}
          </select>
          {ingrediente && <Contador value={qty} onChange={setQty} min={1} disabled={ocupado} label="quantidade" />}
          <button
            type="button"
            disabled={ocupado || !mudou}
            onClick={() => void guardar()}
            className="rounded-xl bg-[#e5a93c] px-4 py-2.5 text-sm font-black text-black disabled:opacity-40"
          >
            Guardar
          </button>
        </div>
      ) : (
        <p className="text-sm text-[#C9BCAC]">
          {item ? `Tira ${group.ingredientQty}× ${item.name}` : 'Não tira nada do estoque.'}
        </p>
      )}
      {erro && <Aviso tone="error">{erro}</Aviso>}
    </div>
  );
}
