'use client';

/**
 * Estoque → Entrada e Contagem (1148).
 *
 * O mesmo gesto do caixa: cartões com foto, toca-se no cartão e escreve-se no
 * teclado ao lado (no telemóvel, o teclado sobe do fundo). "OK · seguinte"
 * passa ao próximo cartão por preencher.
 *
 *   · Entrada  — o número SOMA ao que há. Uma entrega do fornecedor inteira de
 *                uma vez, com nota; repetir o "Guardar" não soma duas vezes.
 *   · Contagem — o número PASSA A SER o que há. Um item nunca contado passa a
 *                ser controlado; o que fica em branco não mexe.
 *
 * Grava numa chamada só: ou entra tudo, ou nada. Quem decide é a BD.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { avisarDonoDoEstoque } from '@/lib/estoque/avisar-dono';
import {
  entradaResumo,
  lancarEntries,
  lancarErrorMessage,
  lancarItems,
  lancarPreview,
  quickAdd,
  type ModoLancar,
} from '@/lib/estoque/lancar';
import { QUICK_ADDS, filterItems, formatQty, groupNames, groupOf, unitLabel, type StockItem } from '@/lib/estoque/model';
import { nextToCount, pressCountKey } from '@/lib/estoque/turno';
import { createClient } from '@/utils/supabase/client';

import type { EstoqueDados } from './page';
import { Aviso, Chip, Foto } from './ui';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'];

const TEXTO: Record<ModoLancar, { intro: string; vazio: string; pergunta: string; guardar: string }> = {
  entrada: {
    intro: 'Chegou mercadoria? Toca em cada item e escreve quanto chegou — soma ao que já há.',
    vazio: 'escreve quanto chegou',
    pergunta: 'Quanto chegou?',
    guardar: 'Guardar entrada',
  },
  contagem: {
    intro: 'Conta o que há e escreve o número — passa a ser o que o sistema tem. O que deixares em branco fica como está.',
    vazio: 'escreve quantos contaste',
    pergunta: 'Quantos há?',
    guardar: 'Guardar contagem',
  },
};

type AvisoState = { tone: 'ok' | 'error' | 'info'; text: string } | null;

type ReceiptItem = { name: string; qty: number; qty_after: number };

export default function LancarCartoes({
  dados,
  modo,
  onContar,
}: {
  dados: EstoqueDados;
  modo: ModoLancar;
  /** Leva à Contagem (a entrada só mostra itens já contados). */
  onContar?: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [values, setValues] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [painel, setPainel] = useState(false);
  const [busca, setBusca] = useState('');
  const [grupo, setGrupo] = useState<string | null>(null);
  const [soPorContar, setSoPorContar] = useState(false);
  const [nota, setNota] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<AvisoState>(null);
  const request = useRef<{ signature: string; id: string } | null>(null);

  const itens = useMemo(() => lancarItems(dados.items, modo), [dados.items, modo]);
  const grupos = useMemo(() => groupNames(itens), [itens]);
  const secoes = useMemo(() => {
    const visiveis = filterItems(itens, {
      search: busca,
      group: grupo,
      filter: soPorContar ? 'nao_contados' : 'todos',
    });
    return grupos
      .map((nome) => [nome, visiveis.filter((item) => groupOf(item) === nome)] as const)
      .filter(([, lista]) => lista.length > 0);
  }, [busca, grupo, grupos, itens, soPorContar]);
  const ordem = useMemo(() => secoes.flatMap(([, lista]) => lista.map((item) => item.ingredient_id)), [secoes]);
  const entries = useMemo(() => lancarEntries(itens, values, modo), [itens, modo, values]);
  const preenchidos = Object.values(values).filter((value) => value.trim() !== '').length;
  const escolhido = itens.find((item) => item.ingredient_id === selected) ?? null;
  const porContar = modo === 'entrada' ? dados.items.filter((item) => item.active && !item.track).length : 0;
  const texto = TEXTO[modo];

  // O primeiro cartão começa escolhido: no computador escreve-se logo.
  const primeiro = ordem[0] ?? null;
  useEffect(() => {
    if (!selected && primeiro) setSelected(primeiro);
  }, [primeiro, selected]);

  useEffect(() => {
    if (!selected) return;
    document.getElementById(`lancar-${selected}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected]);

  const press = useCallback(
    (key: string) => {
      if (!selected) return;
      setValues((current) => ({ ...current, [selected]: pressCountKey(current[selected] ?? '', key) }));
    },
    [selected],
  );

  const somar = useCallback(
    (amount: number) => {
      if (!selected) return;
      setValues((current) => ({ ...current, [selected]: quickAdd(current[selected] ?? '', amount) }));
    },
    [selected],
  );

  const seguinte = selected ? nextToCount(ordem, selected, values) : null;

  const advance = useCallback(() => {
    if (seguinte) setSelected(seguinte);
    else setPainel(false);
  }, [seguinte]);

  function escolher(id: string) {
    setSelected(id);
    setPainel(true);
  }

  // Teclado físico: algarismos para o cartão escolhido, Enter passa ao seguinte.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const alvo = event.target as HTMLElement | null;
      if (alvo && (alvo.tagName === 'INPUT' || alvo.tagName === 'TEXTAREA' || alvo.isContentEditable)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (/^\d$/.test(event.key)) press(event.key);
      else if (event.key === 'Backspace') press('⌫');
      else if (event.key === 'Delete') press('C');
      else if (event.key === 'Enter') advance();
      else if (event.key === 'Escape' && painel) setPainel(false);
      else return;
      event.preventDefault();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [advance, painel, press]);

  /** O mesmo pedido mantém a mesma chave: um duplo toque não soma duas vezes. */
  function requestId(): string {
    const signature = JSON.stringify([dados.storeId, entries, nota.trim()]);
    if (request.current?.signature !== signature) {
      request.current = { signature, id: crypto.randomUUID() };
    }
    return request.current.id;
  }

  async function guardar() {
    if (ocupado || entries.length === 0) return;
    setOcupado(true);
    setAviso(null);
    const { data, error } =
      modo === 'entrada'
        ? await supabase.rpc('receive_store_ingredients', {
            p_store_id: dados.storeId,
            p_entries: entries,
            p_note: nota.trim() || null,
            p_request_id: requestId(),
          })
        : await supabase.rpc('count_store_ingredients', {
            p_store_id: dados.storeId,
            p_counts: entries,
            p_note: 'Contagem geral',
          });
    setOcupado(false);
    if (error) {
      setAviso({ tone: 'error', text: lancarErrorMessage(error.message) });
      return;
    }
    // O dono recebe a contagem ou a entrada por e-mail (1149). Best-effort.
    avisarDonoDoEstoque(data);

    if (modo === 'entrada') {
      const lista = ((data as { items?: ReceiptItem[] } | null)?.items ?? []).map(
        (row) => `${row.name} +${row.qty} → ${formatQty(row.qty_after)}`,
      );
      const resto = lista.length > 4 ? ` e mais ${lista.length - 4}` : '';
      setAviso({
        tone: 'ok',
        text: `Entrada guardada em ${dados.storeName}: ${lista.slice(0, 4).join(' · ')}${resto}.`,
      });
    } else {
      const resultado = data as { counted: number; changed: number };
      setAviso({
        tone: 'ok',
        text: `Contagem de ${dados.storeName} guardada: ${resultado.counted} ${resultado.counted === 1 ? 'item' : 'itens'}, ${resultado.changed} com o número corrigido.`,
      });
    }
    setValues({});
    setNota('');
    setPainel(false);
    request.current = null;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    await dados.refresh();
  }

  async function copiarLista() {
    const linhas = [`Contagem ${dados.storeName} — escreve quantos há de cada:`, ''];
    for (const nome of groupNames(itens)) {
      linhas.push(`*${nome}*`);
      for (const item of itens.filter((entry) => groupOf(entry) === nome)) {
        linhas.push(`${item.name} (${unitLabel(item.unit, 2)}): ____`);
      }
      linhas.push('');
    }
    try {
      await navigator.clipboard.writeText(linhas.join('\n').trim());
      setAviso({ tone: 'info', text: 'Lista copiada — cola no WhatsApp de quem vai contar.' });
    } catch {
      setAviso({ tone: 'error', text: 'O browser não deixou copiar. Tenta outra vez.' });
    }
  }

  const resumo =
    modo === 'entrada'
      ? entradaResumo(entries)
      : preenchidos === 0
        ? 'Toca num cartão e escreve quantos contaste.'
        : `${preenchidos} ${preenchidos === 1 ? 'contado' : 'contados'} · ${entries.length} ${entries.length === 1 ? 'muda' : 'mudam'} o estoque`;

  return (
    <div className="space-y-5 pb-36 sm:pb-28">
      <section className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-sm text-[#C9BCAC]">
          <strong className="text-white">{dados.storeName}</strong> · {texto.intro}
        </p>
        {modo === 'contagem' && (
          <button
            type="button"
            onClick={() => void copiarLista()}
            className="rounded-xl border border-white/10 px-3 py-2 text-xs font-bold text-[#C9BCAC] hover:bg-white/[0.05]"
          >
            Copiar lista para o WhatsApp
          </button>
        )}
      </section>

      {aviso && <Aviso tone={aviso.tone}>{aviso.text}</Aviso>}

      {porContar > 0 && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#8b8378]">
          <span>
            {porContar} {porContar === 1 ? 'item ainda não é contado e não aparece' : 'itens ainda não são contados e não aparecem'}{' '}
            aqui — a entrada soma a um número que já foi contado.
          </span>
          {onContar && (
            <button type="button" onClick={onContar} className="font-bold text-[#e5a93c] hover:underline">
              Contar agora →
            </button>
          )}
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-6">
          <section className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={busca}
                onChange={(event) => setBusca(event.target.value)}
                placeholder="Procurar item…"
                aria-label="Procurar item"
                className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-[#141210] px-4 py-3 text-sm text-white placeholder:text-[#6f6a62]"
              />
              {modo === 'contagem' && (
                <Chip active={soPorContar} onClick={() => setSoPorContar(!soPorContar)}>
                  Nunca contados
                </Chip>
              )}
            </div>
            {grupos.length > 1 && (
              <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Grupo">
                <Chip active={grupo === null} onClick={() => setGrupo(null)}>
                  Tudo
                </Chip>
                {grupos.map((nome) => (
                  <Chip key={nome} active={grupo === nome} onClick={() => setGrupo(grupo === nome ? null : nome)}>
                    {nome}
                  </Chip>
                ))}
              </div>
            )}
          </section>

          {secoes.map(([nome, lista]) => (
            <section key={nome} className="space-y-2.5">
              <h2 className="text-xs font-black uppercase tracking-[0.16em] text-[#8b8378]">{nome}</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {lista.map((item) => (
                  <Cartao
                    key={item.ingredient_id}
                    item={item}
                    modo={modo}
                    value={values[item.ingredient_id] ?? ''}
                    selected={item.ingredient_id === selected}
                    onSelect={() => escolher(item.ingredient_id)}
                  />
                ))}
              </div>
            </section>
          ))}

          {secoes.length === 0 && (
            <p className="rounded-2xl border border-white/[0.08] px-4 py-8 text-center text-sm text-[#8b8378]">
              {itens.length === 0
                ? 'Ainda não há itens contados nesta loja. Começa pela Contagem.'
                : soPorContar
                  ? 'Todos os itens já foram contados nesta loja.'
                  : 'Nada corresponde a esta procura.'}
            </p>
          )}
        </div>

        <aside
          aria-label="Teclado"
          className={`${
            painel ? 'fixed inset-x-0 bottom-0 z-50 max-h-[82dvh] overflow-y-auto rounded-t-3xl border-t' : 'hidden'
          } border-white/[0.1] bg-[#14110F] p-4 shadow-[0_-18px_60px_rgba(0,0,0,0.6)] lg:sticky lg:inset-auto lg:top-4 lg:z-auto lg:block lg:max-h-none lg:self-start lg:overflow-visible lg:rounded-3xl lg:border lg:shadow-none`}
        >
          <Painel
            item={escolhido}
            modo={modo}
            value={selected ? (values[selected] ?? '') : ''}
            pergunta={texto.pergunta}
            vazio={texto.vazio}
            temSeguinte={seguinte !== null}
            onPress={press}
            onQuick={somar}
            onNext={advance}
            onClose={() => setPainel(false)}
          />
        </aside>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-white/[0.08] bg-[#0f0e0c]/95 px-4 py-3 backdrop-blur lg:left-64">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 sm:flex-nowrap sm:gap-3">
          <p className="min-w-0 flex-1 text-sm text-[#8b8378]">{resumo}</p>
          {modo === 'entrada' && (
            <input
              value={nota}
              onChange={(event) => setNota(event.target.value.slice(0, 200))}
              placeholder="Fornecedor ou nota (opcional)"
              aria-label="Fornecedor ou nota da entrada"
              className="order-last w-full rounded-xl border border-white/10 bg-[#141210] px-3 py-2.5 text-sm text-white placeholder:text-[#6f6a62] sm:order-none sm:w-64"
            />
          )}
          {preenchidos > 0 && (
            <button
              type="button"
              onClick={() => {
                setValues({});
                setAviso(null);
              }}
              className="whitespace-nowrap rounded-xl border border-white/10 px-3 py-2.5 text-sm font-bold text-[#C9BCAC]"
            >
              Limpar
            </button>
          )}
          <button
            type="button"
            disabled={ocupado || entries.length === 0}
            onClick={() => void guardar()}
            className="whitespace-nowrap rounded-xl bg-[#e5a93c] px-5 py-2.5 text-sm font-black text-black disabled:opacity-40"
          >
            {ocupado ? 'A guardar…' : `${texto.guardar}${entries.length ? ` (${entries.length})` : ''}`}
          </button>
        </div>
      </div>
    </div>
  );
}

function Cartao({
  item,
  modo,
  value,
  selected,
  onSelect,
}: {
  item: StockItem;
  modo: ModoLancar;
  value: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const preview = lancarPreview(item, value, modo);
  const escrito = preview.after !== null;
  return (
    <button
      id={`lancar-${item.ingredient_id}`}
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={`${item.name}${escrito ? ` — ${modo === 'entrada' ? `mais ${value}` : `contei ${value}`}` : ''}`}
      className={`relative flex scroll-mb-[64dvh] scroll-mt-4 flex-col overflow-hidden rounded-3xl border bg-[#17130f] text-left transition lg:scroll-mb-28 ${
        selected
          ? 'border-[#e5a93c] shadow-[0_0_0_3px_rgba(229,169,60,0.25)]'
          : escrito
            ? 'border-[#e5a93c]/40'
            : 'border-white/[0.08] hover:border-white/20'
      }`}
    >
      <span className="relative block aspect-[4/3] bg-[radial-gradient(circle_at_50%_40%,#2a2118,#120f0c)]">
        <Foto src={item.photo_url} name={item.name} className="h-full w-full" />
        {escrito && (
          <span className="absolute right-2 top-2 rounded-full bg-[#e5a93c] px-2.5 py-1 text-sm font-black tabular-nums text-black shadow-[0_4px_14px_rgba(0,0,0,0.45)]">
            {modo === 'entrada' ? `+${value}` : value}
          </span>
        )}
      </span>
      <span className="flex flex-1 flex-col gap-1 px-3 pb-3 pt-2.5">
        <span className="line-clamp-2 text-sm font-bold leading-snug text-white">{item.name}</span>
        <span className="mt-auto text-xs text-[#8b8378]">
          <Linha item={item} modo={modo} after={preview.after} difference={preview.difference} />
        </span>
      </span>
    </button>
  );
}

function Linha({
  item,
  modo,
  after,
  difference,
}: {
  item: StockItem;
  modo: ModoLancar;
  after: number | null;
  difference: number | null;
}) {
  const tem = (
    <span className={item.qty < 0 ? 'font-bold text-[#ffb0b0]' : 'text-[#C9BCAC]'}>{formatQty(item.qty)}</span>
  );
  if (modo === 'entrada') {
    return after === null ? (
      <>tem {tem} {unitLabel(item.unit, item.qty)}</>
    ) : (
      <>
        tem {tem} → fica <span className="font-black text-[#a8e0b6]">{formatQty(after)}</span>
      </>
    );
  }
  if (!item.track) {
    return after === null ? (
      <span className="text-[#e5a93c]">nunca contado</span>
    ) : (
      <span className="text-[#a8e0b6]">passa a ser contado</span>
    );
  }
  if (difference === null) return <>o sistema diz {tem}</>;
  return (
    <>
      o sistema diz {tem}{' '}
      <span className={`font-bold ${difference === 0 ? 'text-[#a8e0b6]' : difference > 0 ? 'text-[#a8e0b6]' : 'text-[#ffb0b0]'}`}>
        {difference === 0 ? '· bate' : `(${difference > 0 ? '+' : '−'}${Math.abs(difference)})`}
      </span>
    </>
  );
}

function Painel({
  item,
  modo,
  value,
  pergunta,
  vazio,
  temSeguinte,
  onPress,
  onQuick,
  onNext,
  onClose,
}: {
  item: StockItem | null;
  modo: ModoLancar;
  value: string;
  pergunta: string;
  vazio: string;
  temSeguinte: boolean;
  onPress: (key: string) => void;
  onQuick: (amount: number) => void;
  onNext: () => void;
  onClose: () => void;
}) {
  if (!item) {
    return <p className="px-2 py-10 text-center text-sm text-[#8b8378]">Toca num cartão para começar.</p>;
  }
  const preview = lancarPreview(item, value, modo);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <span className="block h-14 w-14 shrink-0 overflow-hidden rounded-2xl bg-[radial-gradient(circle_at_50%_40%,#2a2118,#120f0c)]">
          <Foto src={item.photo_url} name={item.name} className="h-full w-full !p-1 !text-base" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#8b8378]">{pergunta}</p>
          <p className="truncate text-base font-black text-white">{item.name}</p>
          <p className="text-xs text-[#8b8378]">
            {item.track ? (
              <>
                {modo === 'entrada' ? 'tem agora' : 'o sistema diz'}{' '}
                <span className={item.qty < 0 ? 'font-bold text-[#ffb0b0]' : 'text-[#C9BCAC]'}>
                  {formatQty(item.qty)} {unitLabel(item.unit, item.qty)}
                </span>
              </>
            ) : (
              <span className="text-[#e5a93c]">nunca contado nesta loja</span>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar teclado"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.06] text-lg text-[#C9BCAC] lg:hidden"
        >
          ×
        </button>
      </div>

      <div
        className="rounded-2xl border border-white/[0.08] bg-[#0f0e0c] px-4 py-3 text-center"
        aria-live="polite"
      >
        <p
          className={`text-5xl font-black tabular-nums leading-none ${
            value ? (modo === 'entrada' ? 'text-[#e5a93c]' : 'text-white') : 'text-[#3d3934]'
          }`}
        >
          {value ? (modo === 'entrada' ? `+${value}` : value) : '0'}
        </p>
        <p className="mt-2 text-xs text-[#8b8378]">
          {preview.after === null ? (
            vazio
          ) : modo === 'entrada' ? (
            <>
              fica com <span className="font-black text-[#a8e0b6]">{formatQty(preview.after)}</span>{' '}
              {unitLabel(item.unit, preview.after)}
            </>
          ) : preview.difference === null ? (
            <span className="text-[#a8e0b6]">passa a ser contado</span>
          ) : preview.difference === 0 ? (
            <span className="text-[#a8e0b6]">bate com o sistema</span>
          ) : (
            <span className={preview.difference > 0 ? 'text-[#a8e0b6]' : 'text-[#ffb0b0]'}>
              {preview.difference > 0 ? 'sobram' : 'faltam'} {Math.abs(preview.difference)} face ao sistema
            </span>
          )}
        </p>
      </div>

      {modo === 'entrada' && (
        <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Somar">
          {QUICK_ADDS.map((amount) => (
            <button
              key={amount}
              type="button"
              onClick={() => onQuick(amount)}
              className="rounded-xl border border-[#e5a93c]/30 bg-[#e5a93c]/[0.08] py-2 text-sm font-black text-[#e5a93c] transition hover:bg-[#e5a93c]/20 active:scale-95"
            >
              +{amount}
            </button>
          ))}
        </div>
      )}

      <div className="grid grid-cols-3 gap-1.5">
        {KEYS.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => onPress(key)}
            aria-label={key === 'C' ? 'Apagar tudo' : key === '⌫' ? 'Apagar um' : key}
            className={`h-12 rounded-2xl text-2xl font-black transition active:scale-95 ${
              key === 'C' || key === '⌫'
                ? 'bg-white/[0.04] text-lg text-[#8b8378] hover:bg-white/[0.08]'
                : 'bg-white/[0.07] text-white hover:bg-white/[0.12]'
            }`}
          >
            {key}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={onNext}
        className="w-full rounded-2xl bg-[#e5a93c] py-3.5 text-base font-black text-black transition hover:brightness-110 active:scale-[0.99]"
      >
        {temSeguinte ? 'OK · seguinte →' : 'OK'}
      </button>
    </div>
  );
}
