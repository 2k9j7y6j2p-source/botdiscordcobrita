import { EmbedBuilder, type MessageCreateOptions } from 'discord.js';
import { COLORS } from './context.js';
import { clip, discordDate, errorMessage } from './lib/format.js';

export type AuditField = readonly [label: string, value: string];
type AuditKind = keyof typeof COLORS;

type Sender = (options: MessageCreateOptions) => Promise<unknown>;

/** Registo privado: O que aconteceu, quem fez, sobre quem/quê e quando. */
export class AuditLog {
  private readonly lastError = new Map<string, number>();

  /** `resolve` devolve a função de envio para o canal de logs, ou null se não estiver configurado. */
  constructor(private readonly resolve: () => Promise<Sender | null>, private readonly errorWindowMs = 60 * 60_000) {}

  async log(title: string, kind: AuditKind, fields: readonly AuditField[], nowMs = Date.now()): Promise<void> {
    const embed = new EmbedBuilder()
      .setTitle(clip(title, 256))
      .setColor(COLORS[kind])
      .addFields(
        ...fields.slice(0, 24).map(([name, value]) => ({ name, value: clip(value || '—', 1024) })),
        { name: 'Data', value: discordDate(nowMs) },
      );
    try {
      const send = await this.resolve();
      if (!send) {
        console.info(`[log] ${title}: canal de logs por configurar`);
        return;
      }
      await send({ embeds: [embed], allowedMentions: { parse: [] } });
    } catch (err) {
      // Falhar a escrever um log nunca pode interromper a ação que o originou.
      console.error(`[log] não foi possível registar "${title}":`, errorMessage(err));
    }
  }

  /** Erros repetidos, como uma API em baixo, só aparecem uma vez por hora no canal. */
  async error(key: string, title: string, err: unknown, nowMs = Date.now()): Promise<void> {
    console.error(`[erro] ${title}:`, err);
    const last = this.lastError.get(key);
    if (last !== undefined && nowMs - last < this.errorWindowMs) return;
    this.lastError.set(key, nowMs);
    await this.log(`Erro: ${title}`, 'danger', [['Detalhe', errorMessage(err)]], nowMs);
  }
}
