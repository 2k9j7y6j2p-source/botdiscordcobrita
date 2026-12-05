import { getMeta, setMeta, type Db } from '../db.js';
import { SETTINGS, type Settings } from '../settings.js';

/** Servidor oficial do Império Habblet: os ajustes abaixo só se aplicam aí. */
export const GUILD_OFICIAL = '1513669614603866234';
const CANAL_TICKETS = '1514338832240218223'; // 📮┇tickets
const CHAT_GERAL = '1514298914596196383'; // 💬┇chat-geral (COMUNIDADE)
const CANAL_TWITTER = '1568011710193864745'; // 🐥┇twitter (COMUNIDADE)
/** A Central que já está fixada no 📮┇tickets: o bot passa a editá-la em vez de publicar outra. */
const CENTRAL_FIXADA = '1577346172228608011';
const CHAVE = 'ajuste:2026-12-05-tickets-servicos-x';

/**
 * Ajuste único das definições do bot oficial, pedido pela dona do servidor a 5/12/2026:
 * a Central de Atendimento fica só no 📮┇tickets (saiu do 👷🏻‍♀️┇serviços), com o texto que inclui
 * Mediador e Serviços, e as notícias do X vão só para o chat geral e o canal do Twitter.
 * Corre uma vez (fica registado na base de dados), por isso o painel web pode voltar a mudar tudo depois.
 */
export function aplicarAjustesOficiais(db: Db, settings: Settings, guildId: string): string[] {
  if (guildId !== GUILD_OFICIAL || getMeta(db, CHAVE)) return [];
  const textoCentral = SETTINGS.find((s) => s.key === 'tickets_description')!.default;
  const mudou = settings.setMany({
    tickets_panel_channel_id: CANAL_TICKETS,
    tickets_description: textoCentral,
    x_news_channel_ids: [CHAT_GERAL, CANAL_TWITTER].join(','),
  });
  const painel = getMeta(db, 'panel:tickets');
  const atual = painel ? (JSON.parse(painel) as { channelId?: string }) : null;
  if (atual?.channelId !== CANAL_TICKETS) {
    setMeta(db, 'panel:tickets', JSON.stringify({ channelId: CANAL_TICKETS, messageId: CENTRAL_FIXADA }));
  }
  setMeta(db, CHAVE, String(Date.now()));
  return mudou;
}
