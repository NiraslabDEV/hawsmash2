-- 1152 — Fotos dos itens de estoque que não tinham (5 Dez).
--
-- Pedido da loja: com o Estoque do POS a mostrar cada item com foto e
-- quantidade, os que estavam sem imagem ficavam só com as iniciais. Fotos
-- geradas no Higgsfield (GPT Image 2, fundo recortado), no mesmo estilo dos
-- extras: 360×360, WebP transparente, servidas em /assets/storefront/extras/.
--
-- Só preenche onde não há foto: uma foto posta à mão no painel ganha sempre.
-- O "Flamingo (pacote)" fica sem foto até a loja dizer o que é (B-020).
--
-- ORDEM: as fotos têm de estar publicadas (dev e main) ANTES desta migration,
-- senão o POS e o painel mostram imagem partida.

update public.ingredients i
set photo_url = f.url
from (
  values
    ('Batata (saquinho)', '/assets/storefront/extras/batata.webp'),
    ('Frango smash (unidade)', '/assets/storefront/extras/frango-smash.webp'),
    ('Lombo (porção)', '/assets/storefront/extras/lombo.webp'),
    ('Salsicha Haw Dog', '/assets/storefront/extras/salsicha-haw-dog.webp'),
    ('Salsicha Wagyu Dog', '/assets/storefront/extras/salsicha-wagyu-dog.webp'),
    ('Pao de Brioche', '/assets/storefront/extras/pao-brioche.webp'), -- assim no LIVE
    ('Pão de brioche', '/assets/storefront/extras/pao-brioche.webp'), -- assim na semente local
    ('Pão ciabatta', '/assets/storefront/extras/pao-ciabatta.webp'),
    ('Pão de Haw Dog', '/assets/storefront/extras/pao-haw-dog.webp'),
    ('Parmesão (porção)', '/assets/storefront/extras/parmesao.webp'),
    ('Massa de pizza', '/assets/storefront/extras/massa-pizza.webp')
) as f(nome, url)
where i.name = f.nome
  and i.photo_url is null;
