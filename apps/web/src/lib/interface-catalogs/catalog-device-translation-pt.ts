import type { DeviceTranslationCatalog } from '@/lib/i18n-device-translation-catalog';

/** A tradução no dispositivo (#9898) — veja `catalog-device-translation-fr.ts`. */
const ptDeviceTranslation = {
  'settings.auto_translation': 'Traduzir automaticamente para {language}',
  'settings.auto_translation.info': 'Uma tradução pode conter erros. O original fica a um toque.',
  'settings.device_translation': 'Traduzir neste dispositivo',
  'settings.device_translation.summary': 'As mensagens são traduzidas aqui, com um modelo baixado uma única vez.',
  'settings.device_translation.info': 'As mensagens são traduzidas aqui, com um modelo baixado uma única vez: cerca de 110 MB por par de idiomas. Idiomas compatíveis: francês, inglês, espanhol, português, alemão, italiano e árabe. Os outros idiomas continuam sendo traduzidos pelo servidor, nas conversas sem criptografia de ponta a ponta. O que este aparelho traduz é compartilhado com os outros membros da conversa, a menos que suas confirmações de leitura estejam desativadas.',
  'settings.device_translation.question': 'O que faz a tradução neste dispositivo?',
  'settings.section.messages': 'Mensagens',
  'settings.suggested_replies': 'Respostas sugeridas',
  'settings.suggested_replies.question': 'O que fazem as respostas sugeridas?',
  'settings.suggested_replies.info': 'As sugestões são criadas e apagadas neste dispositivo; nada sai dele.',
} satisfies DeviceTranslationCatalog;

export default ptDeviceTranslation;
