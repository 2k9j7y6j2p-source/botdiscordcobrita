import type { Db } from './db.js';

export type SettingKind = 'channel' | 'voice' | 'channels' | 'category' | 'categories' | 'role' | 'roles' | 'text' | 'textarea' | 'url' | 'color' | 'toggle' | 'number' | 'image';

export interface SettingDef {
  key: string;
  group: string;
  label: string;
  help?: string;
  kind: SettingKind;
  default: string;
  max?: number;
  /** Para campos 'number': valor mínimo aceite. */
  min?: number;
}

export const SETTINGS: readonly SettingDef[] = [
  { key: 'welcome_channel_id', group: 'Canais', label: 'Boas-vindas', kind: 'channel', default: '' },
  { key: 'verification_channel_id', group: 'Canais', label: 'Verificação', kind: 'channel', default: '' },
  { key: 'news_channel_id', group: 'Canais', label: 'Notícias', kind: 'channel', default: '' },
  { key: 'x_news_channel_ids', group: 'Canais', label: 'Notícias do X (Twitter)', help: 'Cada post do X é publicado em todos os canais marcados. Nenhum marcado: vai para o canal de Notícias.', kind: 'channels', default: '' },
  { key: 'possible_rares_channel_id', group: 'Canais', label: 'Possíveis Raros', kind: 'channel', default: '' },
  { key: 'logs_channel_id', group: 'Canais', label: 'Logs privados', kind: 'channel', default: '' },
  { key: 'transcripts_channel_id', group: 'Canais', label: 'Transcripts dos tickets', help: 'Canal só da staff onde fica a conversa de cada ticket fechado.', kind: 'channel', default: '1514364665034047619' },
  { key: 'tickets_panel_channel_id', group: 'Canais', label: 'Central de Atendimento', help: 'Onde fica a mensagem fixa com o botão Abrir Ticket.', kind: 'channel', default: '1514338832240218223' },
  { key: 'tickets_category_id', group: 'Canais', label: 'Categoria dos tickets', help: 'Onde são criados os canais dos tickets.', kind: 'category', default: '1516943050281320588' },
  { key: 'verification_category_id', group: 'Canais', label: 'Categoria dos tickets de verificação', help: 'Vazio usa a categoria dos tickets.', kind: 'category', default: '' },
  { key: 'ranking_channel_id', group: 'Canais', label: 'Rankings do site', help: 'Painéis atualizados a cada 5 minutos com os números do site.', kind: 'channel', default: '' },
  { key: 'team_ranking_channel_id', group: 'Canais', label: 'Ranking da equipe', kind: 'channel', default: '' },
  { key: 'room_reader_channel_id', group: 'Canais', label: 'Avaliação por print', help: 'Os membros enviam aqui o print do inventário e o bot responde com os raros e o valor (IA).', kind: 'channel', default: '' },
  { key: 'evaluation_channel_id', group: 'Canais', label: 'Avaliações de inventário', help: 'Onde chegam os pedidos do /avaliar_manual. De preferência um canal só da staff.', kind: 'channel', default: '' },
  { key: 'member_log_channel_id', group: 'Canais', label: 'Entradas e saídas', help: 'Registo de quem entra e sai, com aviso de contas recentes. Opcional.', kind: 'channel', default: '' },

  { key: 'verified_role_ids', group: 'Cargos', label: 'Cargos atribuídos na aprovação', help: 'Por exemplo, Membro e Verificado.', kind: 'roles', default: '' },
  { key: 'staff_role_ids', group: 'Cargos', label: 'Staff (geral)', help: 'Usados quando os campos abaixo ficam vazios.', kind: 'roles', default: '' },
  { key: 'verification_staff_role_ids', group: 'Cargos', label: 'Staff da verificação', help: 'Quem vê os tickets de verificação e aprova ou rejeita: moderador para cima.', kind: 'roles', default: '' },
  { key: 'ticket_staff_role_ids', group: 'Cargos', label: 'Staff dos tickets', kind: 'roles', default: '' },
  { key: 'mediator_role_ids', group: 'Cargos', label: 'Mediadores de compra/venda', help: 'Quem atende os tickets de Mediador. Vazio usa a Staff dos tickets.', kind: 'roles', default: '' },
  { key: 'announcement_blocked_category_ids', group: 'Canais', label: 'Categorias onde o /anuncio não pode publicar', help: 'Por exemplo EQUIPE e PORTARIA. A Staff (geral) e os administradores podem publicar mesmo assim.', kind: 'categories', default: '' },
  { key: 'announcement_blocked_channel_ids', group: 'Canais', label: 'Canais onde o /anuncio não pode publicar', help: 'Por exemplo 📋┇regras. A Staff (geral) e os administradores podem publicar mesmo assim.', kind: 'channels', default: '1514253109466103809' },
  { key: 'announcement_role_ids', group: 'Cargos', label: 'Quem pode usar /anuncio', kind: 'roles', default: '' },
  { key: 'team_role_ids', group: 'Cargos', label: 'Equipe (quem pode receber pontos)', kind: 'roles', default: '' },
  { key: 'team_points_role_ids', group: 'Cargos', label: 'Quem pode dar pontos à equipe', help: 'Vazio usa a Staff (geral). Ninguém pode dar pontos a si próprio.', kind: 'roles', default: '' },
  { key: 'ranking_reset_role_ids', group: 'Cargos', label: 'Quem pode reiniciar o ranking da equipe', help: 'Vazio: só administradores.', kind: 'roles', default: '' },
  { key: 'trust_role_id', group: 'Cargos', label: 'Cargo de confiança nas trocas', help: 'Dado automaticamente a quem atinge o número de trocas abaixo. Nunca é retirado pelo bot.', kind: 'role', default: '' },
  { key: 'trades_for_trust', group: 'Cargos', label: 'Trocas para o cargo de confiança', kind: 'number', default: '5', min: 1, max: 1000 },
  { key: 'possible_rares_mention_role_id', group: 'Cargos', label: 'Cargo a mencionar em novos raros', help: 'Opcional.', kind: 'role', default: '' },

  { key: 'welcome_title', group: 'Boas-vindas', label: 'Título', kind: 'text', default: 'Bem-vindo(a) ao Império Habblet!', max: 256 },
  { key: 'welcome_message', group: 'Boas-vindas', label: 'Mensagem', help: 'Variáveis: {user}, {server}, {memberCount}, {verificationChannel}.', kind: 'textarea', max: 2000,
    default: 'Olá {user}! É um prazer ter-te connosco.\n\nPara teres acesso ao servidor, dirige-te a {verificationChannel} e conclui a verificação da tua conta.' },
  { key: 'welcome_image_url', group: 'Boas-vindas', label: 'Imagem', help: 'Banner mostrado na mensagem de boas-vindas.', kind: 'image', default: '' },

  { key: 'verification_title', group: 'Verificação', label: 'Título', kind: 'text', default: 'Verificação de conta', max: 256 },
  { key: 'verification_instructions', group: 'Verificação', label: 'Instruções', kind: 'textarea', max: 3500,
    default: 'Para teres acesso ao servidor:\n\n**1.** Clica em **Iniciar verificação** e escreve o teu nick do Habblet.\n**2.** Abre-se um ticket privado, só entre ti e a staff.\n**3.** Envia lá um print da tua **tela inteira** com o teu perfil do Habblet aberto e a sessão iniciada.\n**4.** Um moderador confirma e recebes acesso.' },
  { key: 'verification_ticket_message', group: 'Verificação', label: 'Mensagem dentro do ticket', help: 'Variável: {nick}.', kind: 'textarea', max: 3500,
    default: 'Olá! Nick indicado: **{nick}**.\n\nEnvia aqui **um print da tua tela inteira** (o ecrã todo, não só uma parte), com:\n• o teu perfil do Habblet aberto e a sessão iniciada;\n• a barra de tarefas e o relógio do computador visíveis.\n\nPrints cortados ou editados são recusados. Um moderador vai responder aqui.' },
  { key: 'verification_example_image_url', group: 'Verificação', label: 'Imagem de exemplo', help: 'Exemplo de print mostrado na mensagem de verificação.', kind: 'image', default: '' },
  { key: 'verification_reject_dm', group: 'Verificação', label: 'Mensagem privada na rejeição', help: 'Enviada antes da expulsão. Deixar vazio para não enviar.', kind: 'textarea', max: 1500,
    default: 'A tua verificação no Império Habblet foi rejeitada. Se achares que foi um engano, podes voltar a entrar com um novo convite.' },

  { key: 'verification_auto_enabled', group: 'Verificação', label: 'Verificação automática por código', help: 'Desligada: a verificação é só por print num ticket. Se ligar, precisa da consulta de perfis do Habblet no .env.', kind: 'toggle', default: '' },
  { key: 'verification_auto_instructions', group: 'Verificação', label: 'Instruções da verificação automática', kind: 'textarea', max: 1500,
    default: '**Verificação automática (recomendada)**\n**1.** Clica em **Iniciar verificação automática** e escreve o teu nick do Habblet.\n**2.** O bot dá-te um código só teu, no formato `IH-XXXXXX`.\n**3.** Põe esse código na **missão** do teu personagem no Habblet.\n**4.** Volta aqui e clica em **Já pus o código**. Os cargos são atribuídos na hora.\n\nO código só funciona para ti e expira em 15 minutos. Nunca ponhas na missão um código que outra pessoa te tenha enviado.' },
  { key: 'verification_min_discord_days', group: 'Verificação', label: 'Idade mínima da conta do Discord (dias)', help: 'Contas mais recentes não podem usar a verificação automática e passam pela staff. 0 desliga.', kind: 'number', default: '7', min: 0, max: 3650 },
  { key: 'verification_min_habblet_days', group: 'Verificação', label: 'Idade mínima da conta do Habblet (dias)', help: 'Contas do Habblet mais recentes, ou sem data conhecida, passam pela staff. 0 desliga.', kind: 'number', default: '0', min: 0, max: 3650 },
  { key: 'verification_lock_nickname', group: 'Verificação', label: 'Bloquear o nickname dos verificados', help: 'Se um membro verificado mudar o apelido no Discord, o bot repõe o nick do Habblet.', kind: 'toggle', default: '1' },

  { key: 'site_rankings', group: 'Rankings', label: 'Rankings do site a mostrar', help: 'Separados por vírgula, pela ordem em que aparecem: recordes, tempo-online, conquistas, emblemas.', kind: 'text', default: 'recordes,tempo-online', max: 200 },
  { key: 'team_ranking_title', group: 'Rankings', label: 'Título do ranking da equipe', kind: 'text', default: 'Ranking de Missões Cumpridas — Equipe Império Habblet', max: 256 },

  { key: 'tickets_title', group: 'Tickets', label: 'Título da Central', kind: 'text', default: 'Central de Atendimento do Império Habblet', max: 256 },
  { key: 'tickets_description', group: 'Tickets', label: 'Texto da Central', kind: 'textarea', max: 3500,
    default: 'Precisa de ajuda? Clique em **Abrir Ticket** e escolha o tipo de atendimento. Será criado um canal privado entre você e a staff.\n\n📝 **Alteração de Nick** — mudança de nickname\n❓ **Ajuda e Dúvidas** — suporte geral do servidor\n🏷️ **Solicitação de Cargo** — Vendedor, Colecionador, etc.\n🤝 **Mediador de Compra/Venda** — um mediador da staff faz a troca de raros com segurança\n🛠️ **Serviços** — pedir construção ou wired\n💬 **Outros** — demais assuntos\n\n> Nossa equipe responderá o mais rápido possível! 👑' },
  { key: 'tickets_image_url', group: 'Tickets', label: 'Imagem da Central', help: 'Banner da mensagem da Central de Atendimento.', kind: 'image', default: '' },
  { key: 'ticket_opening_message', group: 'Tickets', label: 'Mensagem ao abrir um ticket', help: 'Variáveis: {user}, {category}.', kind: 'textarea', max: 2000,
    default: 'Olá {user}! Descreve o teu pedido em **{category}** com o máximo de detalhe. A staff responderá assim que possível.' },

  { key: 'ticket_mediator_message', group: 'Tickets', label: 'Mensagem ao abrir um ticket de Mediador', help: 'Variáveis: {user}, {category}.', kind: 'textarea', max: 2000,
    default: 'Olá {user}! Um **mediador** da staff vai acompanhar esta negociação.\n\n**Como funciona:**\n**1.** As duas partes confirmam aqui o raro e o valor.\n**2.** O mediador recebe primeiro o raro e o pagamento.\n**3.** Com tudo conferido, o mediador entrega cada parte ao seu dono.\n\n⚠️ Não entregue nada fora deste ticket nem antes do mediador pedir.' },

  { key: 'app_chat_enabled', group: 'Chat čøbřǎ ťööłs', label: 'Chat čøbřǎ ťööłs ligado', help: 'Desligado: ninguém consegue mandar mensagens pelo čøbřǎ ťööłs.', kind: 'toggle', default: '1' },
  { key: 'app_chat_channel_id', group: 'Chat čøbřǎ ťööłs', label: 'Canal do Chat čøbřǎ ťööłs', help: 'Cada mensagem do Chat čøbřǎ ťööłs aparece aqui também. Vazio: só no app.', kind: 'channel', default: '' },
  { key: 'app_chat_voice_channel_id', group: 'Chat čøbřǎ ťööłs', label: 'Canal de voz do Chat čøbřǎ ťööłs (Discord, antigo)', help: 'Quem tem o script vê quantas pessoas estão neste canal de voz e entra por um botão no chat. Vazio: sem chat de voz.', kind: 'voice', default: '' },
  { key: 'app_chat_private_category_id', group: 'Chat čøbřǎ ťööłs', label: 'Categoria dos canais de voz privados', help: 'Cada chat privado do app ganha um canal de voz aqui, que só os membros do chat veem. O bot precisa de "Gerenciar canais" nesta categoria. Vazio: chats privados sem voz.', kind: 'category', default: '' },
  { key: 'updates_channel_id', group: 'Chat čøbřǎ ťööłs', label: 'Canal de atualizações', help: 'Onde o /atualizacao posta os links para atualizar o čøbřǎ ťööłs e o ajudante do chat. De preferência um canal que todos leem e só o bot escreve.', kind: 'channel', default: '' },
  { key: 'meunick_enabled', group: 'Chat čøbřǎ ťööłs', label: 'Comando /meunick', help: 'Ligado: qualquer membro escreve /meunick e o nick do Habblet; o bot troca o apelido e dá os cargos abaixo. A staff dá o nick a outra pessoa com /darnick (funciona mesmo com isto desligado).', kind: 'toggle', default: '' },
  { key: 'meunick_role_ids', group: 'Chat čøbřǎ ťööłs', label: 'Cargos dados pelo /meunick e /darnick', help: 'Por exemplo, Membro. O cargo do bot precisa estar acima destes. Vazio: só troca o apelido.', kind: 'roles', default: '' },
  { key: 'app_chat_banned_nicks', group: 'Chat čøbřǎ ťööłs', label: 'Nicks bloqueados', help: 'Um nick do Habblet por linha. Quem estiver aqui não consegue mandar mensagens no Chat čøbřǎ ťööłs.', kind: 'textarea', default: '', max: 4000 },

  { key: 'embed_color', group: 'Aparência', label: 'Cor dos embeds', kind: 'color', default: '#C9A227' },
  { key: 'panel_name', group: 'Aparência', label: 'Nome do painel', help: 'Aparece no topo do painel e no título da página.', kind: 'text', default: 'Império Habblet', max: 60 },
  { key: 'embed_footer', group: 'Aparência', label: 'Rodapé dos embeds', kind: 'text', default: 'Império Habblet', max: 200 },
  { key: 'embed_footer_icon_url', group: 'Aparência', label: 'Ícone do rodapé', help: 'Ícone pequeno ao lado do rodapé. De preferência quadrado.', kind: 'image', default: '' },
  { key: 'announcement_footer', group: 'Aparência', label: 'Rodapé dos anúncios', help: 'Vazio usa o rodapé geral.', kind: 'text', default: '', max: 200 },
];

const DEFS = new Map(SETTINGS.map((s) => [s.key, s]));

export class Settings {
  private cache = new Map<string, string>();

  constructor(private readonly db: Db) {
    const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
    for (const row of rows) this.cache.set(row.key, row.value);
  }

  get(key: string): string {
    const def = DEFS.get(key);
    if (!def) throw new Error(`Configuração desconhecida: ${key}`);
    return this.cache.get(key) ?? def.default;
  }

  flag(key: string): boolean {
    return this.get(key) === '1';
  }

  int(key: string): number {
    const value = Number.parseInt(this.get(key), 10);
    return Number.isFinite(value) ? value : 0;
  }

  /** Lista de IDs guardada como texto separado por vírgulas. */
  ids(key: string): string[] {
    return this.get(key).split(',').filter(Boolean);
  }

  staffRoles(specificKey: string): string[] {
    const specific = this.ids(specificKey);
    return specific.length > 0 ? specific : this.ids('staff_role_ids');
  }

  /** Grava várias alterações de uma vez e devolve as chaves que mudaram. */
  setMany(values: Record<string, string>): string[] {
    const changed: string[] = [];
    const upsert = this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    this.db.exec('BEGIN');
    try {
      for (const [key, value] of Object.entries(values)) {
        if (!DEFS.has(key)) throw new Error(`Configuração desconhecida: ${key}`);
        if (this.get(key) === value) continue;
        upsert.run(key, value);
        changed.push(key);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    for (const key of changed) this.cache.set(key, values[key]!);
    return changed;
  }
}

export function renderTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => vars[name] ?? match);
}
