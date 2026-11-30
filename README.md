# Bot oficial do Império Habblet

Bot de Discord que liga o servidor ao site do Império Habblet: boas-vindas, verificação (automática por código ou por print), anúncios, tickets com transcripts, moderação, logs, possíveis raros com votação sincronizada, pesquisa de raros, notícias e perfis.

| Funcionalidade | Estado | Depende de |
| --- | --- | --- |
| Boas-vindas, verificação por print, `/anuncio`, tickets, transcripts, `/kickar`, `/mutar`, `/verificacao`, ranking da equipe (`/dar-ponto`, `/resetar-ranking`), logs, entradas e saídas, painel | Pronto a usar | Apenas do Discord |
| Verificação automática por código `IH-XXXXXX` na missão | Pronto, mas desligado | Consulta de perfis com a missão (`HABBLET_PROFILE_URL`), ver [docs/VERIFICACAO.md](docs/VERIFICACAO.md) |
| `/procurar-raro` | Pronto a usar | `catalogo/raros.json`: 2319 raros importados de imperiohabblet.com/valores a 28/11/2026. Atualizar com `npm run valores -- atualizar "<nome ou código>" <valor>` |
| Possíveis raros, votação, rankings de Recordes e Tempo Online | Pronto do lado do bot | O site implementar [esta API](docs/API-SITE.md) |
| Notícias, `/perfil` | Pronto, mas desligado | Um endpoint autorizado do Habblet ou do site |

## Começar

```bash
npm ci
cp .env.example .env
npm run invite
npm run dev
```

O guia completo está em [docs/INSTALACAO.md](docs/INSTALACAO.md).

## Documentação

- [Instalação e atualização](docs/INSTALACAO.md)
- [API que o site tem de disponibilizar](docs/API-SITE.md)
- [Propriedade e controlo da infraestrutura](docs/PROPRIEDADE.md)

## Comandos de desenvolvimento

| Comando | O que faz |
| --- | --- |
| `npm test` | Corre os testes automáticos |
| `npm run typecheck` | Verifica os tipos |
| `npm run mock:site` | Arranca um site simulado em `http://127.0.0.1:4010` |
| `npm run preview:panel` | Abre o painel com dados de exemplo, sem Discord |
| `npm run backup` | Cria uma cópia da base de dados e dos transcripts |

## Estrutura

```
src/features/       Uma funcionalidade por ficheiro
src/integrations/   Clientes da API do site e do Habblet
src/http/           Webhook do site e painel de administração
src/lib/            Pesquisa aproximada, assinaturas, votos e formatação
src/settings.ts     Tudo o que é configurável no painel
```

O site é a única fonte de dados dos raros. O bot guarda apenas o que precisa para funcionar: configuração, verificações, tickets e a ligação entre cada raro e a sua mensagem no Discord.
# BOTDISCRODE

## Deploy

Cada push na `main` é publicado automaticamente na ShardCloud (build no arranque, definido em `.shardcloud`). Os segredos ficam nas Variáveis de Ambiente da ShardCloud, nunca no repositório.
