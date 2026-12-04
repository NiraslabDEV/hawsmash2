'use client';

import { useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

import { faltasNoSite, listaCurta } from '@/lib/estoque/pos';
import type { PosMenuCategory } from '@/lib/pos/offline-store';
import { ContagemTurno, type ModoEstoque } from './contagem-turno';
import { PosIcon } from './pos-icons';

/**
 * O Estoque no POS (1149). A 4 Dez o pão de brioche foi reposto em Maputo mas
 * não no sistema; o site escondeu os burgers todos e ninguém na loja soube.
 *
 * Aqui a equipa vê o que o site está a esconder e porquê, dá entrada do que
 * chegou e conta. A contagem continua às cegas (1147): o número do sistema não
 * aparece — só o que ele acha que acabou. Cada entrada e contagem manda um
 * e-mail ao dono.
 */
export function EstoqueTab({
  supabase,
  storeId,
  storeName,
  online,
  categories,
  onGuardou,
}: {
  supabase: SupabaseClient;
  storeId: string;
  storeName: string;
  online: boolean;
  /** O cardápio do balcão, com o `ingredient_short` do que o site esconde. */
  categories: PosMenuCategory[];
  /** Depois de guardar: o cardápio volta a ler-se, para o aviso acompanhar. */
  onGuardou: () => void;
}) {
  const [aberto, setAberto] = useState<ModoEstoque | null>(null);
  const faltas = useMemo(() => faltasNoSite(categories), [categories]);
  const itensEmFalta = useMemo(() => faltas.map((falta) => falta.item), [faltas]);
  const produtosFora = useMemo(() => new Set(faltas.flatMap((falta) => falta.produtos)).size, [faltas]);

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

      {aberto && (
        <ContagemTurno
          supabase={supabase}
          storeId={storeId}
          kind="spot"
          sessionId={null}
          online={online}
          modo={aberto}
          primeiro={itensEmFalta}
          onClose={() => {
            setAberto(null);
            onGuardou();
          }}
        />
      )}
    </div>
  );
}
