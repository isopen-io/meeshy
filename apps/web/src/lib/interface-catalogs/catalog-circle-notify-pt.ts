/**
 * « QUI EST PRÉVENU » (#14063), PORTUGAIS : la section de Réglages ›
 * Notifications. Hors du catalogue d'interface, arrivé à son plafond : chargé
 * par la section (`i18n-circle-notify-catalog.ts`), jamais au démarrage.
 */
import type { CircleNotifyCatalog } from '../i18n-circle-notify-catalog';

const pt = {
  'circleNotify.title': 'Quem é avisado',
  'circleNotify.intro': 'Escolha, ação por ação, qual círculo das suas pessoas recebe uma notificação.',
  'circleNotify.family.publication': 'Minhas publicações',
  'circleNotify.family.onMyContent': 'A atividade dos outros no meu conteúdo',
  'circleNotify.family.elsewhere': 'Minha atividade em outros lugares',
  'circleNotify.summary.mixed': 'Depende da ação',
  'circleNotify.action.post': 'Publicação',
  'circleNotify.action.reel': 'Reel',
  'circleNotify.action.story': 'Story',
  'circleNotify.action.mood': 'Humor',
  'circleNotify.action.repost': 'Republicação',
  'circleNotify.action.share': 'Compartilhamento',
  'circleNotify.action.comment': 'Comentário',
  'circleNotify.action.reaction': 'Reação',
  'circleNotify.action.quote': 'Citação',
  'circleNotify.action.reference': 'Referência',
  'circleNotify.action.mention': 'Menção',
  'circleNotify.choice.NOBODY': 'Ninguém',
  'circleNotify.explain.NOBODY': 'Ninguém do seu círculo é avisado.',
  'circleNotify.explain.COMMUNITY': 'Todos os seus vínculos, de Sangue a Conhecido, e os membros das comunidades que você compartilha.',
  'circleNotify.explain.PUBLIC': 'As mesmas pessoas que Comunidade: o Meeshy não tem seguidores, nenhum desconhecido é avisado.',
  'circleNotify.loading': 'Carregando…',
  'circleNotify.unavailable': 'Não foi possível ler estas configurações.',
  'circleNotify.retry': 'Tentar novamente',
  'settings.notif.push': 'Notificações push',
  'settings.notif.email': 'E-mail',
  'settings.notif.general': 'Geral',
  'settings.privacy.visibility': 'Visibilidade',
  'settings.privacy.calls': 'Chamadas',
  'settings.privacy.encryption': 'Criptografia',
  'settings.privacy.e2ee_devices': 'Meus dispositivos criptografados',
  'settings.notif.messages': 'Mensagens',
  'settings.notif.contacts_groups': 'Contatos e grupos',
  'settings.privacy.notify_contacts_on_return.question': 'E se meu status online estiver oculto?',
  'settings.privacy.notify_contacts_on_return.more': 'Seu retorno nunca é anunciado.',
  'settings.notif.bring.question': 'O que acontece se eu desativar?',
  'settings.notif.bring.more': 'Desativado, ninguém poderá fazer você tocar.',
  'settings.notif.together.question': 'O que acontece se eu desativar?',
  'settings.notif.together.more': 'Desligado, ela não pode mais.',
  'settings.notif.talkie.question': 'O que acontece se eu desativar?',
  'settings.notif.talkie.more': 'Desligado, ela não pode mais.',
  'settings.privacy.encryption.summary': 'Ela é escolhida por conversa e não pode ser desfeita.',
  'settings.privacy.encryption.question': 'O que muda quando uma conversa é criptografada?',
  'settings.privacy.encryption.note': 'O servidor nunca vê o texto em claro: a tradução é feita no seu aparelho e os recursos que exigem ler a mensagem não existem. Uma mensagem em claro é recusada.',
  'settings.privacy.data': 'Dados',
  'settings.privacy.analytics': 'Análises',
  'settings.privacy.analytics.question': 'O que a análise mede?',
  'settings.privacy.analytics.info': 'Métricas de uso anônimas: telas abertas, recursos usados, falhas. Nunca o conteúdo das suas mensagens nem seus contatos. O ajuste vale imediatamente.',
} as const satisfies CircleNotifyCatalog;

export default pt;
