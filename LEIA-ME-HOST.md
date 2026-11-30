# Bot Imperio Habblet — ligar 24 horas por dia num host

Este ZIP tem tudo o que o bot precisa:

- **o código;**
- **o catálogo de raros** com as fotos dos 2319 raros (`catalogo/imagens`);
- **a base de dados** do servidor oficial: canais, cargos, notícias do X, tabela de preços com histórico, avaliações e reputação;
- **o ficheiro `.env`** com os segredos: token do Discord, token do X e palavra-passe do painel.

> **Atenção:** quem tiver este ZIP controla o bot. Não o partilhes em canais abertos.
> Se ele vazar, redefine o token do bot (Discord Developer Portal → Bot → Redefinir token) e o token do X (console.x.com).

## 1. Desligar o bot no notebook

Só pode haver **um** bot ligado de cada vez. Com dois, as boas-vindas e as notícias saem a dobrar. Desliga o do notebook antes de ligar o do host.

## 2. Ligar no host

### Com Docker (recomendado)

```bash
unzip bot-imperio-habblet.zip -d bot-imperio-habblet
cd bot-imperio-habblet
chmod 600 .env
docker compose up -d --build
docker compose logs -f
```

O bot reinicia sozinho se falhar ou se o servidor reiniciar (`restart: unless-stopped`).

### Sem Docker (Node.js 24)

```bash
unzip bot-imperio-habblet.zip -d bot-imperio-habblet
cd bot-imperio-habblet
chmod 600 .env
npm ci
npm run build
npm install -g pm2
pm2 start npm --name bot-imperio -- start
pm2 save
pm2 startup
```

O `pm2` mantém o bot ligado, reinicia-o se falhar e volta a arrancá-lo quando o servidor reinicia. Corre o comando que o `pm2 startup` mostrar.

## 3. Confirmar que está a funcionar

No log tem de aparecer:

```
Ligado como Bot Imperio Habblet#5693
Painel e webhook em http://0.0.0.0:3000
```

No Discord, o bot fica online no servidor Império Habblet.

## O que o bot faz no servidor

As ferramentas novas já vêm ligadas (`NOVAS_FERRAMENTAS=true` no `.env`):

| Comando | Para quê |
| --- | --- |
| `/avaliar` | Escolher um raro na lista e a quantidade; no fim, ✅ Calcular. Canal: 💰┇avaliação-de-inventário |
| `/patrimonio` | Evolução das avaliações de um membro |
| `/preco ver` · `/preco lista` | Valor atual, variação e histórico de cada raro |
| `/preco definir` · `/preco remover` | Staff: muda a tabela de preços (o histórico nunca é apagado) |
| `/perfil` · `/ranking` · `/nick definir` | Reputação nas trocas |
| `/troca registrar` · `/reclamacao add` | Staff: regista trocas e reclamações |
| `/avaliar_manual` | O membro pede à staff uma avaliação com print |
| `/setup` | Administrador: canais e cargos destes sistemas |
| `/ajuda` | Lista de todos os comandos |

Para o `/avaliar_manual` e o cargo automático de confiança funcionarem, um administrador tem de definir no Discord:
`/setup canal_avaliacoes:#canal-da-staff cargo_verificado:@cargo-de-confiança`.

O cargo do bot precisa de ver os canais onde escreve (logs, transcripts, raros). Se ele deixar de responder num canal, confira as permissões do cargo **Império Habblet**.

## Comandos úteis

| Para quê | Docker | pm2 |
| --- | --- | --- |
| Ver o log | `docker compose logs -f` | `pm2 logs bot-imperio` |
| Reiniciar | `docker compose restart` | `pm2 restart bot-imperio` |
| Parar | `docker compose down` | `pm2 stop bot-imperio` |
| Atualizar o código | `docker compose up -d --build` | `npm ci && npm run build && pm2 restart bot-imperio` |

## Painel de administração (opcional)

O painel abre na porta 3000, em `/admin`, com a palavra-passe `ADMIN_PASSWORD` do `.env`. Não abras a porta 3000 diretamente para a internet. Se quiseres usar o painel de fora, põe à frente um proxy HTTPS (Caddy, Nginx ou Cloudflare Tunnel) e muda no `.env` para `TRUST_PROXY=true` e `COOKIE_SECURE=true`.

## Se algo correr mal

| Sintoma | Causa provável |
| --- | --- |
| `An invalid token was provided` | O `DISCORD_TOKEN` do `.env` foi redefinido no Discord. |
| `Configuração inválida no .env` | Falta uma variável no `.env`; a mensagem diz qual. |
| Notícias do X não aparecem | Token do X errado ou sem créditos em console.x.com → Credits. |
| Mensagens a dobrar | O bot ainda está ligado noutro sítio, por exemplo no notebook. |
| O bot não dá cargos | O cargo do bot tem de estar acima dos cargos que ele dá (Definições do servidor → Cargos). |
