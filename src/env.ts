import { z } from 'zod';

const empty = (v: unknown) => (v === '' ? undefined : v);
const optionalUrl = z.preprocess(empty, z.string().url().optional());
const optionalStr = z.preprocess(empty, z.string().optional());
const bool = z.preprocess(empty, z.enum(['true', 'false']).default('false')).transform((v) => v === 'true');

const schema = z.object({
  DISCORD_TOKEN: z.string().min(1),
  DISCORD_CLIENT_ID: z.string().regex(/^\d+$/),
  DISCORD_GUILD_ID: z.string().regex(/^\d+$/),
  HTTP_HOST: z.preprocess(empty, z.string().default('0.0.0.0')),
  HTTP_PORT: z.preprocess(empty, z.coerce.number().int().positive().default(3000)),
  TRUST_PROXY: bool,
  COOKIE_SECURE: bool,
  ADMIN_PASSWORD: z.string().min(12, 'ADMIN_PASSWORD precisa de pelo menos 12 caracteres'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET precisa de pelo menos 32 caracteres'),
  SITE_API_URL: optionalUrl,
  SITE_API_KEY: optionalStr,
  SITE_WEBHOOK_SECRET: z.preprocess(empty, z.string().min(16).optional()),
  HABBLET_NEWS_URL: optionalUrl,
  /** Bearer Token da API oficial do X (conta de developer, paga por uso). Vazio desliga. */
  X_BEARER_TOKEN: optionalStr,
  /** Chave da API da Anthropic para a avaliação por print (IA). Sem ela, a avaliação por print fica desligada. */
  ANTHROPIC_API_KEY: optionalStr,
  /** Contas do X separadas por vírgula, por exemplo "MeuHabblet,ImperioHBT". */
  X_NEWS_ACCOUNTS: z.preprocess(empty, z.string().regex(/^\w{1,15}(,\s*\w{1,15})*$/).default('MeuHabblet')),
  HABBLET_PROFILE_URL: optionalStr,
  HABBLET_AVATAR_URL: optionalStr,
  HABBLET_PROFILE_LINK: optionalStr,
  HABBLET_API_KEY: optionalStr,
  /** 'arquivo' usa catalogo/raros.json (valores importados de imperiohabblet.com/valores); 'site' usa a API do site. */
  RARES_SOURCE: z.preprocess(empty, z.enum(['arquivo', 'site']).default('arquivo')),
  RARES_FILE: z.preprocess(empty, z.string().default('./catalogo/raros.json')),
  /** Endereço das fotos dos raros, com {codigo}. Vazio usa images.habblet.city (que não abre no Discord). */
  RARES_IMAGE_URL: optionalStr,
  /** Pasta com fotos dos raros (<codigo>.png); se existir a foto, vai como anexo. */
  RARES_IMAGE_DIR: z.preprocess(empty, z.string().default('./catalogo/imagens')),
  /** false = modo silencioso: o bot entra no servidor mas não regista comandos (útil enquanto o bot antigo ainda está ativo). */
  /** Reputação, tabela de preços e avaliação de inventário. Ligar só no servidor de testes até serem aprovadas. */
  NOVAS_FERRAMENTAS: z.preprocess(empty, z.enum(['true', 'false']).default('false')).transform((v) => v === 'true'),
  REGISTER_COMMANDS: z.preprocess(empty, z.enum(['true', 'false']).default('true')).transform((v) => v === 'true'),
  DATABASE_PATH: z.preprocess(empty, z.string().default('./data/bot.sqlite')),
  TIMEZONE: z.preprocess(empty, z.string().default('Europe/Lisbon')),
  // Página do Assistente de Construção (userscript). Senha vazia = página aberta; com senha, pede-a.
  SCRIPT_PASSWORD: z.preprocess(empty, z.string().default('')),
  // Token do GitHub (leitura) para buscar o script quando o repositório for privado. Vazio = usa o raw público.
  SCRIPT_REPO_TOKEN: z.preprocess(empty, z.string().default('')),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Configuração inválida no .env:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
