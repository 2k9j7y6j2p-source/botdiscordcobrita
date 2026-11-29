# Fotos dos raros no Discord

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
