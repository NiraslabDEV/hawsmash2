# Estoque, ingredientes e ficha técnica

**Um estoque só (1144, Dezembro de 2026).** Tudo o que se conta é um **item de estoque** — a carne RAW, o pão
de brioche, a lata de Coca-Cola Zero. A **ficha técnica** diz quanto cada produto, variante e extra gasta, e a
venda desconta por ela. Não há outro saldo: o antigo "estoque por produto" (`store_items.track_stock/stock_qty`)
e o "Controlar estoque" do Cardápio foram retirados, porque dois saldos para a mesma coisa acabavam sempre por
discordar. `/estoque` tem cinco abas: **Estoque** (cartões com foto), **Entrada**, **Contagem**, **Ficha técnica**
e **Custos (CMV)**.

## As regras

1. **A ficha manda.** Um Classic HAW gasta 1 pão + 1 carne RAW; um Double WAGYU gasta 1 pão + 2 carnes WAGYU.
   Linha sem variante vale para todas (pão, queijo); linha com variante só para ela (a carne). Soma-se.
2. **O extra também tem ficha** (`menu_addons.ingredient_id/ingredient_qty`). "+ Macon" num burger tira 1
   Macon. O mesmo extra repete-se em cada produto; o painel liga-os todos de uma vez, por nome e preço — o
   Macon do burger (50 MT) e o da pizza (100 MT) são porções diferentes.
3. **O que se compra feito conta 1 por venda.** Bebidas e sobremesas não têm receita: `create_product_stock_items`
   cria um item com o nome do produto (um por variante: "Coca-Cola · Zero") e a ficha de 1 unidade.
4. **A venda nunca pára por estoque (regra 1).** Vender com o saldo a zero passa: o saldo fica **negativo**, fica
   registado (`order.ingredient_insufficient`) e o cartão pede "Conta já". Negativo não é erro do sistema — é
   mercadoria que entrou sem ser registada, ou contagem atrasada. A acção é contar.
5. **Site e WhatsApp escondem o que não se faz.** Com um item contado abaixo do que a ficha pede, o `get_menu`
   público esconde o produto (ou só a variante: sem RAW, o Classic continua à venda em WAGYU). O POS e o garçom
   vêem tudo, com a etiqueta "Estoque 0 · Carne RAW", e podem vender — a pessoa ao balcão vê a cozinha.
6. **Só baixa o que é contado.** Um item nunca contado (`track = false`) entra no custo mas não baixa nem esconde
   nada. Contar liga o controlo: a primeira contagem é o arranque.
7. **Custo, ficha, nome e foto são do dono; lançar perda e acertar é do gerente.** Contar e dar entrada do que
   chegou também é do caixa, no POS (1147, 1149) — só itens já contados; ligar um item novo é do painel. O caixa
   marca esgotado/disponível no POS (1061). Cada contagem e entrada vai ao dono por e-mail (1149).

| Dado | Âmbito |
|---|---|
| `ingredients` | Item de estoque: nome, unidade, custo em centavos, foto, grupo. Catálogo da empresa |
| `store_ingredients` | `track`, quantidade (pode ser negativa) e limiar de aviso, por loja |
| `recipe_items` | Ficha: produto, variante opcional, item, quantidade |
| `menu_addons.ingredient_id` | Ficha do extra |
| `ingredient_movements` | O livro: venda, anulação, entrada, perda, contagem, ajuste — com saldo depois e autor |
| `order_items.cost_cents` | Custo da linha no momento da venda (inclui extras). Não muda se o custo mudar amanhã |
| `store_items.track_stock/stock_qty` | **Retirado (1144).** Fica a `false`; `set_stock_tracking(true)` recusa |

## Consumo e reposição

Balcão, aprovação manual, confirmação digital e mesas consomem na transacção que confirma a venda, por
`private.order_line_ingredient_needs` (ficha da linha + extras, resolvidos pelo nome guardado na linha). A
anulação repõe o que foi consumido, uma só vez, pelos movimentos registados. Não se corrige estoque apagando
movimentos: uma correcção é outro movimento, com motivo.

**Limite conhecido:** retirar um artigo de uma mesa aberta (1102, mini POS do garçom 1127) repõe a ficha do
produto mas **não** a do extra. Raro, e a contagem seguinte corrige. Registado em [BLOQUEIOS](../../BLOQUEIOS.md).

## Operação e RPCs

| Acção | RPCs |
|---|---|
| Ver o estoque da loja | `list_store_ingredients`, `list_ingredient_movements` |
| Entrada, perda, ajuste | `adjust_store_ingredient` (`receive`, `waste`, `manual`, `count`) |
| Contar (um ou a loja inteira) | `count_store_ingredients` — liga o controlo, corrige negativos, tudo-ou-nada; desde a 1149 guarda a contagem em `stock_counts` (`spot`) e devolve `count_id` |
| Entrada de mercadoria em lote (1148) | `receive_store_ingredients` — soma, tudo-ou-nada, idempotente por `p_request_id`, guarda a entrega em `stock_receipts`; desde a 1149 também o caixa da loja |
| E-mail "Estoque actualizado" (1149) | `stock_update_report` — só `service_role`, chamado pela rota `/api/emails/send-stock-email` |
| Aviso de "a acabar" | `set_ingredient_tracking` |
| Item: nome, custo, unidade | `save_ingredient` (dono) |
| Item: foto e grupo | `set_ingredient_details` (dono) |
| Ficha do produto | `list_recipes`, `save_recipe_item`, `delete_recipe_item` (dono) |
| Ficha do extra | `link_addons_to_ingredient` (dono) |
| Bebidas/sobremesas 1 por venda | `create_product_stock_items` (dono) |
| Esgotar/restabelecer no balcão | `set_item_availability` |
| Margem | `report_cmv` |
| Contagem do turno no caixa (1147) | `list_shift_count_items`, `check_shift_count`, `record_shift_count`, `shift_stock_report` |

Ecrãs: [page.tsx](../../apps/web/app/(admin)/estoque/page.tsx) carrega tudo e reparte pelas abas
[estoque-cartoes.tsx](../../apps/web/app/(admin)/estoque/estoque-cartoes.tsx),
[ficha-cartoes.tsx](../../apps/web/app/(admin)/estoque/ficha-cartoes.tsx),
[lancar-cartoes.tsx](../../apps/web/app/(admin)/estoque/lancar-cartoes.tsx) (Entrada e Contagem) e
[cmv-section.tsx](../../apps/web/app/(admin)/estoque/cmv-section.tsx). As regras que se testam sem browser vivem em
[lib/estoque/model.ts](../../apps/web/lib/estoque/model.ts) e [lib/estoque/lancar.ts](../../apps/web/lib/estoque/lancar.ts). O modal do Cardápio mostra a ficha do produto e
liga para `/estoque?aba=ficha&produto=<id>`.

## Contagem do turno (1147)

Quem está no caixa conta o estoque na abertura e no fecho do turno, no POS, em cartões com foto
([contagem-turno.tsx](../../apps/web/app/(pos)/pos/contagem-turno.tsx)): toca no cartão, escreve o número no teclado,
"OK" passa ao seguinte. Perfis: owner, manager e cashier da loja; a cozinha não conta.

- **Às cegas na folha.** A folha de contar não mostra o número do sistema. Antes de guardar, `check_shift_count` diz
  quais cartões não batem (não por quanto) para os contar outra vez; depois guarda-se como está. *Desde 5 Dez, a
  pedido da loja, o separador Estoque do POS mostra a quantidade de cada item a toda a equipa* (ver "Avisos de
  estoque"): a contagem deixou de ser às cegas na prática. Fica a conferência do servidor.
- **Guardar é dizer quanto há.** `record_shift_count` põe o saldo no contado, com movimento `count` ("Contagem de
  abertura/fecho do turno"), e guarda a contagem em `stock_counts` com o sistema, o contado e a diferença de cada
  item. Idempotente por `p_request_id`. Só conta itens já contados (`track`): ligar um item novo é do painel.
- **Quando.** Ao abrir o turno, a folha abre sozinha, a menos que alguém tenha feito uma contagem de turno há menos
  de 30 minutos (a troca de turno: quem saiu contou no fecho). Uma contagem rápida (`spot`, o separador Estoque ou o
  painel) não dispensa a abertura: contar só o pão não é contar a loja. Ao "Fechar turno", abre antes da gaveta, uma vez por turno. Há sempre
  o botão "Contar estoque" e o "Contar depois" — a contagem nunca segura o caixa nem a venda (regra 1).
- **O e-mail do fecho** ganha a secção "Estoque do turno" (`shift_stock_report`): por item, a abertura (deste turno
  ou, sem ela, a última contagem antes de abrir), o vendido, o que entrou e se perdeu, o esperado, o contado e a
  diferença — as diferenças primeiro, com a falta ao custo. Sem contagem de fecho, avisa e diz o que as vendas
  tiraram. Falhar esta secção não impede o e-mail do dinheiro.

Regras sem ecrã em [lib/estoque/turno.ts](../../apps/web/lib/estoque/turno.ts); evento `stock.shift_counted`.

## Entrada e contagem no painel (1148)

Pedido do dono (3 Dez): no painel, lançar como se conta no caixa. As abas **Entrada** e **Contagem** usam o mesmo
ecrã ([lancar-cartoes.tsx](../../apps/web/app/(admin)/estoque/lancar-cartoes.tsx)): cartões com foto por grupo,
procura, e o teclado ao lado (no telemóvel sobe do fundo ao tocar no cartão). "OK · seguinte" passa ao próximo
cartão por preencher; o teclado físico também serve (algarismos, Enter, Backspace). Dono e gerente da loja.

- **Entrada.** O número **soma** ao que há; atalhos +1/+5/+10/+20/+50. Uma entrega inteira (carne, pão, queijo) num
  só "Guardar", com nota opcional (fornecedor). `receive_store_ingredients`: tudo ou nada, movimento `receive` por
  item ("Entrada · <nota>"), a entrega em `stock_receipts`, evento `stock.received`. O mesmo pedido repetido
  (duplo toque, rede que cai) devolve a mesma entrada sem somar outra vez. Só itens já contados: somar a um número
  que nunca foi contado não diz nada — o ecrã diz quantos faltam contar e leva à Contagem.
- **Contagem.** O número **passa a ser** o que há (`count_store_ingredients`, como antes): o cartão mostra o que o
  sistema diz e a diferença; um item nunca contado passa a ser controlado; o que fica em branco não mexe. Mantém o
  "Copiar lista para o WhatsApp".

A aba Estoque continua a abrir um item sozinho (histórico, entrada, perda, contagem de um só).

## Estoque no POS e e-mail ao dono (1149)

Sexta, 4 Dez: em Maputo o pão de brioche chegou à loja mas não ao sistema — o caixa não tinha onde dar entrada (a
Entrada da 1148 era só do painel). O saldo foi a zero às 18:51 e o site escondeu os sete burgers e a batata frita até
um cliente reclamar. Pedido do dono: uma secção de Estoque no POS para a equipa, e um e-mail a cada contagem.

- **Separador "Estoque" no POS** ([estoque-tab.tsx](../../apps/web/app/(pos)/pos/estoque-tab.tsx)): na barra do PC,
  a seguir a Caixa; no telemóvel, no "Mais". Acende-se a vermelho com o número de produtos que o site está a esconder
  por falta de estoque (lido do mesmo `get_menu` do balcão, `ingredient_short`).
- **O aviso diz o que falta e o que isso tira do site** — "Pão de Brioche: Classic Smash, Double Smash e mais 5" —
  com o botão **Dar entrada do que chegou**, que abre a entrada com esses itens primeiro, marcados "Fora do site".
- **Chegou mercadoria**: a folha de cartões da contagem do turno em modo entrada — o número **soma**, nota opcional
  (fornecedor, guia). `receive_store_ingredients`, que desde a 1149 aceita o caixa da loja. Perda e acerto manual
  continuam do gerente: são o que esconderia uma falta.
- **Contar estoque**: uma contagem rápida (`record_shift_count`, `spot`), com a mesma folha da do turno.
- Depois de guardar, o POS recarrega o cardápio e o aviso desaparece sozinho.

**O e-mail "Estoque actualizado"** (chave `stock` nos e-mails do sistema; o dono desliga ou personaliza no painel)
sai a cada contagem — abertura, fecho, rápida no POS, aba Contagem e contagem de um item no painel — e a cada entrada
(POS, aba Entrada, entrada de um item). Vai sempre ao dono (`stores.owner_email`, senão `OWNER_EMAIL`, senão
`settings.owner_email`).

- *Contagem:* por item, a contagem anterior, o sistema, o contado e a diferença (as que não batem primeiro, com a
  falta ao custo), e o que se vendeu, entrou e perdeu pelo meio; depois **todas as movimentações** desde a contagem
  anterior que não são vendas (entradas, perdas, acertos, com quem as fez e a nota).
- *Entrada:* item, quanto entrou, o antes e o depois, a nota e quem deu.
- *Os dois* acabam com o que o site ainda esconde — ou "O site mostra tudo".

A rota ([send-stock-email](../../apps/web/app/api/emails/send-stock-email/route.ts)) não é um relé: exige sessão, só
quem fez a contagem pede o seu e-mail, só nos 30 minutos seguintes e uma vez (`stock.update_emailed` no
`event_log`). O relatório (`stock_update_report`) é só do servidor, para o caixa não ler por ali o número do sistema
(a contagem é às cegas). Best-effort: falhar o e-mail nunca desfaz a contagem nem segura o caixa (regra 1). A perda
lançada sozinha no painel não manda e-mail; aparece nas movimentações da contagem seguinte.

**Corrigido de caminho:** desde 23 Ago (88518d6) o cardápio do POS não se actualizava sozinho — a recarga passava o
pedido inteiro à validação, que falhava, e o POS servia sempre a cache. Agora recarrega de facto.

Regras sem ecrã em [lib/estoque/pos.ts](../../apps/web/lib/estoque/pos.ts) e
[lib/estoque/email.ts](../../apps/web/lib/estoque/email.ts); ponta-a-ponta em
[pos-estoque.spec.ts](../../e2e/pos-estoque.spec.ts) (só contra o Supabase local: mexe no estoque de Maputo).

## Avisos de estoque e quantidades no POS (5 Dez)

Pedido da loja: dar por isso quando algo **está a acabar**, não só quando o site já o esconde, e ver no POS quanto
há de cada item. Sem migration: lê-se `list_store_ingredients`, que já servia a qualquer perfil da loja.

- **Dois níveis.** *Acabou* = contado e com saldo 0 ou abaixo, ou o que o site esconde (`ingredient_short` do
  cardápio, mesmo com 50 g em casa). *A acabar* = contado, com nível de aviso (`store_ingredients.low_qty`,
  "Avisar quando ficar com" no cartão do item no painel) e saldo nesse nível ou abaixo. Sem nível, o item só avisa
  quando acaba. A regra é a mesma de `stockState`/`private.stock_level`.
- **O Estoque acende.** No POS, o separador (PC) e o "Mais" (telemóvel) ficam vermelhos se algo acabou e amarelos se
  algo está a acabar, com o número de itens. No painel, o mesmo no menu lateral, para dono e gerente, somando as
  lojas que vê (cada uma com o seu nome no aviso).
- **O aviso salta.** Um cartão colorido por cima do ecrã — POS em cima, painel no canto — com o que acabou primeiro,
  "Ver estoque" e "OK". **Não é modal e não pára a venda** (regra 1). Salta uma vez por item e por estado em cada
  aparelho: passar de "a acabar" a "acabou" salta outra vez; o item que volta a ter estoque esquece o aviso e avisa
  na próxima. Os vistos ficam em `localStorage` (`hs_estoque_avisos_vistos:<pos:slug|painel:user>`). Quem já está
  no Estoque não recebe o aviso: dá-se por visto. Por cima dos ecrãs de PIN nunca aparece.
- **Quando se lê.** A cada minuto com o ecrã à vista, ao voltar ao ecrã e logo que alguém guarda estoque no mesmo
  aparelho (evento `hs:estoque-mudou`). Falhar a leitura deixa o último estado e não diz nada a quem vende.
- **Quantidades no POS.** O separador Estoque mostra "O que há na loja": cada item contado, com foto, quantidade e a
  cor do estado, por grupo; os que ainda não são contados ficam numa linha no fim. Por cima, as listas "Acabou" (o
  que não tira nada do site) e "A acabar", com a quantidade.
- **Painel.** Os cartões pintam-se pelo estado; o resumo "Atenção" fica vermelho quando algo acabou; o filtro **Sem
  aviso** e uma faixa mostram os itens contados sem nível de aviso — é o que o dono tem de preencher para o "a
  acabar" funcionar (a 5 Dez, em Maputo, só 1 de 13 itens contados o tinha). O aviso abre
  `/estoque?filtro=atencao&loja=<slug>`.

Regras em [avisos.ts](../../apps/web/lib/estoque/avisos.ts) e [use-estoque.ts](../../apps/web/lib/estoque/use-estoque.ts);
o cartão em [aviso-de-estoque.tsx](../../apps/web/components/estoque/aviso-de-estoque.tsx); ponta-a-ponta em
[estoque-avisos.spec.ts](../../e2e/estoque-avisos.spec.ts) (POS no PC e no telemóvel, painel do gerente).

## Auditoria, falhas e limites

Eventos: `ingredient.low`, `ingredient.out` (uma vez, ao cruzar o zero), `ingredient.adjusted`,
`ingredient.counted`, `ingredient.tracking_changed`, `ingredient.created`/`updated`, `recipe.saved`/`deleted`,
`recipe.addon_linked`, `recipe.product_stock_items_created`, `order.ingredient_insufficient` e, uma vez na 1144,
`stock.product_tracking_retired` (o que estava contado por produto passou a item de estoque, com o mesmo saldo).

Offline, o POS vende pela cache; a sincronização pode deixar um saldo negativo — fica visível no cartão, nunca
recusa a venda. Um carrinho antigo no site pode fazer o mesmo (o `create_order` não reverifica o estoque): fica
registado e a contagem resolve. Custo por preencher aparece como tal, sem margem inventada.

**Últimos movimentos do item (1150).** De 27 Ago a 5 Dez a ficha do item no painel dizia sempre "Ainda sem
movimentos": `list_ingredient_movements` (1026) ordenava por uma coluna que não existia e falhava em todas as
chamadas, sem o ecrã o mostrar. A 1150 corrige só a ordenação; o rasto em `ingredient_movements` esteve sempre
completo. A nota da entrada de mercadoria aparece sem o "Entrada · " que o rótulo já diz (`notaDoMovimento`),
na ficha e no e-mail.

## Testes, decisões e pendências

Suites de BD: [estoque-unico](../../packages/db/tests/estoque-unico.test.ts) (1144: negativo, extras, contagem, 1 por venda, menu; 1149: o caixa dá entrada e o produto volta ao site, relatório do e-mail só do servidor, contagem do painel no e-mail), [contagem-turno](../../packages/db/tests/contagem-turno.test.ts) (1147: às cegas, conferir, idempotência, lojas e perfis, relatório do turno), [entrada-mercadoria](../../packages/db/tests/entrada-mercadoria.test.ts) (1148: tudo ou nada, perfis e lojas, soma com rasto, repetir não soma), [recipes](../../packages/db/tests/recipes.test.ts), [stock-v2](../../packages/db/tests/stock-v2.test.ts), [item-availability](../../packages/db/tests/item-availability.test.ts) e [mesas](../../packages/db/tests/mesas.test.ts). Ecrã: [model.test.ts](../../apps/web/lib/estoque/__tests__/model.test.ts), [turno.test.ts](../../apps/web/lib/estoque/__tests__/turno.test.ts), [lancar.test.ts](../../apps/web/lib/estoque/__tests__/lancar.test.ts), [pos.test.ts](../../apps/web/lib/estoque/__tests__/pos.test.ts), [email.test.ts](../../apps/web/lib/estoque/__tests__/email.test.ts), [stock-email-route.test.ts](../../apps/web/lib/email/__tests__/stock-email-route.test.ts), [estoque.spec.ts](../../e2e/estoque.spec.ts) e [pos-estoque.spec.ts](../../e2e/pos-estoque.spec.ts); POS: [menu-availability.test.ts](../../apps/web/lib/pos/__tests__/menu-availability.test.ts).

Dados desta instalação (pão, queijo, carne por variante, frango, sobremesas, bebidas, extra Brisket; "Bacon" sai, é Macon) vêm na [1145](../../supabase/migrations/20261203120100_1145_estoque_e_fichas_desta_instalacao.sql), guardada pela marca — não copiar para outra instalação. A [1146](../../supabase/migrations/20261203120200_1146_contagem_de_abertura_maputo.sql) junta os itens e fichas da contagem de 3 Dez com as respostas do dono (queijo de pizza em porções, atum em latas, batata em saquinhos, 1 por extra, cheddar e Macon por contar) e carrega o saldo de Maputo: contagem da abertura menos o que se vendeu depois, uma vez só. O que falta confirmar com o cliente está em B-020.

[ADR 0001](../decisions/0001-multi-unidade.md) fixa catálogo comum e realidade por loja. [BLOQUEIOS](../../BLOQUEIOS.md) conserva B-017 (combos), B-020 (custos/destino de ingredientes) e B-102 (histórico de validação de recipes/account); consultar os estados nas entradas, não a sua posição numa lista histórica. Ver [auditoria](../AUDITORIA-DOCUMENTACAO.md) para diferenças de implementação ainda abertas.

---

## Contrato preservado da spec

> **Substituído pela 1144** (um estoque só). Fica como histórico da decisão: o estoque por produto final
> abaixo (`store_items.track_stock`) já não existe na operação.

Regras transferidas sem perda de conteúdo. O estado observado e os limites estão nas secções acima.

## 10. ESTOQUE (por loja)

- `store_items.track_stock/stock_qty/low_stock_qty` (§5.3). Baixa **na mesma transação** que confirma a venda
  (`create_counter_sale`, `confirm_payment`, `advance_order APPROVE`).
- `stock_movements (id, store_id, menu_item_id, delta, reason, order_id null, created_by, created_at)` —
  `reason ∈ ('sale','void','manual','waste','receive','count')`. **Todo** o movimento fica registado; é o que
  permite explicar um desvio em vez de o adivinhar.
- Chega a 0 → o item deixa de estar disponível **naquela loja** (site e POS), automaticamente.
- `low_stock_qty` atingido → alerta (§11.5) e destaque no painel.
- Reposição e contagem no painel (aba **Estoque**), sempre com motivo, sempre logadas.

### 10.1 Matéria-prima e ficha técnica (o que a cozinha gasta de verdade)

O estoque de **produto final** acima continua a valer para o que se compra pronto e se vende como está
(bebidas, natas). Não serve para um hambúrguer: o que acaba não é o "Classic Smash" — é a **carne WAGYU**,
que é a mesma do Double e do Signature. E como o desconto era por produto, um Classic HAW e um Classic
WAGYU baixavam o mesmo saldo.

```sql
ingredients        (id, name, unit, cost_cents, active, sort)          -- catálogo da empresa
store_ingredients  (store_id, ingredient_id, track, qty, low_qty)      -- a realidade de cada loja
ingredient_movements (… delta, qty_after, reason, order_id, created_by) -- o livro, append-only
recipe_items       (menu_item_id, variant_id null, ingredient_id, qty)  -- a ficha técnica
```

- **A ficha é por `(produto, variante)`.** Linha com `variant_id null` vale para todas as variantes
  (o queijo é o mesmo em HAW e WAGYU); linha com variante vale só para ela (é o que separa a carne).
  O consumo de uma venda é a soma das duas.
- **Baixa na mesma transacção da venda**, nos mesmos três caminhos do produto final. Falta de
  matéria-prima → `out_of_ingredient:<nome>` e a venda inteira reverte. Anulação repõe, uma só vez.
- **`track = false` conta para o custo mas não trava a venda.** É o estado de partida: um ingrediente
  com `qty 0` e controlo ligado fecharia os burgers todos ao primeiro pedido. Liga-se depois da 1.ª contagem.
- **`order_items.cost_cents` guarda o custo no momento da venda.** Mudar o custo da carne amanhã **não**
  reescreve a margem de ontem — é o que torna o relatório utilizável para decidir preço (`report_cmv`).
- **Custo é do `owner`; contagem é do `manager`.** Editar um custo ou uma ficha muda a margem de todo o
  histórico seguinte; contar, receber e lançar quebra é operação da loja.
- Custo em **centavos inteiros**, como todo o dinheiro (§17). Ingrediente sem custo aparece no painel como
  **"custo por preencher"** — nunca se inventa um número, porque uma margem errada com ar de certa é pior
  do que uma margem em falta.
