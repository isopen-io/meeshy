import type { MoodComposeCatalog } from '../i18n-mood-compose-catalog';

/** LA CRÉATION D'UNE HUMEUR, PORTUGAIS (#10527) — les clés du français. */
const pt = {
  'status.composer.mood.question': 'Como você está se sentindo?',
  'status.compose.more': 'Mais emojis',
  'status.compose.bare.ask': 'Publicar seu humor sem uma palavrinha?',
  'status.compose.bare.add': 'Adicionar uma palavra',
  'status.compose.bare.publish': 'Publicar mesmo assim',
  'mood.page.label': 'O humor do momento',
  'mood.page.close': 'Fechar',
  'mood.page.reply.placeholder': 'Responder em privado…',
  'mood.page.reply.send': 'Enviar',
  'mood.page.reply.sent': 'Resposta enviada',
  'mood.page.reply.open': 'Ver a conversa',
  'mood.page.reply.failed': 'A resposta não foi enviada. Tente novamente.',
  'mood.page.reply.offline': 'Sem ligação: tente novamente quando estiver ligado.',
  'mood.page.gone': 'Este humor já não está disponível.',
  'mood.page.loading': 'A carregar o humor',
} as const satisfies MoodComposeCatalog;

export default pt;
