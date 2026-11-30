# Propriedade e controlo

O objetivo é que o Império Habblet continue a controlar tudo, mesmo que o responsável técnico mude. Esta lista deve ser mantida por quem administra o projeto.

| Recurso | Onde deve ficar | Responsável | Feito |
| --- | --- | --- | --- |
| Aplicação e bot do Discord | Uma **Team** no Developer Portal, com mais do que um administrador | | [ ] |
| Código-fonte | Repositório privado numa organização do projeto | | [ ] |
| Alojamento | Conta em nome do projeto | | [ ] |
| Domínio e DNS | Conta em nome do projeto | | [ ] |
| Base de dados e transcripts | Pasta `data/` no alojamento | | [ ] |
| Cópias de segurança | Fora da máquina do bot | | [ ] |
| Segredos do `.env` | Gestor de palavras-passe partilhado | | [ ] |
| Acesso à API do site | Chave própria do bot | | [ ] |
| Acesso à API do Habblet | Autorização em nome do projeto | | [ ] |

## Segredos

Nenhum segredo fica no código: todos vivem no `.env`, que o `.gitignore` e o `.dockerignore` excluem.

Se um responsável técnico sair, ou se houver suspeita de fuga, troca estes valores:

| Segredo | Onde trocar | Efeito |
| --- | --- | --- |
| `DISCORD_TOKEN` | Developer Portal → Bot → Reset Token | O token antigo deixa de funcionar de imediato |
| `ADMIN_PASSWORD` | `.env` | Muda o acesso ao painel |
| `SESSION_SECRET` | `.env` | Termina todas as sessões do painel |
| `SITE_API_KEY` | Site e `.env` | Revoga o acesso à API |
| `SITE_WEBHOOK_SECRET` | Site e `.env` | Invalida assinaturas antigas |

Reinicia o bot depois de qualquer troca.

## Limitação do painel

O painel usa uma única palavra-passe partilhada, por isso os logs indicam "Painel de administração" e não a pessoa que fez a alteração. Para saber quem alterou o quê, será preciso acrescentar login com a conta do Discord.

## Dados pessoais

Os transcripts e os prints de verificação podem conter dados pessoais. Limita os canais de transcripts e de logs à staff necessária e define durante quanto tempo os guardas. O bot não elimina transcripts automaticamente.
