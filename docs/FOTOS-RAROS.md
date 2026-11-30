# Fotos dos raros no Discord

## Estado atual (29/11/2026)

As fotos dos 2319 raros já estão em `catalogo/imagens/`. São o raro inteiro, desenhado como no jogo "Qual o mais caro?" a partir dos ficheiros `.nitro` do Habblet, ampliado 2 vezes sem ficar desfocado. Um raro (nft_h25_haf_squabble) fica com o ícone pequeno.

- Cada ficheiro tem o nome do código do raro (`vikings_throne.png`). Nos códigos com `*`, o `*` passa a `__`: `rare_fan*3` fica `rare_fan__3.png`.
- O `/procurar-raro` envia a foto como anexo, por isso ela aparece sempre no Discord.

Para atualizar as fotos quando entrarem raros novos:

1. Abre https://imperiohabblet.com/valores no navegador.
2. Cola na consola (F12) o conteúdo de [`scripts/fotos-no-navegador.js`](../scripts/fotos-no-navegador.js). O download de `fotos-raros-jogo.json` começa sozinho ao fim de cerca de um minuto.
3. Corre:

   ```bash
   node scripts/importar-fotos.mjs ~/Downloads/fotos-raros-jogo.json
   ```

O texto abaixo é da altura em que as fotos ainda não estavam guardadas.

---


## O problema

O `/procurar-raro` mostra a foto do raro em grande, mas as fotos estão em `images.habblet.city`, e o Habblet bloqueia acessos que não venham de um navegador. Isto afeta:

- o servidor do Discord que mostra as imagens;
- o próprio servidor do site (o otimizador de imagens do site responde 504);
- programas a correr no navegador, porque o Habblet não permite que um script leia as imagens.

Por isso, as fotos têm de estar guardadas num sítio nosso.

## O que é preciso

Uma cópia dos ícones dos 2.319 raros. A lista completa, com o nome que cada ficheiro deve ter, está em [`catalogo/fotos-necessarias.csv`](../catalogo/fotos-necessarias.csv):

| codigo | nome | ficheiro |
| --- | --- | --- |
| hween_r26_gargoylefountain | Fonte Gárgula LTD | hween_r26_gargoylefountain.png |

As fotos podem vir dos ficheiros originais do jogo ou de um pedido à equipa do Habblet. Nunca de um programa que contorne o bloqueio.

## Duas formas de as entregar ao bot (basta uma)

**1. Publicadas no site.** Cada foto fica acessível num endereço público, sem login. Por exemplo:

```
https://imperiohabblet.com/icones/hween_r26_gargoylefountain.png
```

No `.env` do bot:

```
RARES_IMAGE_URL=https://imperiohabblet.com/icones/{codigo}.png
```

**2. Numa pasta do bot.** Os ficheiros ficam em `catalogo/imagens/`, com o código como nome (por exemplo `catalogo/imagens/hween_r26_gargoylefountain.png`). O bot envia a foto como anexo, por isso não depende de nenhum site. Formatos aceites: `.png`, `.gif`, `.jpg` e `.webp`.

Um raro sem foto continua a aparecer com o valor e o resto das informações. Raros novos precisam da foto correspondente.
