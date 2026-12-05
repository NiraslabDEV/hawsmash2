'use client';

import { useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { AvisoDeEstoque } from '@/lib/estoque/avisos';
import { formatQty, groupNames, groupOf, normalize, stockState, unitLabel, type StockItem } from '@/lib/estoque/model';
import { faltasNoSite, listaCurta } from '@/lib/estoque/pos';
import type { PosMenuCategory } from '@/lib/pos/offline-store';
import { ContagemTurno, type ModoEstoque } from './contagem-turno';
import { PosIcon } from './pos-icons';

/**
 * O Estoque no POS (1149). A 4 Dez o pão de brioche foi reposto em Maputo mas
 * não no sistema; o site escondeu os burgers todos e ninguém na loja soube.
 *
 * Aqui a equipa vê o que o site está a esconder e porquê, o que está a acabar
 * e quanto há de cada item, dá entrada do que chegou e conta. Cada entrada e
 * contagem manda um e-mail ao dono.
 *
 * As quantidades estão à vista de toda a equipa desde 5 Dez, a pedido da loja.
 * Até aí a contagem era às cegas (1147); a folha de contar continua a não
 * mostrar o número, e o servidor continua a dizer o que não bate.
 */
export function EstoqueTab({
  supabase,
  storeId,
  storeName,
  online,
  categories,
  itens,
  avisos,
  lido,
  onGuardou,
}: {
  supabase: SupabaseClient;
  storeId: string;
  storeName: string;
  online: boolean;
  /** O cardápio do balcão, com o `ingredient_short` do que o site esconde. */
  categories: PosMenuCategory[];
  /** O estoque da loja (`list_store_ingredients`). */
  itens: StockItem[];
  /** A acabar / acabou, já com o que o site esconde. */
  avisos: AvisoDeEstoque[];
  /** Já houve uma leitura do estoque que correu bem. */
  lido: boolean;
  /** Depois de guardar: o cardápio e o estoque voltam a ler-se, para o aviso acompanhar. */
  onGuardou: () => void;
}) {
  const [aberto, setAberto] = useState<ModoEstoque | null>(null);
  const faltas = useMemo(() => faltasNoSite(categories), [categories]);
  const produtosFora = useMemo(() => new Set(faltas.flatMap((falta) => falta.produtos)).size, [faltas]);

  const porNome = useMemo(() => new Map(itens.map((item) => [normalize(item.name), item])), [itens]);
  const nomesNoSite = useMemo(() => new Set(faltas.map((falta) => normalize(falta.item))), [faltas]);
  // Acabou no sistema mas não tira nada do site (ainda não está em nenhuma ficha).
  const acabouForaDoSite = avisos.filter((aviso) => aviso.nivel === 'acabou' && !nomesNoSite.has(normalize(aviso.nome)));
  const aAcabar = avisos.filter((aviso) => aviso.nivel === 'a_acabar');
  // Os nomes que vêm primeiro na entrada: o que o site esconde, depois o que acabou e o que está a acabar.
  const primeiro = useMemo(
    () => [...new Set([...faltas.map((falta) => falta.item), ...avisos.map((aviso) => aviso.nome)])],
    [faltas, avisos],
  );

  const activos = itens.filter((item) => item.active);
  const contados = activos.filter((item) => item.track);
  const porContar = activos.filter((item) => !item.track);
  const grupos = groupNames(contados).map((grupo) => [grupo, contados.filter((item) => groupOf(item) === grupo)] as const);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-1">
      <header>
        <p className="pos-eyebrow">ESTOQUE · {storeName.toUpperCase()}</p>
        <h2 className="pos-title mt-1">Estoque da loja</h2>
        <p className="mt-1 text-sm text-ink-mute">
          Chegou mercadoria? Dá entrada. Contaste? Guarda a contagem. O dono recebe um e-mail de cada vez.
        </p>
      </header>

      {faltas.length > 0 ? (
        <section role="alert" className="rounded-2xl border border-red-400/40 bg-red-500/10 p-4">
          <h3 className="text-lg font-extrabold sm:text-xl">
            O site está a esconder {produtosFora} {produtosFora === 1 ? 'produto' : 'produtos'}
          </h3>
          <p className="mt-1 text-sm text-ink-mute">
            O sistema acha que estes itens acabaram. Se há na loja, dá entrada do que chegou: os produtos voltam ao
            site logo a seguir.
          </p>
          <ul className="mt-3 flex flex-col gap-2">
            {faltas.map((falta) => (
              <li key={falta.item} className="rounded-xl bg-bg2 px-3 py-2.5">
                <strong className="text-base">{falta.item}</strong>
                <span className="block text-sm text-ink-mute">
                  Fora do site: {listaCurta(falta.produtos)}
                </span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            disabled={!online}
            onClick={() => setAberto('entrada')}
            className="pos-btn pos-btn--primary pos-btn--lg mt-3 w-full"
          >
            <PosIcon name="box" size={22} />
            DAR ENTRADA DO QUE CHEGOU
          </button>
        </section>
      ) : (
        <p className="pos-note">Tudo o que é contado está no site: nada escondido por falta de estoque.</p>
      )}

      {acabouForaDoSite.length > 0 && (
        <section aria-labelledby="estoque-acabou" className="rounded-2xl border border-red-400/40 bg-red-500/10 p-4">
          <h3 id="estoque-acabou" className="text-lg font-extrabold text-red-100">
            Acabou: {acabouForaDoSite.length} {acabouForaDoSite.length === 1 ? 'item' : 'itens'}
          </h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {acabouForaDoSite.map((aviso) => (
              <li key={aviso.nome} className="rounded-full bg-red-500/20 px-3 py-1.5 text-sm font-bold text-red-100">
                {aviso.nome}
                <Quantidade item={porNome.get(normalize(aviso.nome))} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {aAcabar.length > 0 && (
        <section aria-labelledby="estoque-a-acabar" className="rounded-2xl border border-amber-300/50 bg-amber-400/10 p-4">
          <h3 id="estoque-a-acabar" className="text-lg font-extrabold text-amber-100">
            A acabar: {aAcabar.length} {aAcabar.length === 1 ? 'item' : 'itens'}
          </h3>
          <p className="mt-1 text-sm text-ink-mute">Ainda há, mas pouco. Avisa o gerente para encomendar.</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {aAcabar.map((aviso) => (
              <li key={aviso.nome} className="rounded-full bg-amber-400/20 px-3 py-1.5 text-sm font-bold text-amber-100">
                {aviso.nome}
                <Quantidade item={porNome.get(normalize(aviso.nome))} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {!online && (
        <p role="alert" className="pos-note pos-note--warn">
          Sem ligação. Entradas e contagens precisam de internet — as vendas continuam.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          disabled={!online}
          onClick={() => setAberto('entrada')}
          className="pos-btn !min-h-36 !flex-col !gap-2 !rounded-[18px] !p-5 text-center"
        >
          <PosIcon name="box" size={34} />
          <span className="text-xl font-extrabold">Chegou mercadoria</span>
          <span className="text-sm font-normal text-ink-mute">Soma ao que já havia: pão, carne, batata, bebidas…</span>
        </button>
        <button
          type="button"
          disabled={!online}
          onClick={() => setAberto('contagem')}
          className="pos-btn !min-h-36 !flex-col !gap-2 !rounded-[18px] !p-5 text-center"
        >
          <PosIcon name="check" size={34} />
          <span className="text-xl font-extrabold">Contar estoque</span>
          <span className="text-sm font-normal text-ink-mute">Diz quanto há agora. O sistema passa a ter esse número.</span>
        </button>
      </div>

      <section aria-labelledby="estoque-na-loja" className="flex flex-col gap-3">
        <h3 id="estoque-na-loja" className="pos-eyebrow !text-sm">
          O QUE HÁ NA LOJA
        </h3>
        {!lido && itens.length === 0 ? (
          <p className="pos-note">A ler o estoque…</p>
        ) : contados.length === 0 ? (
          <p className="pos-note">Ainda nada é contado nesta loja. Faz uma contagem para o sistema saber quanto há.</p>
        ) : (
          grupos.map(([grupo, lista]) => (
            <div key={grupo} className="flex flex-col gap-2">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-ink-mute">
                {grupo} · {lista.length}
              </p>
              <ul className="grid gap-2 sm:grid-cols-2">
                {lista.map((item) => (
                  <CartaoDoItem key={item.ingredient_id} item={item} />
                ))}
              </ul>
            </div>
          ))
        )}
        {porContar.length > 0 && (
          <p className="text-sm text-ink-mute">
            Ainda não contados ({porContar.length}): {listaCurta(porContar.map((item) => item.name), 6)}. Sem contagem,
            as vendas não os baixam nem avisam.
          </p>
        )}
      </section>

      {aberto && (
        <ContagemTurno
          supabase={supabase}
          storeId={storeId}
          kind="spot"
          sessionId={null}
          online={online}
          modo={aberto}
          primeiro={primeiro}
          onClose={() => {
            setAberto(null);
            onGuardou();
          }}
        />
      )}
    </div>
  );
}

const TOM: Record<'muted' | 'ok' | 'warn' | 'danger', { cartao: string; etiqueta: string }> = {
  muted: { cartao: 'border-white/[0.07] bg-bg2', etiqueta: 'text-ink-mute' },
  ok: { cartao: 'border-white/[0.07] bg-bg2', etiqueta: 'text-emerald-300' },
  warn: { cartao: 'border-amber-300/60 bg-amber-400/10', etiqueta: 'text-amber-200' },
  danger: { cartao: 'border-red-400/60 bg-red-500/10', etiqueta: 'text-red-200' },
};

function CartaoDoItem({ item }: { item: StockItem }) {
  const estado = stockState(item);
  const tom = TOM[estado.tone];
  const etiqueta =
    estado.state === 'negativo'
      ? 'Abaixo de zero · conta já'
      : estado.state === 'baixo'
        ? `A acabar · avisa com ${item.low_qty}`
        : estado.label;
  return (
    <li className={`flex items-center gap-3 rounded-2xl border p-2.5 ${tom.cartao}`} data-estado={estado.state}>
      <FotoDoItem item={item} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-base font-bold">{item.name}</p>
        <p className={`text-xs font-bold uppercase tracking-wide ${tom.etiqueta}`}>{etiqueta}</p>
      </div>
      <div className="shrink-0 text-right">
        <span
          className={`pos-num block text-3xl font-extrabold leading-none ${
            estado.tone === 'danger' ? 'text-red-200' : estado.tone === 'warn' ? 'text-amber-200' : 'text-ink'
          }`}
        >
          {formatQty(item.qty)}
        </span>
        <span className="text-[11px] text-ink-mute">{unitLabel(item.unit, item.qty)}</span>
      </div>
    </li>
  );
}

function FotoDoItem({ item }: { item: StockItem }) {
  if (item.photo_url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={item.photo_url}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        className="h-14 w-14 shrink-0 rounded-xl bg-black/30 object-contain p-1"
      />
    );
  }
  const iniciais = item.name
    .replace(/[(),·]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((palavra) => palavra[0]?.toUpperCase() ?? '')
    .join('');
  return (
    <span aria-hidden className="grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-black/30 text-lg font-black text-gold/80">
      {iniciais || '?'}
    </span>
  );
}

/** " · 8 unidades" ao lado do nome, quando o estoque já foi lido. */
function Quantidade({ item }: { item: StockItem | undefined }) {
  if (!item || !item.track) return null;
  return (
    <span className="pos-num font-normal opacity-80">
      {' · '}
      {formatQty(item.qty)} {unitLabel(item.unit, item.qty)}
    </span>
  );
}
