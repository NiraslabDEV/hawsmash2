'use client';

/**
 * Estoque → cartões.
 *
 * Um cartão por item, com foto. Tocar abre a folha do item: entrou
 * mercadoria (toques de +1, +5, +10…), contei, perdeu-se — e logo abaixo onde
 * esse item é gasto, pela ficha técnica.
 *
 * Contar, dar entrada e lançar perda é da loja (gerente). Nome, foto, grupo,
 * custo e ficha são do dono: mudam a margem de tudo o que vem a seguir.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { decimalStringToCents, formatMT, type Cents } from '@delivery/core';

import { fotoParaWebp } from '@/lib/admin/foto-webp';
import { avisarDonoDoEstoque } from '@/lib/estoque/avisar-dono';
import {
  QUICK_ADDS,
  filterItems,
  formatQty,
  groupNames,
  groupOf,
  notaDoMovimento,
  parseQtyInput,
  stockErrorMessage,
  stockState,
  summarize,
  unitLabel,
  usagesOf,
  type StockFilter,
  type StockItem,
  type StockUnit,
} from '@/lib/estoque/model';
import { createClient } from '@/utils/supabase/client';

import type { EstoqueDados } from './page';
import { Aviso, Chip, Contador, EstadoPill, Folha, Foto, NumeroGrande, Saldo } from './ui';

const mt = (cents: number) => formatMT(cents as Cents);

const dataHora = (iso: string) =>
  new Intl.DateTimeFormat('pt-PT', {
    timeZone: 'Africa/Maputo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));

type Movimento = {
  id: string;
  created_at: string;
  delta: number;
  qty_after: number;
  reason: 'sale' | 'void' | 'manual' | 'waste' | 'receive' | 'count';
  note: string | null;
  order_number: string | null;
  created_by: string | null;
};

const MOTIVOS: Record<Movimento['reason'], string> = {
  sale: 'Venda',
  void: 'Anulação',
  manual: 'Ajuste',
  waste: 'Perda',
  receive: 'Entrada',
  count: 'Contagem',
};

const PERDAS = ['Estragou', 'Caiu / queimou', 'Refeição da equipa', 'Prova', 'Outro'];

export default function EstoqueCartoes({
  dados,
  aberto,
  setAberto,
  filtroInicial,
}: {
  dados: EstoqueDados;
  aberto: string | null;
  setAberto: (id: string | null) => void;
  /** O aviso de estoque abre já em "Atenção". */
  filtroInicial?: StockFilter;
}) {
  const [busca, setBusca] = useState('');
  const [grupo, setGrupo] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<StockFilter>(filtroInicial ?? 'todos');
  const [novo, setNovo] = useState(false);
  const [aviso, setAviso] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const resumo = summarize(dados.items);
  const grupos = groupNames(dados.items.filter((item) => item.active));
  const visiveis = filterItems(dados.items, { search: busca, group: grupo, filter: filtro });
  const porGrupo = useMemo(() => {
    const mapa = new Map<string, StockItem[]>();
    for (const item of visiveis) {
      const nome = groupOf(item);
      mapa.set(nome, [...(mapa.get(nome) ?? []), item]);
    }
    return groupNames(visiveis).map((nome) => [nome, mapa.get(nome) ?? []] as const);
  }, [visiveis]);

  const itemAberto = dados.items.find((item) => item.ingredient_id === aberto) ?? null;

  return (
    <div className="space-y-5">
      {aviso && <Aviso tone={aviso.tone}>{aviso.text}</Aviso>}

      <section className="grid grid-cols-3 gap-2 sm:gap-3">
        <button
          type="button"
          onClick={() => setFiltro('nao_contados')}
          className="rounded-2xl border border-white/[0.08] p-3 text-left hover:bg-white/[0.03] sm:p-4"
        >
          <span className="text-[10px] uppercase tracking-wide text-[#8b8378] sm:text-xs">
            Contados<span className="hidden sm:inline"> em {dados.storeName}</span>
          </span>
          <p className="mt-1 text-xl font-black text-white sm:text-2xl">
            {resumo.contados} <span className="text-sm text-[#8b8378] sm:text-base">de {resumo.total}</span>
          </p>
          <span className="hidden text-xs text-[#8b8378] sm:block">
            {resumo.total - resumo.contados > 0
              ? `${resumo.total - resumo.contados} por contar — sem contagem não baixam`
              : 'todos com contagem'}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setFiltro('atencao')}
          className={`rounded-2xl border p-3 text-left hover:bg-white/[0.03] sm:p-4 ${
            resumo.acabados > 0
              ? 'border-red-400/50 bg-red-500/[0.10]'
              : resumo.atencao > 0
                ? 'border-[#e5a93c]/40 bg-[#e5a93c]/[0.06]'
                : 'border-white/[0.08]'
          }`}
        >
          <span className="text-[10px] uppercase tracking-wide text-[#8b8378] sm:text-xs">Atenção</span>
          <p
            className={`mt-1 text-xl font-black sm:text-2xl ${
              resumo.acabados > 0 ? 'text-[#ffb0b0]' : resumo.atencao > 0 ? 'text-[#e5a93c]' : 'text-white'
            }`}
          >
            {resumo.atencao}
          </p>
          <span className="hidden text-xs text-[#8b8378] sm:block">
            {resumo.negativos > 0
              ? `${resumo.negativos} abaixo de zero — vendeu-se sem a contagem ver`
              : 'esgotados ou a acabar'}
          </span>
        </button>
        <div className="rounded-2xl border border-white/[0.08] p-3 sm:p-4">
          <span className="text-[10px] uppercase tracking-wide text-[#8b8378] sm:text-xs">Valor em casa</span>
          <p className="mt-1 truncate text-xl font-black text-white sm:text-2xl">{mt(resumo.valorCents)}</p>
          <span className="hidden text-xs text-[#8b8378] sm:block">só o que é contado, ao custo</span>
        </div>
      </section>

      <section className="space-y-3">
        <input
          value={busca}
          onChange={(event) => setBusca(event.target.value)}
          placeholder="Procurar: carne, coca, pão…"
          aria-label="Procurar item de estoque"
          className="w-full rounded-2xl border border-white/10 bg-[#141210] px-4 py-3 text-sm text-white placeholder:text-[#6f6a62]"
        />
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          <Chip active={filtro === 'todos'} onClick={() => setFiltro('todos')}>
            Todos
          </Chip>
          <Chip active={filtro === 'atencao'} onClick={() => setFiltro('atencao')}>
            Atenção · {resumo.atencao}
          </Chip>
          <Chip active={filtro === 'nao_contados'} onClick={() => setFiltro('nao_contados')}>
            Por contar · {resumo.total - resumo.contados}
          </Chip>
          {resumo.semAviso > 0 && (
            <Chip active={filtro === 'sem_aviso'} onClick={() => setFiltro('sem_aviso')}>
              Sem aviso · {resumo.semAviso}
            </Chip>
          )}
          <span className="mx-1 w-px shrink-0 bg-white/10" aria-hidden />
          <Chip active={grupo === null} onClick={() => setGrupo(null)}>
            Todos os grupos
          </Chip>
          {grupos.map((nome) => (
            <Chip key={nome} active={grupo === nome} onClick={() => setGrupo(grupo === nome ? null : nome)}>
              {nome}
            </Chip>
          ))}
        </div>
      </section>

      {resumo.semAviso > 0 && filtro !== 'sem_aviso' && (
        <button
          type="button"
          onClick={() => setFiltro('sem_aviso')}
          className="w-full rounded-2xl border border-[#e5a93c]/30 bg-[#e5a93c]/[0.06] px-4 py-3 text-left text-sm text-[#F3E4CE] hover:bg-[#e5a93c]/[0.10]"
        >
          <strong className="text-[#e5a93c]">
            {resumo.semAviso} {resumo.semAviso === 1 ? 'item contado não tem' : 'itens contados não têm'} nível de aviso.
          </strong>{' '}
          Só avisam quando acabam, não antes. Abre cada um e põe em “Avisar quando ficar com” o número em que queres
          ser avisado.
        </button>
      )}

      {visiveis.length === 0 && (
        <p className="rounded-2xl border border-white/[0.08] px-4 py-8 text-center text-sm text-[#8b8378]">
          Nada corresponde a esta procura.
        </p>
      )}

      {porGrupo.map(([nome, lista]) => (
        <section key={nome} className="space-y-3">
          <h2 className="text-xs font-black uppercase tracking-[0.16em] text-[#8b8378]">
            {nome} <span className="text-[#5c564f]">· {lista.length}</span>
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
            {lista.map((item) => (
              <CartaoItem key={item.ingredient_id} item={item} onOpen={() => setAberto(item.ingredient_id)} />
            ))}
          </div>
        </section>
      ))}

      {dados.isOwner && (
        <button
          type="button"
          onClick={() => setNovo(true)}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-white/15 px-4 py-5 text-sm font-bold text-[#C9BCAC] hover:border-[#e5a93c]/60 hover:text-[#e5a93c]"
        >
          <span className="text-xl leading-none">+</span> Novo item de estoque
        </button>
      )}

      {itemAberto && (
        <FolhaItem
          key={itemAberto.ingredient_id}
          dados={dados}
          item={itemAberto}
          onClose={() => setAberto(null)}
          onDone={(text) => setAviso({ tone: 'ok', text })}
        />
      )}

      {novo && (
        <FolhaNovoItem
          dados={dados}
          grupos={grupos}
          onClose={() => setNovo(false)}
          onCreated={(id, nome) => {
            setNovo(false);
            setAviso({ tone: 'ok', text: `${nome} criado nas duas lojas. Falta contá-lo.` });
            setAberto(id);
          }}
        />
      )}
    </div>
  );
}

// A cor do cartão diz o estado de longe (avisos de 5 Dez): vermelho acabou, amarelo a acabar.
const CARTAO_TOM: Record<'muted' | 'ok' | 'warn' | 'danger', string> = {
  muted: 'border-white/[0.08] bg-[#17130f]',
  ok: 'border-white/[0.08] bg-[#17130f]',
  warn: 'border-[#e5a93c]/70 bg-[#2a2010] shadow-[0_0_0_1px_rgba(229,169,60,0.25)]',
  danger: 'border-red-400/70 bg-[#2a1111] shadow-[0_0_0_1px_rgba(248,113,113,0.25)]',
};

function CartaoItem({ item, onOpen }: { item: StockItem; onOpen: () => void }) {
  const usos = item.recipe_uses + item.addon_uses;
  const tom = stockState(item).tone;
  return (
    <button
      type="button"
      onClick={onOpen}
      data-tom={tom}
      className={`group flex flex-col overflow-hidden rounded-3xl border text-left transition hover:-translate-y-0.5 hover:border-[#e5a93c]/50 hover:shadow-[0_12px_30px_rgba(0,0,0,0.35)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#e5a93c] ${CARTAO_TOM[tom]}`}
    >
      <span className="relative block aspect-[4/3] bg-[radial-gradient(circle_at_50%_40%,#2a2118,#120f0c)]">
        <Foto src={item.photo_url} name={item.name} className="h-full w-full" />
        <span className="absolute left-2.5 top-2.5">
          <EstadoPill item={item} />
        </span>
      </span>
      <span className="flex flex-1 flex-col gap-2 px-3.5 pb-3.5 pt-3">
        <span className="line-clamp-2 text-sm font-bold leading-snug text-white">{item.name}</span>
        <span className="mt-auto flex items-end justify-between gap-2">
          <Saldo item={item} />
          <span className={`text-[11px] font-semibold ${usos > 0 ? 'text-[#8b8378]' : 'text-[#e5a93c]'}`}>
            {usos > 0 ? `em ${item.recipe_uses} ${item.recipe_uses === 1 ? 'produto' : 'produtos'}` : 'sem ficha'}
          </span>
        </span>
      </span>
    </button>
  );
}

type Modo = 'entrada' | 'contagem' | 'perda';

function FolhaItem({
  dados,
  item,
  onClose,
  onDone,
}: {
  dados: EstoqueDados;
  item: StockItem;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const estado = stockState(item);
  const [modo, setModo] = useState<Modo>(estado.state === 'negativo' ? 'contagem' : 'entrada');
  const [quantidade, setQuantidade] = useState('');
  const [nota, setNota] = useState('');
  const [motivoPerda, setMotivoPerda] = useState(PERDAS[0]);
  const [aviso, setAviso] = useState(item.low_qty);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [movimentos, setMovimentos] = useState<Movimento[] | null>(null);

  const usos = usagesOf(item.ingredient_id, dados.recipes, dados.products);
  const extras = dados.addons.filter((addon) => addon.ingredient_id === item.ingredient_id && addon.active);
  const extrasPorNome = useMemo(() => {
    const mapa = new Map<string, { qty: number; produtos: number }>();
    for (const addon of extras) {
      const chave = `${addon.name} · ${mt(addon.price_cents)}`;
      const atual = mapa.get(chave) ?? { qty: addon.ingredient_qty, produtos: 0 };
      mapa.set(chave, { qty: addon.ingredient_qty, produtos: atual.produtos + 1 });
    }
    return [...mapa.entries()];
  }, [extras]);

  useEffect(() => {
    let ativo = true;
    void (async () => {
      const { data } = await supabase.rpc('list_ingredient_movements', {
        p_store_id: dados.storeId,
        p_ingredient_id: item.ingredient_id,
        p_limit: 15,
      });
      if (ativo) setMovimentos((data ?? []) as Movimento[]);
    })();
    return () => {
      ativo = false;
    };
  }, [dados.storeId, item.ingredient_id, item.qty, supabase]);

  const numero = parseQtyInput(quantidade);

  async function contar(qty: number, nota: string) {
    return supabase.rpc('count_store_ingredients', {
      p_store_id: dados.storeId,
      p_counts: [{ ingredient_id: item.ingredient_id, qty }],
      p_note: nota,
    });
  }

  async function registar() {
    if (numero === null) {
      setErro('Escreve a quantidade (só números).');
      return;
    }
    setOcupado(true);
    setErro(null);
    let error: { message: string } | null = null;
    // A contagem e a entrada vão ao dono por e-mail (1149); a perda vai na contagem seguinte.
    let guardado: unknown = null;
    let texto = '';

    if (!item.track || modo === 'contagem') {
      ({ data: guardado, error } = await contar(numero, nota.trim() || (item.track ? 'Contagem' : 'Primeira contagem')));
      texto = `${item.name}: contado ${numero} em ${dados.storeName}.`;
    } else if (modo === 'entrada') {
      if (numero === 0) {
        setOcupado(false);
        setErro('Uma entrada de zero não muda nada.');
        return;
      }
      // A mesma entrada da aba Entrada, com um item: fica em stock_receipts e vai ao e-mail.
      ({ data: guardado, error } = await supabase.rpc('receive_store_ingredients', {
        p_store_id: dados.storeId,
        p_entries: [{ ingredient_id: item.ingredient_id, qty: numero }],
        p_note: nota.trim() || null,
        p_request_id: crypto.randomUUID(),
      }));
      texto = `${item.name}: +${numero}, fica ${formatQty(item.qty + numero)}.`;
    } else {
      if (numero === 0) {
        setOcupado(false);
        setErro('Uma perda de zero não muda nada.');
        return;
      }
      ({ error } = await supabase.rpc('adjust_store_ingredient', {
        p_store_id: dados.storeId,
        p_ingredient_id: item.ingredient_id,
        p_reason: 'waste',
        p_delta: -numero,
        p_new_qty: null,
        p_note: nota.trim() ? `${motivoPerda}: ${nota.trim()}` : motivoPerda,
      }));
      texto = `${item.name}: −${numero} (${motivoPerda.toLowerCase()}).`;
    }

    setOcupado(false);
    if (error) {
      setErro(stockErrorMessage(error.message));
      return;
    }
    avisarDonoDoEstoque(guardado);
    setQuantidade('');
    setNota('');
    onDone(texto);
    await dados.refresh();
  }

  async function guardarAviso() {
    setOcupado(true);
    const { error } = await supabase.rpc('set_ingredient_tracking', {
      p_store_id: dados.storeId,
      p_ingredient_id: item.ingredient_id,
      p_track: item.track,
      p_low_qty: aviso,
    });
    setOcupado(false);
    if (error) {
      setErro(stockErrorMessage(error.message));
      return;
    }
    onDone(`${item.name}: aviso quando ficar com ${aviso} ou menos.`);
    await dados.refresh();
  }

  async function deixarDeContar() {
    setOcupado(true);
    const { error } = await supabase.rpc('set_ingredient_tracking', {
      p_store_id: dados.storeId,
      p_ingredient_id: item.ingredient_id,
      p_track: false,
      p_low_qty: null,
    });
    setOcupado(false);
    if (error) {
      setErro(stockErrorMessage(error.message));
      return;
    }
    onDone(`${item.name} deixou de ser contado em ${dados.storeName}.`);
    await dados.refresh();
  }

  const fica =
    numero === null
      ? null
      : !item.track || modo === 'contagem'
        ? numero
        : modo === 'entrada'
          ? item.qty + numero
          : item.qty - numero;

  return (
    <Folha title={item.name} subtitle={`${groupOf(item)} · ${dados.storeName}`} onClose={onClose}>
      <div className="space-y-6">
        <div className="flex gap-4">
          <span className="block h-28 w-28 shrink-0 overflow-hidden rounded-3xl bg-[radial-gradient(circle_at_50%_40%,#2a2118,#120f0c)]">
            <Foto src={item.photo_url} name={item.name} className="h-full w-full" />
          </span>
          <div className="flex min-w-0 flex-col justify-center gap-2">
            <EstadoPill item={item} />
            <Saldo item={item} big />
            {item.cost_cents > 0 ? (
              <span className="text-xs text-[#8b8378]">
                {mt(item.cost_cents)} por {item.unit === 'un' ? 'unidade' : item.unit}
              </span>
            ) : (
              <span className="text-xs font-semibold text-[#e5a93c]">custo por preencher</span>
            )}
          </div>
        </div>

        {estado.state === 'negativo' && (
          <Aviso tone="error">
            O sistema está {formatQty(item.qty)}: vendeu-se mais do que a última contagem via. Conta o que
            há agora e escreve o número — fica certo a partir daí.
          </Aviso>
        )}

        {!item.track ? (
          <section className="space-y-3 rounded-3xl border border-[#e5a93c]/30 bg-[#e5a93c]/[0.05] p-4">
            <h3 className="font-black text-white">Começar a contar em {dados.storeName}</h3>
            <p className="text-sm text-[#C9BCAC]">
              Ainda não é contado aqui, por isso as vendas não o baixam. Conta quantos há agora — a partir
              daí cada venda desconta pela ficha técnica.
            </p>
            <NumeroGrande value={quantidade} onChange={setQuantidade} label="Quantidade contada" placeholder="0" autoFocus />
            <BotaoPrincipal disabled={ocupado || numero === null} onClick={() => void registar()}>
              {numero === null ? 'Escreve quantos há' : `Começar a contar com ${numero} ${unitLabel(item.unit, numero)}`}
            </BotaoPrincipal>
          </section>
        ) : (
          <section className="space-y-3">
            <div className="grid grid-cols-3 gap-1 rounded-2xl bg-white/[0.04] p-1" role="tablist">
              {(
                [
                  ['entrada', 'Entrou'],
                  ['contagem', 'Contei'],
                  ['perda', 'Perdeu-se'],
                ] as [Modo, string][]
              ).map(([valor, label]) => (
                <button
                  key={valor}
                  type="button"
                  role="tab"
                  aria-selected={modo === valor}
                  onClick={() => {
                    setModo(valor);
                    setErro(null);
                  }}
                  className={`rounded-xl py-2.5 text-sm font-black transition ${
                    modo === valor ? 'bg-[#e5a93c] text-black' : 'text-[#C9BCAC] hover:bg-white/[0.06]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {modo === 'entrada' && (
              <div className="flex flex-wrap gap-2">
                {QUICK_ADDS.map((valor) => (
                  <button
                    key={valor}
                    type="button"
                    onClick={() => setQuantidade(String((numero ?? 0) + valor))}
                    className="min-w-14 flex-1 rounded-2xl border border-white/10 bg-white/[0.04] py-3 text-lg font-black text-white hover:border-[#e5a93c]/60 hover:bg-[#e5a93c]/10"
                  >
                    +{valor}
                  </button>
                ))}
              </div>
            )}

            {modo === 'perda' && (
              <div className="flex flex-wrap gap-2">
                {PERDAS.map((motivo) => (
                  <Chip key={motivo} active={motivoPerda === motivo} onClick={() => setMotivoPerda(motivo)}>
                    {motivo}
                  </Chip>
                ))}
              </div>
            )}

            <NumeroGrande
              value={quantidade}
              onChange={setQuantidade}
              label={modo === 'entrada' ? 'Quantidade que entrou' : modo === 'contagem' ? 'Quantidade contada' : 'Quantidade perdida'}
              placeholder={modo === 'contagem' ? String(Math.max(item.qty, 0)) : '0'}
            />
            <input
              value={nota}
              onChange={(event) => setNota(event.target.value.slice(0, 120))}
              placeholder={modo === 'entrada' ? 'Nota (fornecedor, factura…) — opcional' : 'Nota — opcional'}
              aria-label="Nota"
              className="w-full rounded-2xl border border-white/10 bg-[#0f0e0c] px-4 py-3 text-sm text-white placeholder:text-[#6f6a62]"
            />
            <BotaoPrincipal disabled={ocupado || numero === null} onClick={() => void registar()}>
              {numero === null
                ? 'Escreve a quantidade'
                : modo === 'entrada'
                  ? `Adicionar ${numero} → fica ${formatQty(fica ?? 0)}`
                  : modo === 'contagem'
                    ? `Guardar: há ${numero}`
                    : `Tirar ${numero} → fica ${formatQty(fica ?? 0)}`}
            </BotaoPrincipal>
          </section>
        )}

        {erro && <Aviso tone="error">{erro}</Aviso>}

        {item.track && (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] px-4 py-3">
            <div>
              <h3 className="text-sm font-bold text-white">Avisar quando ficar com</h3>
              <p className="text-xs text-[#8b8378]">aparece em “Pedem atenção” e no alerta da loja</p>
            </div>
            <div className="flex items-center gap-2">
              <Contador value={aviso} onChange={setAviso} label="aviso" />
              {aviso !== item.low_qty && (
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() => void guardarAviso()}
                  className="rounded-xl bg-white/[0.08] px-3 py-2 text-xs font-black text-white hover:bg-white/[0.14]"
                >
                  Guardar
                </button>
              )}
            </div>
          </section>
        )}

        <section className="space-y-3">
          <h3 className="text-xs font-black uppercase tracking-[0.16em] text-[#8b8378]">Sai em</h3>
          {usos.length === 0 && extrasPorNome.length === 0 && (
            <Aviso tone="info">
              Ainda não está em nenhuma ficha técnica — as vendas não o baixam.{' '}
              {dados.isOwner ? 'Põe-no na ficha do produto que o gasta.' : 'Pede ao dono para o pôr na ficha.'}
            </Aviso>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            {usos.map((uso) => (
              <button
                key={uso.productId}
                type="button"
                onClick={() => dados.openProduct(uso.productId)}
                className="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-2 text-left hover:border-[#e5a93c]/50"
              >
                <span className="block h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-[#1d1813]">
                  <Foto src={uso.photoUrl} name={uso.productName} className="h-full w-full" contain={false} />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-bold text-white">{uso.productName}</span>
                  <span className="block truncate text-xs text-[#8b8378]">
                    {uso.lines
                      .map((line) => `${line.variantName ? `${line.variantName}: ` : ''}${line.qty}`)
                      .join(' · ')}{' '}
                    por unidade
                  </span>
                </span>
              </button>
            ))}
            {extrasPorNome.map(([nome, info]) => (
              <div
                key={nome}
                className="flex items-center gap-3 rounded-2xl border border-dashed border-white/[0.12] p-3"
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#e5a93c]/15 text-lg font-black text-[#e5a93c]">
                  +
                </span>
                <span className="min-w-0 text-sm">
                  <span className="block truncate font-bold text-white">Extra {nome}</span>
                  <span className="block text-xs text-[#8b8378]">
                    {info.qty} por extra · em {info.produtos} {info.produtos === 1 ? 'produto' : 'produtos'}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-black uppercase tracking-[0.16em] text-[#8b8378]">Últimos movimentos</h3>
          {movimentos === null && <p className="text-sm text-[#8b8378]">A carregar…</p>}
          {movimentos?.length === 0 && <p className="text-sm text-[#8b8378]">Ainda sem movimentos nesta loja.</p>}
          <ul className="divide-y divide-white/[0.06] rounded-2xl border border-white/[0.08]">
            {movimentos?.map((movimento) => (
              <li key={movimento.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                <span className="w-24 shrink-0 text-xs text-[#8b8378]">{dataHora(movimento.created_at)}</span>
                <span className="min-w-0 flex-1 truncate text-[#C9BCAC]">
                  {MOTIVOS[movimento.reason]}
                  {movimento.order_number
                    ? ` · pedido ${movimento.order_number}`
                    : notaDoMovimento(movimento.reason, movimento.note)
                      ? ` · ${notaDoMovimento(movimento.reason, movimento.note)}`
                      : ''}
                </span>
                <span className={`w-12 text-right font-black tabular-nums ${movimento.delta < 0 ? 'text-[#ff9b9b]' : 'text-[#a8e0b6]'}`}>
                  {movimento.delta > 0 ? `+${movimento.delta}` : formatQty(movimento.delta)}
                </span>
                <span className="w-12 text-right text-xs tabular-nums text-[#8b8378]">→ {formatQty(movimento.qty_after)}</span>
              </li>
            ))}
          </ul>
        </section>

        {dados.isOwner && <DadosDoItem dados={dados} item={item} onDone={onDone} />}

        {item.track && (
          <button
            type="button"
            disabled={ocupado}
            onClick={() => void deixarDeContar()}
            className="text-xs font-semibold text-[#8b8378] underline-offset-4 hover:text-[#ff9b9b] hover:underline"
          >
            Deixar de contar este item em {dados.storeName}
          </button>
        )}
      </div>
    </Folha>
  );
}

function BotaoPrincipal({
  children,
  disabled,
  onClick,
}: {
  children: React.ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="w-full rounded-2xl bg-[#e5a93c] px-4 py-3.5 text-base font-black text-black transition hover:brightness-110 disabled:opacity-40"
    >
      {children}
    </button>
  );
}

/** Nome, grupo, unidade, custo e foto — do dono, valem para as duas lojas. */
function DadosDoItem({
  dados,
  item,
  onDone,
}: {
  dados: EstoqueDados;
  item: StockItem;
  onDone: (text: string) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const ficheiro = useRef<HTMLInputElement>(null);
  const [nome, setNome] = useState(item.name);
  const [grupo, setGrupo] = useState(item.group_name ?? '');
  const [unidade, setUnidade] = useState<StockUnit>(item.unit);
  const [custo, setCusto] = useState(item.cost_cents ? (item.cost_cents / 100).toFixed(2) : '');
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const grupos = groupNames(dados.items).filter((nomeGrupo) => nomeGrupo !== 'Outros');

  const mudou =
    nome.trim() !== item.name ||
    grupo.trim() !== (item.group_name ?? '') ||
    unidade !== item.unit ||
    custo !== (item.cost_cents ? (item.cost_cents / 100).toFixed(2) : '');

  async function guardar(fotoUrl?: string | null, ativo = item.active) {
    let custoCents: number;
    try {
      custoCents = custo.trim() ? decimalStringToCents(custo.replace(',', '.')) : 0;
    } catch {
      setErro('Custo inválido. Escreve em meticais, por exemplo 75 ou 12,50.');
      return;
    }
    setOcupado(true);
    setErro(null);
    const base = await supabase.rpc('save_ingredient', {
      p_id: item.ingredient_id,
      p_name: nome.trim(),
      p_cost_cents: custoCents,
      p_unit: unidade,
      p_active: ativo,
      p_sort: null,
    });
    if (base.error) {
      setOcupado(false);
      setErro(stockErrorMessage(base.error.message));
      return;
    }
    const detalhes = await supabase.rpc('set_ingredient_details', {
      p_id: item.ingredient_id,
      p_photo_url: fotoUrl === undefined ? item.photo_url : fotoUrl,
      p_group_name: grupo.trim() || null,
    });
    setOcupado(false);
    if (detalhes.error) {
      setErro(stockErrorMessage(detalhes.error.message));
      return;
    }
    onDone(ativo ? `${nome.trim()} guardado.` : `${nome.trim()} arquivado — já não aparece nem se conta.`);
    await dados.refresh();
  }

  async function enviarFoto(file: File) {
    setOcupado(true);
    setErro(null);
    const { blob, ext } = await fotoParaWebp(file);
    const path = `estoque-${crypto.randomUUID()}.${ext}`;
    const { error } = await supabase.storage
      .from('menu-photos')
      .upload(path, blob, { cacheControl: '3600', upsert: false, contentType: blob.type || undefined });
    setOcupado(false);
    if (error) {
      setErro(`A foto não subiu: ${error.message}`);
      return;
    }
    await guardar(supabase.storage.from('menu-photos').getPublicUrl(path).data.publicUrl);
  }

  return (
    <section className="space-y-3 rounded-3xl border border-white/[0.08] p-4">
      <h3 className="text-xs font-black uppercase tracking-[0.16em] text-[#8b8378]">Dados do item · as duas lojas</h3>
      <label className="block text-xs font-bold text-[#8b8378]">
        Nome
        <input
          value={nome}
          onChange={(event) => setNome(event.target.value.slice(0, 80))}
          className="mt-1 w-full rounded-xl border border-white/10 bg-[#0f0e0c] px-3 py-2.5 text-sm text-white"
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-xs font-bold text-[#8b8378]">
          Grupo
          <input
            value={grupo}
            onChange={(event) => setGrupo(event.target.value.slice(0, 40))}
            list="grupos-estoque"
            placeholder="Carnes, Bebidas…"
            className="mt-1 w-full rounded-xl border border-white/10 bg-[#0f0e0c] px-3 py-2.5 text-sm text-white placeholder:text-[#6f6a62]"
          />
          <datalist id="grupos-estoque">
            {grupos.map((nomeGrupo) => (
              <option key={nomeGrupo} value={nomeGrupo} />
            ))}
          </datalist>
        </label>
        <label className="block text-xs font-bold text-[#8b8378]">
          Conta-se em
          <select
            value={unidade}
            onChange={(event) => setUnidade(event.target.value as StockUnit)}
            className="mt-1 w-full rounded-xl border border-white/10 bg-[#0f0e0c] px-3 py-2.5 text-sm text-white"
          >
            <option value="un">unidades</option>
            <option value="g">gramas</option>
            <option value="ml">mililitros</option>
          </select>
        </label>
      </div>
      <label className="block text-xs font-bold text-[#8b8378]">
        Custo de {unidade === 'un' ? 'uma unidade' : `1 ${unidade}`} (MT)
        <input
          value={custo}
          onChange={(event) => setCusto(event.target.value.replace(/[^0-9.,]/g, ''))}
          inputMode="decimal"
          placeholder="por preencher"
          className="mt-1 w-full rounded-xl border border-white/10 bg-[#0f0e0c] px-3 py-2.5 text-sm text-white placeholder:text-[#6f6a62]"
        />
        <span className="mt-1 block font-normal text-[#6f6a62]">
          Vale para as vendas de agora em diante — a margem do que já se vendeu não muda.
        </span>
      </label>

      <div className="flex flex-wrap gap-2">
        <input
          ref={ficheiro}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void enviarFoto(file);
            event.target.value = '';
          }}
        />
        <button
          type="button"
          disabled={ocupado}
          onClick={() => ficheiro.current?.click()}
          className="rounded-xl border border-white/10 px-3 py-2 text-xs font-bold text-[#C9BCAC] hover:bg-white/[0.05]"
        >
          {item.photo_url ? 'Trocar foto' : 'Pôr foto'}
        </button>
        {item.photo_url && (
          <button
            type="button"
            disabled={ocupado}
            onClick={() => void guardar(null)}
            className="rounded-xl border border-white/10 px-3 py-2 text-xs font-bold text-[#C9BCAC] hover:bg-white/[0.05]"
          >
            Tirar foto
          </button>
        )}
        <button
          type="button"
          disabled={ocupado}
          onClick={() => void guardar(undefined, false)}
          className="rounded-xl border border-white/10 px-3 py-2 text-xs font-bold text-[#8b8378] hover:border-[#7a2b2b] hover:text-[#ff9b9b]"
        >
          Arquivar item
        </button>
        <span className="flex-1" />
        <button
          type="button"
          disabled={ocupado || !mudou || nome.trim().length < 2}
          onClick={() => void guardar()}
          className="rounded-xl bg-[#e5a93c] px-4 py-2 text-xs font-black text-black disabled:opacity-40"
        >
          Guardar dados
        </button>
      </div>
      {erro && <Aviso tone="error">{erro}</Aviso>}
    </section>
  );
}

function FolhaNovoItem({
  dados,
  grupos,
  onClose,
  onCreated,
}: {
  dados: EstoqueDados;
  grupos: string[];
  onClose: () => void;
  onCreated: (id: string, nome: string) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [nome, setNome] = useState('');
  const [grupo, setGrupo] = useState('');
  const [unidade, setUnidade] = useState<StockUnit>('un');
  const [custo, setCusto] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function criar() {
    let custoCents: number;
    try {
      custoCents = custo.trim() ? decimalStringToCents(custo.replace(',', '.')) : 0;
    } catch {
      setErro('Custo inválido. Escreve em meticais, por exemplo 75 ou 12,50.');
      return;
    }
    setOcupado(true);
    setErro(null);
    const { data, error } = await supabase.rpc('save_ingredient', {
      p_name: nome.trim(),
      p_cost_cents: custoCents,
      p_unit: unidade,
    });
    if (error || !data) {
      setOcupado(false);
      setErro(stockErrorMessage(error?.message ?? 'sem resposta'));
      return;
    }
    const id = (data as { ingredient_id: string }).ingredient_id;
    if (grupo.trim()) {
      await supabase.rpc('set_ingredient_details', { p_id: id, p_photo_url: null, p_group_name: grupo.trim() });
    }
    setOcupado(false);
    await dados.refresh();
    onCreated(id, nome.trim());
  }

  return (
    <Folha
      title="Novo item de estoque"
      subtitle="Nasce nas duas lojas, ainda sem contagem"
      onClose={onClose}
      footer={
        <button
          type="button"
          disabled={ocupado || nome.trim().length < 2}
          onClick={() => void criar()}
          className="w-full rounded-2xl bg-[#e5a93c] px-4 py-3 text-base font-black text-black disabled:opacity-40"
        >
          Criar item
        </button>
      }
    >
      <div className="space-y-3">
        <label className="block text-xs font-bold text-[#8b8378]">
          Nome
          <input
            value={nome}
            onChange={(event) => setNome(event.target.value.slice(0, 80))}
            autoFocus
            placeholder="Ex.: Carne de hambúrguer, Pão, Massa de pizza"
            className="mt-1 w-full rounded-xl border border-white/10 bg-[#0f0e0c] px-3 py-3 text-sm text-white placeholder:text-[#6f6a62]"
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs font-bold text-[#8b8378]">
            Grupo
            <input
              value={grupo}
              onChange={(event) => setGrupo(event.target.value.slice(0, 40))}
              list="grupos-novo"
              placeholder="Carnes, Bebidas…"
              className="mt-1 w-full rounded-xl border border-white/10 bg-[#0f0e0c] px-3 py-3 text-sm text-white placeholder:text-[#6f6a62]"
            />
            <datalist id="grupos-novo">
              {grupos
                .filter((nomeGrupo) => nomeGrupo !== 'Outros')
                .map((nomeGrupo) => (
                  <option key={nomeGrupo} value={nomeGrupo} />
                ))}
            </datalist>
          </label>
          <label className="block text-xs font-bold text-[#8b8378]">
            Conta-se em
            <select
              value={unidade}
              onChange={(event) => setUnidade(event.target.value as StockUnit)}
              className="mt-1 w-full rounded-xl border border-white/10 bg-[#0f0e0c] px-3 py-3 text-sm text-white"
            >
              <option value="un">unidades</option>
              <option value="g">gramas</option>
              <option value="ml">mililitros</option>
            </select>
          </label>
        </div>
        <label className="block text-xs font-bold text-[#8b8378]">
          Custo de {unidade === 'un' ? 'uma unidade' : `1 ${unidade}`} (MT) — pode ficar para depois
          <input
            value={custo}
            onChange={(event) => setCusto(event.target.value.replace(/[^0-9.,]/g, ''))}
            inputMode="decimal"
            placeholder="por preencher"
            className="mt-1 w-full rounded-xl border border-white/10 bg-[#0f0e0c] px-3 py-3 text-sm text-white placeholder:text-[#6f6a62]"
          />
        </label>
        {erro && <Aviso tone="error">{erro}</Aviso>}
      </div>
    </Folha>
  );
}
