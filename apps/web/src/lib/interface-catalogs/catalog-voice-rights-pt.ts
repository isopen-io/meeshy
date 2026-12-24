/**
 * LES DROITS DE SA VOIX (#16419), PORTUGAIS : la section Réglages › Voix
 * et la note sous un vocal. Hors du catalogue d'interface, arrivé à son
 * plafond : chargé à la demande (`i18n-voice-rights-catalog.ts`).
 */
import type { VoiceRightsCatalog } from '../i18n-voice-rights-catalog';

const pt = {
  'voiceRights.title': 'Voz',
  'voiceRights.intro': 'Escolha o que o Meeshy pode fazer com as suas mensagens de voz.',
  'voiceRights.orientation': 'Mantenha a sua voz nas suas mensagens traduzidas.',
  'voiceRights.manage': 'Gerir',
  'voiceRights.right.voice-transcription': 'Transcrever as minhas mensagens de voz',
  'voiceRights.caption.voice-transcription': 'O texto das suas mensagens de voz aparece, traduzido, para cada destinatário.',
  'voiceRights.right.voice-translation': 'Traduzir as minhas mensagens de voz em áudio',
  'voiceRights.caption.voice-translation': 'As suas mensagens de voz ouvem-se no idioma de cada destinatário.',
  'voiceRights.right.voice-cloning': 'Manter a minha voz nas traduções',
  'voiceRights.caption.voice-cloning': 'As mensagens de voz traduzidas usam a sua própria voz.',
  'voiceRights.loading': 'A carregar…',
  'voiceRights.unavailable': 'Não foi possível ler os seus direitos de voz.',
  'voiceRights.retry': 'Tentar novamente',
  'voiceRights.refused': 'A alteração não foi guardada.',
  'voiceRights.offline': 'Sem ligação: a alteração não foi enviada.',
  'voiceRights.ageRequired': 'A clonagem de voz está reservada a pessoas com 18 anos ou mais.',
  'voiceRights.notice.message': 'Ative o consentimento de voz para que as suas mensagens de voz sejam transcritas e traduzidas.',
  'voiceRights.notice.action': 'Configurar a minha voz',
  'voiceRights.invite.title': 'Transcrever e traduzir as suas mensagens de voz?',
  'voiceRights.invite.body': 'Permita o tratamento da sua voz para que as suas mensagens de voz sejam transcritas e traduzidas. A clonagem da sua voz não é ativada.',
  'voiceRights.invite.accept': 'Ativar',
  'voiceRights.invite.later': 'Mais tarde',
  'voiceRights.invite.failed': 'O consentimento não foi guardado. A sua mensagem de voz foi enviada sem transcrição.',
} as const satisfies VoiceRightsCatalog;

export default pt;
