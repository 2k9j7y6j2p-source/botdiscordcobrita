# Instalação e atualização

## 1. Criar a aplicação no Discord

Faz isto com uma conta do Império Habblet, idealmente dentro de uma **Team** do Discord (ver [PROPRIEDADE.md](PROPRIEDADE.md)).

1. Em <https://discord.com/developers/applications>, cria uma aplicação.
2. Em **General Information**, copia o **Application ID** para `DISCORD_CLIENT_ID`.
3. Em **Bot**, gera o token e copia-o para `DISCORD_TOKEN`. Nunca o partilhes nem o coloques no repositório.
4. Ainda em **Bot**, ativa estas duas opções em *Privileged Gateway Intents*:
   - **Server Members Intent**, para as boas-vindas e a verificação;
   - **Message Content Intent**, para ler o nickname escrito no canal de Verificação.
5. No Discord, ativa o Modo de Programador, clica com o botão direito no servidor e copia o ID para `DISCORD_GUILD_ID`.

## 2. Configurar o `.env`

```bash
cp .env.example .env
openssl rand -hex 32
```

Usa o valor gerado em `SESSION_SECRET`. Gera outro para `SITE_WEBHOOK_SECRET`. Define uma `ADMIN_PASSWORD` forte, com pelo menos 12 caracteres.

## 3. Adicionar o bot ao servidor

```bash
npm ci
npm run invite
```

Abre o link que aparece. Depois, em **Definições do servidor → Cargos**:

- **Coloca o cargo do bot acima de Membro e Verificado.** Sem isto, o bot não consegue atribuir esses cargos, nem expulsar ou mudar o nickname de quem tem cargos superiores ao dele.
- Confirma que o bot consegue ver e escrever nos canais privados de logs, transcripts e verificação, e gerir canais na categoria dos tickets.

Nunca é possível expulsar nem mudar o nickname do dono do servidor. O bot avisa a staff quando isso acontece.

## 4. Arrancar

Com Docker:

```bash
docker compose up -d --build
```

Sem Docker (Node.js 22.13 ou mais recente):

```bash
npm run build
npm start
```

## 5. Configurar no painel

Abre `http://localhost:3000/admin`, escolhe os canais e os cargos e guarda. As mensagens fixas de Verificação e da Central de Atendimento são publicadas automaticamente.

Para aceder ao painel e receber o webhook a partir de fora, coloca um proxy HTTPS (Nginx, Caddy ou Cloudflare Tunnel) à frente da porta 3000 e define `TRUST_PROXY=true` e `COOKIE_SECURE=true`.

## 6. Lista de verificação ao vivo

Experimenta num servidor de testes antes de ligar ao servidor oficial, com uma segunda conta como membro:

- [ ] A entrada do membro publica as boas-vindas com menção, data e total.
- [ ] Print + nickname no canal de Verificação criam o cartão com os botões.
- [ ] Um membro sem cargo de staff não consegue usar os botões.
- [ ] **Alterar nick** muda o nickname no Discord.
- [ ] **Aprovar** atribui os cargos e regista nos logs.
- [ ] **Rejeitar** pede confirmação, expulsa e regista nos logs.
- [ ] Com `HABBLET_PROFILE_URL` configurado: **Iniciar verificação automática** dá um código `IH-XXXXXX`; com o código na missão, **Já pus o código** dá os cargos e muda o apelido.
- [ ] Uma segunda conta do Discord não consegue verificar-se com a mesma conta do Habblet.
- [ ] Um membro verificado que mude o apelido volta a ficar com o nick do Habblet.
- [ ] `/kickar` e `/mutar` recusam membros com cargo igual ou superior ao de quem usa o comando.
- [ ] `/dar-ponto` atualiza o Ranking de Missões da equipe e recusa dar pontos a si próprio ou a quem não é da equipe.
- [ ] `/resetar-ranking` pede confirmação e começa uma nova temporada, sem apagar a anterior.
- [ ] Com o site simulado, o canal de Rankings mostra Recordes e Tempo Online com os mesmos nomes e números do site.
- [ ] `/anuncio` com imagem e menção publica no canal escolhido e regista nos logs.
- [ ] **Abrir Ticket** cria um canal que outro membro não consegue ver.
- [ ] Fechar o ticket publica o transcript e só depois elimina o canal.
- [ ] `npm run mock:site`, com `SITE_API_URL=http://127.0.0.1:4010` e `SITE_API_KEY=dev-key`, permite testar `/procurar-raro Mini`, `/procurar-raro Mini Coper` e a votação.

## Atualizar

```bash
git pull
docker compose up -d --build
```

Os comandos e as tabelas da base de dados são atualizados automaticamente no arranque.

## Cópias de segurança

`npm run backup` guarda a base de dados e os transcripts em `backups/` e mantém as 14 cópias mais recentes. Com Docker:

```bash
docker compose exec bot node scripts/backup.mjs
```

Agenda este comando diariamente e copia a pasta para fora da máquina. Com Docker, define `BACKUP_DIR=/app/data/backups` para a cópia ficar no volume.

## Problemas comuns

| Sintoma | Causa provável |
| --- | --- |
| `Used disallowed intents` no arranque | Faltam os *Privileged Gateway Intents* do passo 1 |
| `An invalid token was provided` | O `DISCORD_TOKEN` está errado ou foi regenerado |
| `Missing Permissions` ao aprovar | O cargo do bot está abaixo dos cargos a atribuir |
| Erro ao criar tickets | O bot não pode gerir canais na categoria escolhida, ou a categoria já tem 50 canais |
| Os logs não aparecem | O canal não está configurado no painel, ou o bot não tem acesso a ele |
