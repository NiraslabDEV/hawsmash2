# CLAUDE.md — HAWSMASH 2.0 · Restaurant OS multi-unidade

> **O que é:** o sistema que passa a correr **todo** o negócio do HAWSMASH — **balcão (POS), delivery,
> levantamento, pagamentos, estoque, caixa e cozinha** — em **duas lojas** (Maputo e Matola), num só painel.
> Motor herdado do **Delivery OS** (instância Casa do Bom Pasteleiro / Babalaza), fundido com tudo o que o
> **HAWSMASH 1.0** já tem em produção.
>
> **Dono do produto:** Niraslab / Leapfrog — Gabriel dos Santos · niraslab.dev@gmail.com
> **Cliente:** Ridwan · HAWSMASH (Maputo + Matola, Moçambique)
>
> Este ficheiro é a **fonte de verdade**. O plano de execução está em **[`ROADMAP.md`](ROADMAP.md)**.
> O plano de **empacotamento** (instalar este motor noutro restaurante) está em
> **[`ROADMAP-PRODUTO.md`](ROADMAP-PRODUTO.md)** — ver §18. As regras de trabalho do agente estão em
> **[`AGENTS.md`](AGENTS.md)** — ler antes de escrever código.

---

## 0. CONTEXTO COMERCIAL (factos fechados — condicionam o âmbito)

| | |
|---|---|
| **Proposta** | `NL-2026-HS-EXP` — "Duas lojas, um só sistema" (`docs/legacy/Proposta-NL-2026-HS-EXP.html`) |
| **Fechado** | **50.000 MT** de implantação (pagamento único) + **20.000 MT/mês** de operação e suporte |
| **Prazo** | **Fase 1 pronta para a abertura das duas lojas** — as duas abrem **no mesmo dia**. Fase 2 até 6 semanas depois |
| **Não negociável na abertura** | **POS de balcão a cobrar** · **cozinha a imprimir** · **caixa a fechar** · **delivery a cair na loja certa** · **estoque a controlar** |
| **Fora de âmbito** | Facturação fiscal certificada (AT), equipamento (é do cliente), integrações de terceiros, 3.ª loja |
| **Equipamento** | PC touch + impressora térmica + gaveta por loja, a cargo do HAWSMASH. Especificação em [`docs/operacao/hardware.md`](docs/operacao/hardware.md) |

**Leitura operacional do preço:** a 20.000 MT/mês pelas duas lojas, **o suporte tem de ser barato de prestar**.
Isso é uma decisão de arquitectura, não de simpatia: o sistema tem de **avisar sozinho quando falha**,
**recuperar sozinho** do que for recuperável e **nunca perder uma venda** por causa de rede, papel ou reinício.
Cada decisão neste ficheiro que parecer "trabalho a mais" existe para não gerar um telefonema às 20h de sábado.

---

## 1. AS QUATRO REGRAS QUE MANDAM EM TUDO

1. **A venda nunca pára.** Impressora, email, pixel, CAPI, realtime e internet são **best-effort**. Nada disso
   pode impedir registar uma venda. Se a rede cair, o POS vende **offline** e sincroniza depois (§7.5).
2. **O preço é do servidor.** O cliente e o POS enviam **ids + quantidades + `client_sale_id`**. O servidor
   recalcula **sempre** a partir da BD. Dinheiro em **centavos inteiros**. Nunca float.
3. **Cada linha pertence a uma loja.** Toda a tabela operacional tem `store_id` e RLS que a faz cumprir.
   Um utilizador da Matola **não consegue** ler nem escrever nada de Maputo. Testado, não assumido (§11.4).
4. **Repetir uma operação não a duplica.** Todo o caminho que cria dinheiro ou papel é **idempotente**:
   `client_sale_id` no POS, `idempotency_key` no webhook, `(order_id, station, kind)` no `print_jobs`.

---

## 2. TOPOLOGIA

| Ambiente | Onde | Branch | Supabase |
|---|---|---|---|
| **LIVE** | `hawsmash.com` | `main` | projecto `hawsmash2-staging` (`pqjoan…`) — a base onde a loja vende desde 22/09 ([ADR 0008](docs/decisions/0008-staging-passa-a-live.md)); **a passar para a org Pro** (PITR + backups) |
| **STAGING** | `*-staging.up.railway.app` | `dev` | **por recriar** — até os terminais passarem para `hawsmash.com/pos`, este endereço serve a base do LIVE |
| **POS / bridge** | mini-PC em cada loja | — | fala com o LIVE + LAN local |

> ⚠️ **Desde 29/09 o `supabase` CLI deste repositório está ligado ao LIVE.** `supabase db push` aplica na
> loja. Até haver staging novo, migration nova passa por revisão e dry-run, fora do horário de loja.

Topologia decidida na [ADR 0008](docs/decisions/0008-staging-passa-a-live.md), que substitui o plano original (LIVE no `hawsmash2`, hoje sem uso). Evidências anteriores em [BLOQUEIOS](BLOQUEIOS.md), B-010 e B-022, e no [plano LIVE](docs/planos/live.md), agora histórico.

### Regra de ouro
```
dev → testar staging → merge main → live
NUNCA editar main directamente. NUNCA correr SQL à mão em produção — só migrations versionadas.
```

> **Diferença deliberada face ao HAWSMASH 1.0:** o 1.0 partilhava um único projecto Supabase entre staging e
> live — qualquer migration ia a produção no instante. **No 2.0 isso acaba.** Staging tem BD própria; migrations
> correm primeiro lá. É a condição para poder mexer no sistema com duas lojas a vender. *(Temporariamente
> suspenso desde 29/09 — ADR 0008: recriar o staging é o próximo passo.)*

---

## 3. STACK (decisões fechadas — mudar só com ADR em `docs/decisions/`)

| Camada | Tecnologia |
|---|---|
| Frontend | Next.js 14 (App Router) + TypeScript |
| UI | Tailwind + shadcn/ui; tema escuro + dourado `--gold #e5a93c`. **A partir da P1 a marca vive na BD** (`brand_settings`); `config/brand.ts` é só o fallback de fábrica (§18.2) |
| Estado | TanStack Query (retry/reconexão) · POS com cache local (IndexedDB) |
| Backend | Supabase (Postgres + RLS + Realtime + Auth + Storage) |
| Validação | Zod em toda a boundary |
| Pagamentos | **Paysuite** (M-Pesa/e-Mola automático, validado em produção) · **M-Pesa directo** da Vodacom, sem gateway pelo meio · **manual por comprovativo** (fallback) · **balcão** (dinheiro/cartão/móvel). Escolhe-se por loja em `stores.payment_provider` |
| Email | SMTP Hostinger (`nodemailer`, route handlers) — a caixa do próprio dono, herdado do 1.0 (ADR 0004). O Railway bloqueia SMTP fora do Pro: com `EMAIL_RELAY_SECRET` sai pela função `email-relay` do Supabase (ADR 0010), com o Resend de reserva (ADR 0009) |
| Impressão | `services/print-bridge` (Node, ESC/POS TCP 9100) — um por loja, 24/7, com **HTTP local na LAN** |
| Monorepo | pnpm workspaces + Turborepo |
| Testes | Vitest (domínio/RLS) + Playwright (e2e do POS e do checkout) |
| Hosting | Railway (web) + Supabase Cloud + mini-PC por loja |

**Regra:** o cliente final (quem come) usa **sempre** o browser. Zero instalação. O **POS** é uma **PWA** —
instala-se no PC touch como aplicação, mas continua a ser web.

---

## 4. ESTRUTURA DO REPOSITÓRIO

O [índice](docs/README.md) reúne operação, módulos, referências e arquivo.
Código em `apps/web/`, `packages/` e `services/print-bridge/`; SQL em `supabase/migrations/`.
[Mapa de arquitectura](docs/desenvolvimento/arquitectura.md).

---

## 5. MULTI-UNIDADE — o coração do 2.0

Uma instância é uma empresa; `store_id` é unidade física, nunca tenant.
Catálogo partilhado; preços efectivos, disponibilidade, numeração e operação por loja.

- O kill switch real é `stores.accepting_orders`; `settings` é só da empresa e não fecha loja nenhuma.
- `slug` e `order_prefix` são imutáveis depois de criados (histórico, cookies, `.env` da bridge).
- Horário, zonas, números de pagamento e provider vivem em `stores`; nunca o mesmo campo nos dois sítios.

[Contrato e gestão de lojas](docs/modulos/lojas.md).

---

## 6. EQUIPA, PERFIS E AUDITORIA

| Perfil | Vê | Pode |
|---|---|---|
| `owner` | **todas** as lojas | tudo: definições, preços, equipa, anulações, consolidado |
| `manager` | as suas lojas | operação completa da loja: aprovar, anular, caixa, sangria, estoque, cardápio |
| `cashier` | a sua loja | vender, imprimir, receber, gaveta **em venda**, o seu caixa; aprovar/recusar pedidos online depois de conferir o comprovativo; marcar esgotado/disponível; contar e dar entrada de estoque no POS (1149). **Não** anula venda paga (decisão do dono, 23 Set) |
| `kitchen` | a sua loja | ver pedidos e avançar preparo (em preparo → pronto). **Não vê dinheiro** — ainda não imposto na BD, B-116 |

Imposto na BD, não no ecrã: `advance_order` por perfil e `confirm_payment` só do servidor (1097), `void_sale` só
manager/owner, comprovativos só da loja e sem cozinha (1099), **desconto manual** só manager/owner e **regras de
promoção, cupões e anular entregue** só owner (1112, 1113). Acções sensíveis gravam `event_log` com actor e loja.
O POS abre a sessão Supabase **de cada operador** por cartão + PIN — nunca uma sessão do terminal.
[Equipa, permissões exigidas e efectivas](docs/modulos/equipa.md).

---

## 7. POS DE BALCÃO — o módulo novo

POS touch, PWA, pagamentos, turnos e fila IndexedDB com `client_sale_id`.
Servidor fixa preços e estado; impressão/rede degradam sem perder a venda.

- `create_counter_sale` é transaccional e idempotente por `client_sale_id`; recalcula preço e troco, baixa stock.
- Anular é `void_sale` (manager/owner, motivo, repõe stock); a venda anulada nunca desaparece. Reimprimir loga.
- Sangria/reforço/despesa levam `p_request_id` (1098). Nunca um `confirm()` do browser em fluxo de venda.
- Descontos no balcão (1113): o POS pré-visualiza, o servidor recalcula **antes** de conferir o pagamento.
  Manual só manager/owner, com motivo. Venda offline com desconto nunca é recusada — fica `needs_review`.
- O POS bate `pos_heartbeat` a cada 60 s (1114) — "ligado" não pode depender de ter vendido. Limiar de
  silêncio por tipo (bridge 5 min, POS 15 min) e o POS só é vigiado com a loja a operar; loja inactiva
  não alerta. Cada `bind_pos_device` cria linha nova em `devices`: o fantasma retira-se com `retire_device`,
  nunca se apaga.
[Fluxos, definições e contrato offline (§7.5 original)](docs/modulos/pos.md) · [promoções](docs/modulos/promocoes.md).

---

## 8. IMPRESSÃO E GAVETA

Uma bridge por loja; fila, ESC/POS TCP ou USB Windows e HTTP local autenticado.
Dois talões completos por defeito; modelos e vias configuráveis (ADR 0007).
[Impressão, gaveta e limites físicos](docs/modulos/impressao.md).

---

## 9. CAIXA (por loja, por turno)

Turno: fundo, movimentos, contagem, diferença e fecho; dinheiro separado dos restantes meios.
Fecho do dia agrega turnos congelados desde o último fecho, com chave de idempotência.
Fecho do dia obrigatório (1128): o dia de trabalho só muda com ele, e sem ele não abre turno noutra data. Com mesa por
pagar não fecha o turno nem o dia. O POS guia a caixa, mas o servidor nunca recusa a venda (Regra 1).
[Caixa e falhas conhecidas](docs/modulos/caixa.md).

**Facturação fiscal (1138, ADR 0013) — desligada por defeito e fora do contrato (§0, B-019).** Com `fiscal_settings.active`,
o gatilho em `payments` emite a Factura-Recibo quando a venda fica paga e a Nota de Crédito quando é anulada; documentos
imutáveis na BD, série por loja. Falhar a factura nunca pára a venda (regra 1). Nunca dizer nem imprimir "certificado"
sem número da AT. [Facturação](docs/modulos/facturacao.md).
**Escritório (1140, 1141, ADR 0014):** a papelada no painel — resumo do mês com IVA, facturas, compras, obrigações, arquivo,
pessoal (só dono) e acesso do contabilista por token opaco. NUIT pedido antes de pagar pela chave da venda; talão fiscal
com `kind = 'fiscal'` (bridge nova). [Escritório](docs/modulos/escritorio.md).

---

## 10. ESTOQUE (por loja)

**Um estoque só (1144):** itens de estoque por loja; a ficha técnica do produto, da variante e do extra diz o
que cada venda tira. Bebida e sobremesa contam 1 por venda. Não há saldo por produto nem "Controlar estoque".
Baixa transaccional na confirmação, reposição na anulação e custo histórico em centavos. Sem estoque a venda
**passa** e o saldo fica negativo (regra 1); site e WhatsApp escondem o que não se faz, o POS avisa e vende.
Contagem do turno (1147): o caixa conta às cegas na abertura e no fecho; o e-mail do fecho diz o que não bate.
Entrada e contagem no painel (1148): cartões com foto e teclado, como no caixa; uma entrega inteira entra num só guardar, sem somar duas vezes.
Estoque no POS (1149): o caixa vê o que o site esconde, dá entrada do que chegou e conta; cada contagem e entrada (POS ou painel) vai ao dono por e-mail, com as movimentações.
Avisos (5 Dez): o Estoque acende amarelo (a acabar, pelo nível "Avisar quando ficar com") ou vermelho (acabou) no POS e no painel, e salta um aviso não modal, uma vez por item e estado em cada aparelho. A pedido da loja, o POS mostra a toda a equipa a quantidade de cada item: a contagem já não é às cegas na prática.
[Estoque, custos e contagens](docs/modulos/estoque.md).

---

## 11. ROBUSTEZ — o programa completo

Preço do servidor, centavos, loja, idempotência, best-effort, auditoria e UTC/Maputo são invariantes.
Realtime só dispara `refetch`; testes e migrations em staging precedem produção.
[Contrato integral §§11.1–11.9](docs/desenvolvimento/robustez.md), [testes](docs/referencia/testes.md) e [pagamentos](docs/modulos/pagamentos.md).

---

## 12. PEDIDO — canais e máquina de estados

Delivery, levantamento, balcão e mesas; transições só por `advance_order`, nunca por update directo.
Papel na aprovação/confirmação é best-effort: falha vira `print.enqueue_failed`, não reverte o pedido (1097).
A máquina pura herdada não é a autoridade de todos os estados actuais.
"Entregue" é final: desfazer um pedido entregue é `void_delivered_order` (só owner, motivo, repõe stock,
pagamentos a `refunded`, turno já fechado fica como fechou — 1112). Apagar continua proibido (§17).
Estafeta (1115): `deliveries` com estado próprio ao lado do pedido; "Levantei" = o antigo "Enviar". Entra por
telefone + PIN com token opaco — **não** é conta Supabase nem perfil, para a RLS da loja não lhe abrir nada.
Taxa creditada uma vez por entrega; pagar em dinheiro é despesa do turno.
Garçom (1122): lança o pedido da mesa no telemóvel (`/garcom`), pelo mesmo caminho de preço, stock e comanda
do balcão. Entra como o estafeta, com telefone + PIN e token opaco. Mini POS (1127): retira artigo dentro do limite
da loja, muda de mesa, pede a conta, reimprime e marca esgotado; cobra só com autorização (`waiters.can_charge`) e
**nunca em notas**, porque a gaveta não sabe o que está na mão dele. Desconto e venda sem mesa ficam no POS.
Conta da mesa (1128, 1129): vive até ao fecho do dia, não até à meia-noite. Nome, telefone e característica são da conta.
Conta por pagar (1151): "Imprimir conta" põe no balcão um resumo com preços e total, marcado "NÃO É RECIBO" — não fecha nada; o recibo sai no FECHAR CONTA.
[Pedidos](docs/modulos/pedidos.md) · [mesas](docs/modulos/mesas.md) · [garçons](docs/modulos/garcons.md) · [estafetas](docs/modulos/estafetas.md).

---

## 13. SITE PÚBLICO (o canal que já factura)

Loja explícita no cardápio/checkout; preço e disponibilidade vêm do servidor.
Quem sai do site para pagar no M-Pesa volta ao **mesmo** pedido, à espera do comprovativo — nunca ao formulário
vazio: o ecrã de pagamento é recuperável por uma nota em `localStorage` (regra 4).
[Site e checkout](docs/modulos/site-checkout.md) · [conta do cliente](docs/modulos/conta-cliente.md).
[Agentes](docs/modulos/agentes.md) preparam revisão; a pessoa conclui o checkout.
**WhatsApp** ([ADR 0012](docs/decisions/0012-pedido-pelo-whatsapp-na-conversa.md)): o pedido faz-se na conversa e nasce no
mesmo `create_order` só pelo botão "Confirmar" de um resumo (idempotente por esse resumo); paga-se por comprovativo,
que entra pela conversa. A IA só interpreta texto livre — os números são sempre do servidor.
[Marketing](docs/modulos/marketing.md) · [promoções](docs/modulos/promocoes.md) · [relatórios](docs/modulos/relatorios.md).
2x1, entrega grátis e cupões por loja: a conta é do servidor nos dois canais e **não acumula** com campanha (1113).

---

## 14. TVs

TV configurada, menu e senhas têm rotas públicas por loja. KDS continua planeado.
Configuração/vídeos/cache por loja; hardware exige ensaio próprio.
[TVs, senhas e KDS](docs/modulos/tvs-kds.md).

---

## 15. MIGRAÇÃO DO HAWSMASH 1.0

O 1.0 vende até ao cutover; dry-run, backup, contagens e reconciliação são obrigatórios.
O importador cobre menos dados do que o plano e tem riscos documentados.
[Plano e alcance real](docs/operacao/migracao.md).

---

## 16. PERGUNTAS EM ABERTO (decidir com o cliente antes da fase respectiva)

Perguntas e decisões iniciais estão [arquivadas sem contactos privados](docs/historico/decisoes-iniciais.md).
O estado vivo está em [BLOQUEIOS](BLOQUEIOS.md), com IDs estáveis e resolvidos no arquivo.
Configuração pendente não equivale a funcionalidade validada.

---

## 17. NÃO FAZER

- ❌ Policy `using (true)` em tabela com `store_id` — isolamento de loja é a regra 3.
- ❌ Confiar no cliente (browser **ou POS**) para preço, taxa, troco, desconto ou estado de pagamento.
- ❌ Float para dinheiro. Centavos inteiros, sempre, via `packages/core/src/money.ts`.
- ❌ Bloquear a venda por causa de impressora, email, pixel, CAPI ou realtime.
- ❌ Criar venda no POS sem `client_sale_id` — é o que impede cobrar duas vezes.
- ❌ Construir estado a partir do payload do realtime (só `refetch`).
- ❌ SQL manual em produção; migration não versionada; editar `main` sem passar por staging.
- ❌ `anon` com SELECT directo em tabela — acesso público só por RPC `SECURITY DEFINER`.
- ❌ URL pública do bucket `payment-proofs` (é privado) — só `createSignedUrl`.
- ❌ Segredo (service key, Paysuite, CAPI, SMTP) em código do cliente.
- ❌ Abrir gaveta sem perfil e sem registo em `event_log`.
- ❌ Apagar venda anulada — anula-se com motivo, nunca se apaga.
- ❌ `tenant_id`, planos comerciais ou gating por plano. `store_id` é unidade física, não inquilino.
- ❌ **Identidade de cliente em código** — nome, cor, logo ou texto de marca dentro de `config/brand.ts`
  ou de um componente. Isso é dado, não ficheiro (§18.2). Travado por
  `config/__tests__/brand-factory.test.ts`.
- ❌ **Nome de cliente em caminhos, tabelas ou variáveis do produto.** O produto não sabe como se
  chama o cliente que o está a usar. Travado por `config/__tests__/nomes-de-cliente.test.ts`.
- ❌ **Perguntas e respostas do chat dentro do código** — são conteúdo de loja, vivem em `chat_topics` (§19).
- ❌ **Frases do upsell, notas rápidas ou meios de pagamento do POS dentro do código** — vivem em
  `store_pos_settings` (§7.7). O código só tem o valor de fábrica, neutro.
- ❌ Avançar fase do ROADMAP com testes vermelhos.

---

## 18. PRODUTO — do HAWSMASH ao Restaurant OS instalável

Uma instância por cliente, com BD/deploy/domínio próprios; código comum sem identidade de cliente.
Marca é dado; actualizações forward-only fora do horário; suporte escalável e observável.
[Regras completas §§18.1–18.5](docs/modulos/aparencia.md) · [plano](ROADMAP-PRODUTO.md).

---

## 19. ATENDIMENTO NO SITE — chat guiado + balcão *(Fase 2 · ideia fechada em 2026-08-28)*

Chat guiado com passagem ao balcão é Fase 2, distinto de MCP/WebMCP.
Nunca trava a venda; isolamento, conteúdo na BD, token opaco e rate-limit são requisitos.
[Regras completas e pendências](docs/planos/atendimento.md).

---
