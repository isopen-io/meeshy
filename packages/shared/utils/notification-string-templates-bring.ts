/**
 * LES PHRASES DU BRING (#26042), langue par langue — la seule table : le push, la notification de réponse, le message
 * écrit en conversation et les trois clients la reprennent par l'identifiant (`bring-phrases.ts`).
 *
 * « Yo Bro », « Yo Sis » et « Yep » ne se traduisent pas. `bring.reply.ok` est le « Je vais bien » de « Tu vas
 * bien ? » (`check.actionFine`). `bring.replyAction` suit le nom de la personne dans le titre de la notification.
 */

import type { NotificationLanguage, NotificationStringKey } from './notification-strings.js';

type BringPhraseKey = Extract<NotificationStringKey, `bring.message.${string}` | `bring.reply${string}`>;

const UNTRANSLATED = { 'bring.reply.yo_bro': 'Yo Bro', 'bring.reply.yo_sis': 'Yo Sis', 'bring.reply.yep': 'Yep' } as const;

export const BRING_PHRASE_TEMPLATES: Record<NotificationLanguage, Record<BringPhraseKey, string>> = {
  fr: {
    ...UNTRANSLATED,
    'bring.message.call_me': 'Rappelle-moi',
    'bring.message.need_help': 'J’ai besoin d’aide',
    'bring.message.where_are_you': 'Où es-tu ?',
    'bring.reply.ok': 'Je vais bien',
    'bring.reply.available': 'Je suis disponible',
    'bring.reply.coming': 'J’arrive',
    'bring.reply.operational': 'Je suis opérationnel',
    'bring.replyAction': 'répond à ton Bring',
    'bring.replyOkBody': 'C’est sa réponse à ton Bring',
  },
  en: {
    ...UNTRANSLATED,
    'bring.message.call_me': 'Call me back',
    'bring.message.need_help': 'I need help',
    'bring.message.where_are_you': 'Where are you?',
    'bring.reply.ok': 'I’m okay',
    'bring.reply.available': 'I’m available',
    'bring.reply.coming': 'I’m on my way',
    'bring.reply.operational': 'I’m operational',
    'bring.replyAction': 'is answering your Bring',
    'bring.replyOkBody': 'That’s their answer to your Bring',
  },
  es: {
    ...UNTRANSLATED,
    'bring.message.call_me': 'Llámame',
    'bring.message.need_help': 'Necesito ayuda',
    'bring.message.where_are_you': '¿Dónde estás?',
    'bring.reply.ok': 'Estoy bien',
    'bring.reply.available': 'Estoy disponible',
    'bring.reply.coming': 'Ya voy',
    'bring.reply.operational': 'Estoy en condiciones',
    'bring.replyAction': 'responde a tu Bring',
    'bring.replyOkBody': 'Es su respuesta a tu Bring',
  },
  pt: {
    ...UNTRANSLATED,
    'bring.message.call_me': 'Me liga de volta',
    'bring.message.need_help': 'Preciso de ajuda',
    'bring.message.where_are_you': 'Onde você está?',
    'bring.reply.ok': 'Estou bem',
    'bring.reply.available': 'Estou à disposição',
    'bring.reply.coming': 'Estou chegando',
    'bring.reply.operational': 'Estou a postos',
    'bring.replyAction': 'responde ao seu Bring',
    'bring.replyOkBody': 'É a resposta ao seu Bring',
  },
  de: {
    ...UNTRANSLATED,
    'bring.message.call_me': 'Ruf mich zurück',
    'bring.message.need_help': 'Ich brauche Hilfe',
    'bring.message.where_are_you': 'Wo bist du?',
    'bring.reply.ok': 'Mir geht es gut',
    'bring.reply.available': 'Ich bin verfügbar',
    'bring.reply.coming': 'Ich komme',
    'bring.reply.operational': 'Ich bin einsatzbereit',
    'bring.replyAction': 'antwortet auf deinen Bring',
    'bring.replyOkBody': 'Das ist die Antwort auf deinen Bring',
  },
  it: {
    ...UNTRANSLATED,
    'bring.message.call_me': 'Richiamami',
    'bring.message.need_help': 'Ho bisogno di aiuto',
    'bring.message.where_are_you': 'Dove sei?',
    'bring.reply.ok': 'Sto bene',
    'bring.reply.available': 'Sono disponibile',
    'bring.reply.coming': 'Arrivo',
    'bring.reply.operational': 'Sono operativo',
    'bring.replyAction': 'risponde al tuo Bring',
    'bring.replyOkBody': 'È la risposta al tuo Bring',
  },
  ar: {
    ...UNTRANSLATED,
    'bring.message.call_me': 'عاود الاتصال بي',
    'bring.message.need_help': 'أحتاج إلى مساعدة',
    'bring.message.where_are_you': 'أين أنت؟',
    'bring.reply.ok': 'أنا بخير',
    'bring.reply.available': 'أنا متاح',
    'bring.reply.coming': 'أنا قادم',
    'bring.reply.operational': 'أنا جاهز',
    'bring.replyAction': 'رد على Bring الخاص بك',
    'bring.replyOkBody': 'هذا هو الرد على Bring الخاص بك',
  },
  'zh-Hans': {
    ...UNTRANSLATED,
    'bring.message.call_me': '给我回电话',
    'bring.message.need_help': '我需要帮助',
    'bring.message.where_are_you': '你在哪里？',
    'bring.reply.ok': '我很好',
    'bring.reply.available': '我有空',
    'bring.reply.coming': '我马上到',
    'bring.reply.operational': '我准备就绪',
    'bring.replyAction': '回复了你的 Bring',
    'bring.replyOkBody': '这是对你的 Bring 的回复',
  },
};
