import { normalizeNotificationLanguage, type NotificationLanguage } from '@meeshy/shared/utils/notification-strings';

/**
 * Ce que l'agent dit SANS modèle (#24284) : l'accueil, et pourquoi il ne répond pas. Écrit
 * d'avance : rien n'est envoyé au fournisseur pour le dire, et une panne se dit quand même.
 */
export const AGENT_NOTICE_KINDS = ['welcome', 'notActivated', 'quotaReached', 'unavailable', 'textOnly', 'declined'] as const;
export type AgentNoticeKind = (typeof AGENT_NOTICE_KINDS)[number];

const NOTICES: Record<NotificationLanguage, Record<AgentNoticeKind, string>> = {
  fr: {
    welcome: 'Bonjour ! Je suis l’agent Meeshy, une intelligence artificielle. Pose-moi une question, demande une idée ou fais-moi reformuler un texte. Je ne lis que cette conversation, et je peux me tromper.',
    notActivated: 'Je ne suis pas activé. Pour me parler : Réglages → Agent Meeshy.',
    quotaReached: 'Tu as utilisé toutes tes questions du jour. On reprend demain !',
    unavailable: 'Je n’arrive pas à répondre pour le moment. Écris « Réessayer » dans un instant.',
    textOnly: 'Je ne lis que les messages écrits : ni photos, ni vocaux, ni messages qui disparaissent.',
    declined: 'Je ne peux pas répondre à cette demande. Essaie de la formuler autrement.',
  },
  en: {
    welcome: 'Hi! I’m the Meeshy agent, an artificial intelligence. Ask me a question, ask for an idea, or have me rephrase a text. I only read this conversation, and I can be wrong.',
    notActivated: 'I’m not turned on. To talk to me: Settings → Meeshy Agent.',
    quotaReached: 'You’ve used all your questions for today. See you tomorrow!',
    unavailable: 'I can’t reply right now. Write “Try again” in a moment.',
    textOnly: 'I only read written messages: no photos, voice messages or disappearing messages.',
    declined: 'I can’t answer that request. Try wording it differently.',
  },
  es: {
    welcome: '¡Hola! Soy el agente de Meeshy, una inteligencia artificial. Hazme una pregunta, pídeme una idea o que reformule un texto. Solo leo esta conversación y puedo equivocarme.',
    notActivated: 'No estoy activado. Para hablar conmigo: Ajustes → Agente Meeshy.',
    quotaReached: 'Has usado todas tus preguntas de hoy. ¡Seguimos mañana!',
    unavailable: 'No consigo responder ahora mismo. Escribe «Reintentar» dentro de un momento.',
    textOnly: 'Solo leo mensajes escritos: ni fotos, ni notas de voz, ni mensajes que desaparecen.',
    declined: 'No puedo responder a esa petición. Intenta formularla de otra manera.',
  },
  pt: {
    welcome: 'Olá! Sou o agente Meeshy, uma inteligência artificial. Faça uma pergunta, peça uma ideia ou me mande um texto para reformular. Só leio esta conversa e posso errar.',
    notActivated: 'Não estou ativado. Para falar comigo: Configurações → Agente Meeshy.',
    quotaReached: 'Você já usou todas as suas perguntas de hoje. Continuamos amanhã!',
    unavailable: 'Não consigo responder agora. Escreva “Tentar de novo” daqui a pouco.',
    textOnly: 'Só leio mensagens escritas: nada de fotos, áudios ou mensagens que desaparecem.',
    declined: 'Não posso responder a esse pedido. Tente escrever de outro jeito.',
  },
  it: {
    welcome: 'Ciao! Sono l’agente Meeshy, un’intelligenza artificiale. Fammi una domanda, chiedimi un’idea o di riformulare un testo. Leggo solo questa conversazione e posso sbagliare.',
    notActivated: 'Non sono attivato. Per parlarmi: Impostazioni → Agente Meeshy.',
    quotaReached: 'Hai usato tutte le domande di oggi. Riprendiamo domani!',
    unavailable: 'Al momento non riesco a rispondere. Scrivi «Riprova» tra un attimo.',
    textOnly: 'Leggo solo i messaggi scritti: né foto, né vocali, né messaggi che scompaiono.',
    declined: 'Non posso rispondere a questa richiesta. Prova a formularla diversamente.',
  },
  de: {
    welcome: 'Hallo! Ich bin der Meeshy-Agent, eine künstliche Intelligenz. Stell mir eine Frage, bitte mich um eine Idee oder lass mich einen Text umformulieren. Ich lese nur diese Unterhaltung und kann mich irren.',
    notActivated: 'Ich bin nicht aktiviert. So sprichst du mit mir: Einstellungen → Meeshy-Agent.',
    quotaReached: 'Du hast alle Fragen für heute gestellt. Morgen geht es weiter!',
    unavailable: 'Ich kann gerade nicht antworten. Schreib gleich „Nochmal versuchen“.',
    textOnly: 'Ich lese nur geschriebene Nachrichten: keine Fotos, Sprachnachrichten oder verschwindenden Nachrichten.',
    declined: 'Diese Anfrage kann ich nicht beantworten. Versuch es mit anderen Worten.',
  },
  ar: {
    welcome: 'مرحبًا! أنا وكيل Meeshy، ذكاء اصطناعي. اطرح عليّ سؤالًا، أو اطلب فكرة، أو اطلب إعادة صياغة نص. لا أقرأ إلا هذه المحادثة، وقد أخطئ.',
    notActivated: 'لستُ مفعّلًا. للتحدث معي: الإعدادات ← وكيل Meeshy.',
    quotaReached: 'لقد استعملت كل أسئلتك لهذا اليوم. نكمل غدًا!',
    unavailable: 'لا أستطيع الرد الآن. اكتب «أعد المحاولة» بعد قليل.',
    textOnly: 'لا أقرأ إلا الرسائل المكتوبة: لا الصور ولا الرسائل الصوتية ولا الرسائل التي تختفي.',
    declined: 'لا يمكنني الرد على هذا الطلب. جرّب صياغته بطريقة أخرى.',
  },
  'zh-Hans': {
    welcome: '你好！我是 Meeshy 智能助手，一个人工智能。你可以向我提问、要点子，或让我改写一段文字。我只读取这个对话，也可能出错。',
    notActivated: '我尚未启用。要和我聊天：设置 → Meeshy 智能助手。',
    quotaReached: '你今天的提问次数已用完，明天继续！',
    unavailable: '我现在无法回复。请稍后发送“重试”。',
    textOnly: '我只读取文字消息：不读照片、语音或会消失的消息。',
    declined: '我无法回答这个请求。请换一种说法试试。',
  },
};

export type AgentNotice = { readonly content: string; readonly language: NotificationLanguage };

export const agentNotice = (kind: AgentNoticeKind, language: string | null | undefined): AgentNotice => {
  const spoken = normalizeNotificationLanguage(language);
  return { content: NOTICES[spoken][kind], language: spoken };
};

const ALL_NOTICES: ReadonlySet<string> = new Set(Object.values(NOTICES).flatMap((texts) => Object.values(texts)));

/** Un avis n'est pas une réponse : il n'entre pas dans l'échange remis au modèle. */
export const isAgentNotice = (content: string): boolean => ALL_NOTICES.has(content.trim());
