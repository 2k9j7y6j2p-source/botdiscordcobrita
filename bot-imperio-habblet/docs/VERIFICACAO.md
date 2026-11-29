# Verificação de membros

Há duas formas de verificação, e as duas podem estar ligadas ao mesmo tempo no canal de Verificação:

- **Automática por código:** é a mesma ideia do sistema que já está no servidor, com o código `IH-` posto na missão do Habblet.
- **Por print:** a pessoa envia o print e o nick, e a staff aprova ou rejeita.

## Como funciona a verificação automática

1. O membro clica em **Iniciar verificação automática** no canal de Verificação e escreve o seu nick do Habblet.
2. O bot confirma que a conta existe e entrega, numa mensagem que só esse membro vê, um código `IH-XXXXXX`.
3. O membro põe o código na **missão** do seu personagem no Habblet e clica em **Já pus o código**.
4. O bot lê a missão. Se o código lá estiver, atribui os cargos de verificação, muda o apelido no Discord para o nick do Habblet e regista tudo nos logs.

Não é criado nenhum canal por membro. Tudo acontece com botões e mensagens privadas no canal de Verificação.

## Brechas fechadas

O sistema atual cria um canal `verificar-<nome>` por cada membro que entra. Observámos um desses canais ainda aberto dias depois, com a staff a pedir o print à mão. A tabela compara esse modelo com esta versão.

| Brecha | O que esta versão faz |
| --- | --- |
| Uma entrada em massa de contas cria centenas de canais e atinge o limite de 500 canais do servidor. Os canais ficam esquecidos quando a pessoa sai. | Não cria canais. Tudo acontece em mensagens privadas no canal de Verificação. |
| Usar o código de outra pessoa. | Cada código fica ligado a uma só pessoa no Discord e a uma só conta do Habblet. Quem clicar no código de outra pessoa recebe a resposta "não é teu". |
| Adivinhar o código. | São 6 caracteres aleatórios gerados com `crypto`, com cerca de mil milhões de combinações. O código expira em 15 minutos e aceita no máximo 8 tentativas. |
| Verificar várias contas do Discord com a mesma conta do Habblet. | Cada conta do Habblet só pode estar ligada a uma pessoa. A regra é garantida pela base de dados e vale também para as aprovações por print. |
| Trocar de conta a meio do pedido: alguém muda de nick e outra pessoa fica com o nick antigo. | Quando a API dá o ID da conta, o bot confirma que é a mesma conta do início do pedido. |
| A API devolver uma conta parecida, por exemplo "Rei2" em vez de "Rei". | O nick tem de corresponder exatamente. Só são ignoradas as diferenças de maiúsculas. |
| Código colado no meio de outra palavra, por exemplo "XIH-ABC234". | O código tem de aparecer inteiro na missão. |
| Dois cliques ao mesmo tempo. | Só um clique avança, e os cargos são dados uma única vez. |
| Carregar no botão repetidamente para martelar a API do Habblet. | Há uma espera de 15 segundos entre tentativas e um máximo de 5 pedidos por hora por pessoa. No total, o bot não faz mais de 30 consultas por minuto. |
| Contas falsas criadas na hora. | Contas do Discord com menos de 7 dias não usam a verificação automática e passam pela staff. O limite muda-se no painel. Opcionalmente, o mesmo vale para contas recentes do Habblet. |
| Um membro verificado muda o apelido para se fazer passar por outra pessoa ou pela staff. | O bot repõe o nick do Habblet e regista. Esta regra pode ser desligada no painel. |
| Falha ao dar os cargos a meio. | A ligação à conta do Habblet é desfeita, para não ficar uma conta presa sem cargos, e o membro pode tentar de novo. |
| Comandos de staff que qualquer membro pode tentar usar. | O Discord esconde os comandos pela permissão, e o próprio bot volta a confirmar o cargo de staff antes de agir. |

## Comandos da staff

| Comando | Para quê |
| --- | --- |
| `/verificacao info membro` | Ver a conta do Habblet ligada a um membro, como foi ligada e quando. |
| `/verificacao aprovar membro nick` | Verificar alguém à mão. Recusa se o nick já for de outra pessoa. |
| `/verificacao desvincular membro` | Libertar a conta do Habblet, por exemplo quando a conta foi vendida ou houve um engano. Não mexe nos cargos. |

## O que é preciso para ligar a verificação automática

O bot precisa de ler a **missão** de um perfil do Habblet. Hoje o site do Império só expõe a figura do avatar, em `/api/habblet/figures`, e a API pública do Habblet está atrás do Cloudflare. O bot não contorna essa proteção.

Há duas opções, e basta uma:

1. **O site do Império disponibiliza um endpoint** (recomendado). O servidor do site já consulta o Habblet, por isso só precisa de devolver também a missão:

   ```http
   GET https://api.imperiohabblet.com/habblet/perfil/{nickname}
   Authorization: Bearer <chave>
   ```

   ```json
   { "id": "12345", "name": "Rei", "motto": "IH-ABC234", "created_at": "2024-05-01T12:00:00Z" }
   ```

   - **`id`:** ID estável da conta (recomendado).
   - **`name`:** o nick exato.
   - **`motto`:** a missão atual, sem cache, ou com cache de no máximo 60 segundos.
   - **`created_at`:** data de criação da conta. É opcional e só é usada se houver idade mínima configurada.

   Quando a conta não existir, o endpoint responde `404`.

   No `.env` do bot: `HABBLET_PROFILE_URL=https://api.imperiohabblet.com/habblet/perfil/{nickname}` e, se o endpoint pedir chave, `HABBLET_API_KEY=<chave>`.

2. **O Habblet autoriza o acesso à sua API.** Nesse caso, basta pôr o endereço autorizado em `HABBLET_PROFILE_URL`.

Enquanto `HABBLET_PROFILE_URL` estiver vazio, o botão de verificação automática não aparece e fica só a verificação por print.
