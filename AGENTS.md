# Instruções para agentes

Bot de Discord do Império Habblet (TypeScript, Node >= 22.13, ESM). Leia o `README.md` para a visão geral.

## Comandos

- `npm ci` instala as dependências.
- `npm run typecheck` verifica os tipos (usa `tsconfig.json`; não o apague).
- `npm test` corre os testes (vitest, em `tests/`).
- `npm run build` compila para `dist/` com `tsconfig.build.json`.

Antes de cada commit, `npm run typecheck` e `npm test` têm de passar.

## Estrutura

- `src/features/`: uma funcionalidade por ficheiro.
- `src/integrations/`: clientes da API do site e do Habblet.
- `src/http/`: webhook do site e painel de administração.
- `src/lib/`: utilitários (pesquisa, assinaturas, votos, formatação).
- `src/settings.ts`: tudo o que é configurável no painel.
- `docs/`: instalação, API do site, verificação e propriedade.

## Regras

- Textos para o utilizador em português.
- Segredos ficam no `.env` local ou nas Variáveis de Ambiente da ShardCloud, nunca no repositório.
- Cada push na `main` é publicado automaticamente na ShardCloud: não faça push direto na `main`.
- Não faça commit de `.DS_Store` nem de ficheiros pessoais do Mac.
