import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';

/**
 * Lê um print do inventário (ou de um quarto) do Habblet com a API do Claude (visão) e devolve os
 * raros do catálogo que aparecem, com a quantidade. A IA só pode escolher códigos da lista do
 * catálogo; o bot confere tudo do seu lado (códigos que não existem viram "não identificado").
 */

export const MODELO_VISAO = 'claude-opus-5-5';

export interface ItemCatalogo { codigo: string; nome: string }
/** `lote1`: quantos quadrados desse raro LTD têm o lote 1 (no Império, o lote 1 vale o dobro). */
export interface ItemLido { codigo: string; quantidade: number; confianca: 'alta' | 'media' | 'baixa'; onde: string; lote1?: number }
export interface LeituraQuarto { itens: ItemLido[]; naoIdentificados: string[]; aviso?: string }

export type ClienteVisao = Pick<Anthropic, 'beta'>;

const respostaSchema = z.object({
  itens: z.array(z.object({
    codigo: z.string(),
    quantidade: z.number().int().min(1).max(9999),
    confianca: z.enum(['alta', 'media', 'baixa']),
    lotes_1: z.number().int().min(0).max(9999).default(0),
    onde: z.string(),
  })),
  nao_identificados: z.array(z.string()),
  aviso: z.string(),
});

const JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['itens', 'nao_identificados', 'aviso'],
  properties: {
    itens: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['codigo', 'quantidade', 'confianca', 'onde', 'lotes_1'],
        properties: {
          codigo: { type: 'string', description: 'Código exato da lista do catálogo' },
          quantidade: { type: 'integer', description: 'Unidades: soma dos quadrados desse raro (número pequeno em cima, ou 1; o lote em baixo não conta), ou as unidades visíveis num quarto' },
          confianca: { type: 'string', enum: ['alta', 'media', 'baixa'] },
          onde: { type: 'string', description: 'Onde está no print, em poucas palavras' },
          lotes_1: { type: 'integer', description: 'Quantos quadrados desse raro mostram o lote exatamente 1 (0 se nenhum)' },
        },
      },
    },
    nao_identificados: { type: 'array', items: { type: 'string' }, description: 'Itens visíveis que não estão na lista' },
    aviso: { type: 'string', description: 'Problema com o print (desfocado, cortado, não é do Habblet); vazio se não houver' },
  },
} as const;

function instrucoes(catalogo: readonly ItemCatalogo[]): string {
  return [
    'Você avalia inventários do Habblet (um hotel virtual em pixel art, parecido com o Habbo) para o servidor Império Habblet.',
    'Recebe um print do inventário de móveis de um jogador (uma grade de quadrados, cada um com o ícone de um móvel) ou, às vezes, de um quarto.',
    'Diga quais raros do catálogo abaixo aparecem e quantas unidades de cada.',
    '',
    'Como trabalhar:',
    '- Inventário — como ler os números de cada quadrado:',
    '  • QUANTIDADE: um número pequeno no canto de CIMA do quadrado. Sem esse número, o quadrado vale 1 unidade.',
    '  • LOTE: o número na barra cinzenta em BAIXO do quadrado é o número de série de um raro LTD (por exemplo "53" ou "400"). NÃO é quantidade: um quadrado com lote vale sempre 1 unidade.',
    '  • O mesmo raro LTD pode ocupar vários quadrados (lotes diferentes): some 1 por quadrado.',
    '  • LOTE 1: o lote número 1 de um LTD vale o dobro. Em "lotes_1", diga quantos quadrados desse raro têm o lote exatamente 1 (não 10, 100 nem 21).',
    '  • Quadrados com um ícone cinzento genérico (o móvel ainda não carregou) não podem ser identificados: conte-os em "nao_identificados" como "N ícones por carregar" e avise em "aviso".',
    '  • Se aparecer o nome do móvel selecionado, use-o.',
    '- Quarto: conte cada móvel visível uma vez; ignore paredes, pisos, avatares e balões de chat.',
    '- Use só códigos que existam na lista. Muitos raros têm variantes de cor (por exemplo "pillow*2" Almofada Vermelha e "pillow*7" Almofada Roxa): escolha a variante pela cor que se vê.',
    '- Um item que não reconhece na lista vai em "nao_identificados", descrito em poucas palavras. Não invente códigos e não troque um item por outro só porque o nome parece.',
    '- "confianca": "alta" quando o ícone e a cor batem sem dúvida; "media" quando hesita entre variantes; "baixa" quando é um palpite.',
    '- Se o print não for do Habblet, ou estiver ilegível, devolva a lista vazia e explique em "aviso".',
    '',
    'Catálogo (código | nome):',
    ...catalogo.map((c) => `${c.codigo} | ${c.nome}`),
  ].join('\n');
}

export async function lerQuarto(
  client: ClienteVisao,
  catalogo: readonly ItemCatalogo[],
  imagem: { data: Buffer; mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' },
  /** Dicas da comparação com os ícones oficiais, quadrado a quadrado (opcional). */
  dicas = '',
): Promise<LeituraQuarto> {
  const response = await client.beta.messages.create({
    model: MODELO_VISAO,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    // "medium" é mais barato e chega para ler uma grade de inventário.
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: JSON_SCHEMA } },
    // O catálogo é igual em todos os pedidos: fica em cache e só é pago por inteiro uma vez por hora.
    system: [{ type: 'text', text: instrucoes(catalogo), cache_control: { type: 'ephemeral', ttl: '1h' } }],
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: imagem.mediaType, data: imagem.data.toString('base64') } },
        ...(dicas ? [{ type: 'text' as const, text: dicas }] : []),
        { type: 'text', text: 'Quais raros do catálogo aparecem neste print, e quantos de cada?' },
      ],
    }],
  });
  if (response.stop_reason === 'refusal') return { itens: [], naoIdentificados: [], aviso: 'A IA não quis analisar esta imagem.' };
  if (response.stop_reason === 'max_tokens') throw new Error('Resposta da IA cortada (max_tokens)');
  const texto = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  const parsed = respostaSchema.parse(JSON.parse(texto));
  const validos = new Set(catalogo.map((c) => c.codigo));
  const itens: ItemLido[] = [];
  const naoIdentificados = [...parsed.nao_identificados];
  for (const item of parsed.itens) {
    if (!validos.has(item.codigo)) { naoIdentificados.push(item.onde || item.codigo); continue; }
    const igual = itens.find((i) => i.codigo === item.codigo);
    if (igual) { igual.quantidade += item.quantidade; igual.lote1 = (igual.lote1 ?? 0) + item.lotes_1; }
    else itens.push({ codigo: item.codigo, quantidade: item.quantidade, confianca: item.confianca, onde: item.onde, lote1: item.lotes_1 });
  }
  return { itens, naoIdentificados, aviso: parsed.aviso || undefined };
}
