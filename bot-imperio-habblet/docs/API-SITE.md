# API que o site tem de disponibilizar

Este é o contrato entre o site do Império Habblet e o bot. O ficheiro `scripts/mock-site.ts` é uma implementação de referência executável, usada também nos testes.

## Discord → Site

- **Base:** o valor de `SITE_API_URL`, por exemplo `https://imperiohabblet.exemplo/api/bot`
- **Autenticação:** `Authorization: Bearer <SITE_API_KEY>`
- **Formato:** JSON. Os campos marcados como opcionais podem faltar ou ser `null`.

### `GET /rares`

Índice leve de todos os raros, usado na pesquisa aproximada. O bot guarda-o em memória durante 10 minutos.

```json
{ "items": [{ "id": 1, "name": "Mini Cooper", "aliases": ["Cooper"] }] }
```

### `GET /rares/{id}`

```json
{
  "id": 1,
  "name": "Mini Cooper",
  "image_url": "https://…/mini.png",
  "average_price": "1 500 moedas",
  "category": "Veículos",
  "lots": 12,
  "description": "…",
  "url": "https://…/raros/1",
  "extra": { "Raridade": "Alta" }
}
```

Só `id` e `name` são obrigatórios. Cada entrada de `extra` aparece como um campo adicional na ficha. Responde `404` se o raro não existir.

### `GET /possible-rares?limit=50`

Lista do mais recente para o mais antigo: `{ "items": [PossibleRare, …] }`. O bot consulta-a a cada 5 minutos para apanhar eventos perdidos e votos novos.

### `GET /possible-rares/{id}`

```json
{
  "id": 42,
  "name": "Estátua Nova",
  "image_url": "https://…/estatua.png",
  "category": "Decoração",
  "description": "…",
  "url": "https://…/possiveis/42",
  "published_at": "2026-11-05T12:00:00Z",
  "votes": { "likes": 73, "dislikes": 27 },
  "extra": {}
}
```

### `POST /possible-rares/{id}/votes`

```json
{ "discord_user_id": "123456789", "discord_username": "nome", "choice": "like" }
```

`choice` é `like` ou `dislike`. **A regra de voto é do site:** é o site que decide se a pessoa pode votar, repetir ou mudar de opinião, e a resposta tem sempre os totais atuais.

```json
{ "status": "recorded", "votes": { "likes": 74, "dislikes": 27 }, "user_choice": "like" }
```

| `status` | Significado | Mensagem ao membro |
| --- | --- | --- |
| `recorded` | Voto novo | O teu voto foi registado. |
| `changed` | Voto alterado | O teu voto foi alterado. |
| `already_voted` | Nada mudou | Já tinhas votado neste raro. |
| `removed` | Voto retirado | O teu voto foi removido. |

O voto tem de ser único por `discord_user_id` e o registo deve ser atómico, por exemplo com uma restrição `UNIQUE (rare_id, discord_user_id)`. O bot nunca repete um `POST`.

> **Decisão em aberto:** sem uma ligação entre contas do site e do Discord, a mesma pessoa pode votar uma vez em cada lado.

### `GET /rankings/{tipo}?limit=10`

Usado pelos painéis de ranking no Discord, atualizados a cada 5 minutos. Os valores de `{tipo}` são `recordes`, `tempo-online`, `conquistas` e `emblemas`, os mesmos de imperiohabblet.com/ranking/….

```json
{
  "title": "Ranking de Recordes",
  "url": "https://imperiohabblet.com/ranking/recordes",
  "updated_at": "2026-11-28T21:00:00Z",
  "items": [
    { "position": 1, "name": "caua", "value_label": "25 recordes" },
    { "position": 2, "name": "NYC", "value_label": "23 recordes" }
  ]
}
```

- **O site faz todas as contas.** O bot mostra `name` e `value_label` tal como vêm e não soma nem junta nada. O painel do bot antigo somava sozinho: separava "caua" de "Caua" e trocava os nomes do Tempo Online. Com este formato, o Discord mostra sempre o mesmo que o site.
- **`title`, `url` e `updated_at` são opcionais.**
- **Um `{tipo}` desconhecido responde `404`.**

## Site → Discord

O site envia um `POST` para `https://<bot>/webhooks/site` sempre que algo muda.

```json
{ "id": "evt_abc123", "type": "possible_rare.created", "data": { "id": 42 } }
```

| `type` | Efeito |
| --- | --- |
| `possible_rare.created` | Publica o raro no canal |
| `possible_rare.updated` | Atualiza a mensagem |
| `possible_rare.votes_updated` | Atualiza as percentagens |
| `possible_rare.deleted` | Apaga a mensagem |
| `catalog.updated` | Limpa a cache da pesquisa |

O bot usa apenas o `id` e vai buscar os dados à API, por isso o site continua a ser a única fonte. `id` do evento tem de ser único: eventos repetidos são ignorados. Tipos desconhecidos são aceites e ignorados.

### Assinatura

```
X-Imperio-Timestamp: <segundos desde 1970>
X-Imperio-Signature: sha256=<hex de HMAC-SHA256(SITE_WEBHOOK_SECRET, timestamp + "." + corpo)>
```

A assinatura é calculada sobre o corpo exato enviado. Pedidos com mais de 5 minutos de diferença são recusados.

**PHP:**

```php
$body = json_encode(['id' => uniqid('evt_', true), 'type' => 'possible_rare.created', 'data' => ['id' => $id]]);
$ts = (string) time();
$signature = 'sha256=' . hash_hmac('sha256', "$ts.$body", getenv('SITE_WEBHOOK_SECRET'));
```

**Node.js:**

```js
const body = JSON.stringify({ id: crypto.randomUUID(), type: 'possible_rare.created', data: { id } });
const ts = String(Math.floor(Date.now() / 1000));
const signature = 'sha256=' + crypto.createHmac('sha256', process.env.SITE_WEBHOOK_SECRET).update(`${ts}.${body}`).digest('hex');
```

### Respostas

| Código | Significado | O que o site deve fazer |
| --- | --- | --- |
| `202` | Aceite | Nada |
| `200` | Evento repetido | Nada |
| `400` | Evento inválido | Corrigir o envio |
| `401` | Assinatura errada ou pedido antigo | Confirmar o segredo e o relógio |
| Outro, ou sem resposta | Bot indisponível | Tentar de novo mais tarde |

O publicar do site nunca deve depender desta chamada. Se o webhook falhar, o raro novo é apanhado na sincronização seguinte (até 5 minutos), desde que esteja entre os 50 mais recentes.

## Comportamento na primeira ligação

Na primeira sincronização, os possíveis raros que já existem são marcados como vistos e **não** são publicados, para não inundar o canal. Só os novos a partir desse momento aparecem no Discord.
