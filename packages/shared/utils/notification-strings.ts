/**
 * Catalogue i18n des textes système de notification (source unique).
 * Localisation côté serveur, à la langue résolue du destinataire (Prisme-first).
 * @see docs/superpowers/specs/2026-06-16-notification-system-i18n-design.md
 */

import type { SocialPostType } from '../types/notification.js';
import { TEMPLATES } from './notification-string-templates.js';

export const NOTIFICATION_LANGUAGES = [
  'ar', 'de', 'en', 'es', 'fr', 'it', 'pt', 'zh-Hans',
] as const;
export type NotificationLanguage = typeof NOTIFICATION_LANGUAGES[number];

export const NOTIFICATION_STRING_KEYS = [
  'reaction.message', 'reaction.comment', 'reaction.commentVerbose', 'reaction.commentContext', 'reaction.post',
  'comment.your', 'comment.generic', 'comment.repliedIn', 'comment.reply', 'comment.replyWithParent',
  'comment.genericFrom', 'comment.repliedInFrom',
  'activity.reaction',
  'activity.reactionFrom',
  'activity.share',
  'activity.shareFrom',
  'activity.repost',
  'activity.repostFrom',
  'activity.quote',
  'activity.quoteFrom',
  'comment.repliedToYours',
  'comment.subtitleOwner', 'comment.subtitleFrom', 'comment.subtitleBare',
  'mention', 'someone',
  'reference.post', 'reference.reel', 'reference.story', 'reference.status',
  'friend.story', 'friend.post', 'friend.reel', 'friend.mood', 'friend.subtitleNew',
  'call.missed', 'call.incoming.title', 'call.incoming.body', 'call.action.answer', 'call.action.decline', 'call.action.callBack',
  'call.recordingReady', 'call.recordingReady.video',
  'voicemail.title',
  'bring.ring.title', 'bring.ring.titleHidden', 'bring.ring.body', 'bring.action.stop', 'bring.stopped.title',
  'bring.message.call_me', 'bring.message.need_help', 'bring.message.where_are_you',
  'bring.reply.ok', 'bring.reply.available', 'bring.reply.coming', 'bring.reply.operational', 'bring.reply.yo_bro', 'bring.reply.yo_sis', 'bring.reply.yep',
  'bring.reply.call_you_back', 'bring.reply.five_minutes', 'bring.reply.not_now', 'bring.reply.call_me', 'bring.reply.where_are_you',
  'bring.replyAction', 'bring.replyOkBody',
  'talkie.incoming.title', 'talkie.incoming.titleHidden', 'talkie.incoming.body',
  'contact.request', 'contact.accepted',
  'contact.requestAction', 'contact.acceptedAction',
  'contact.joinedAction', 'contact.joinedBody', 'contact.joinedMany', 'contact.joinedManyBody',
  'contact.recentlyActiveAction', 'contact.recentlyActiveBody',
  'contact.acquaintanceAction', 'contact.acquaintanceBody',
  'battery.criticalAction', 'battery.probablyOffAction', 'battery.backOnAction', 'battery.chargingAction', 'battery.rechargedAction',
  'battery.levelBody', 'battery.offBody',
  'battery.askAction', 'battery.askBody', 'battery.answerYesAction', 'battery.answerNoAction', 'battery.actionYes', 'battery.actionNo',
  'unreachable.action', 'unreachable.reachableAction', 'unreachable.sinceBody', 'unreachable.batteryBody', 'unreachable.reachableBody',
  'inactivity.wellnessTitle', 'inactivity.wellnessBody', 'inactivity.alertAction', 'inactivity.alertBody', 'inactivity.respondedAction', 'inactivity.respondedBody',
  'fall.alertTitle', 'fall.alertBody', 'fall.respondedTitle', 'fall.respondedBody',
  'sos.alertTitle', 'sos.alertBody', 'sos.endedTitle', 'sos.endedBody', 'sos.ackSeen', 'sos.ackComing', 'sos.emergencyTitle', 'sos.emergencyBody',
  'unwell.alertTitle', 'unwell.alertBody', 'unwell.liftedTitle', 'unwell.liftedBody',
  'callAvailability.availableTitle', 'callAvailability.untilBody', 'callAvailability.nowBody', 'callAvailability.endedTitle', 'callAvailability.endedBody',
  'location.startedAction', 'location.startedBody', 'location.startedBodyMinutes', 'location.extendAction', 'location.reaskAction', 'location.requestBody',
  'location.proximityAction', 'location.proximityBody',
  'location.askAction', 'location.askBody', 'location.askYesAction', 'location.askYesBody', 'location.askNoAction', 'location.askNoBody',
  'check.wellbeingAskAction', 'check.wellbeingAskBody', 'check.fineAction', 'check.fineAskBody',
  'check.callAskAction', 'check.callAskBody', 'check.availableAction', 'check.availableBody', 'check.notNowAction', 'check.notNowBody',
  'check.actionFine', 'check.actionAvailable', 'check.actionCall', 'check.actionNotNow',
  'game.duoInvitedAction', 'game.duoInvitedBody', 'game.duoAcceptedAction', 'game.duoAcceptedBody',
  'game.leaguePromoted', 'game.leagueStayed', 'game.leagueRelegated',
  'game.leagueCupGold', 'game.leagueCupSilver', 'game.leagueCupBronze',
  'game.seasonStep', 'game.seasonDone', 'game.missionWindow', 'game.missionWindowFlame',
  'game.flameEvening',
  'game.photoMoment', 'game.photoMoments',
  'repost',
  'invitation.group', 'invitation.direct',
  'group.added', 'group.newContact',
  'community.added', 'community.joinRejected',
  'attachment.photo', 'attachment.video', 'attachment.audio', 'attachment.document', 'attachment.files',
  'attachment.contact',
  'content.location', 'content.sticker', 'content.invitation',
  'content.storyReply.yours', 'content.storyReply.other',
  'content.action.openMap', 'content.action.join', 'message.action.reply',
  'login.newDevice.title',
  'e2ee.deviceVerification.title', 'e2ee.deviceVerification.body',
  'e2ee.deviceVerification.groupedTitle', 'e2ee.deviceVerification.groupedBody',
  'push.private',
  'engagement.badgeEarned', 'engagement.streakMilestone', 'engagement.levelUp',
  'engagement.achievementUnlocked',
  'engagement.tierTitle', 'engagement.tierBody', 'engagement.badgeExploit', 'engagement.levelUpBody',
  'member.joinedAction', 'member.joinedConversationAction',
  'moderation.removedMessageIn', 'moderation.removedMessage', 'moderation.removedPost',
  'moderation.removedReel', 'moderation.removedStory', 'moderation.removedComment', 'moderation.removedSound', 'moderation.reason',
  'moderation.madePrivatePost', 'moderation.madePrivateReel', 'moderation.madePrivateStory',
  'moderation.audienceChanged',
] as const;
export type NotificationStringKey = typeof NOTIFICATION_STRING_KEYS[number];

/**
 * Le kind qui traverse le FIL — exactement `SocialPostType`, donc exactement
 * `enum PostType`. Le catalogue et le fil ne peuvent pas diverger : c'est le
 * même type, pas deux listes tenues à jour en parallèle (#4906).
 */
export type NotificationPostKind = SocialPostType;

/**
 * La clé de PROSE du catalogue — ce n'est PAS un identifiant de fil.
 *
 * Elle porte `'MOOD'` en plus des quatre valeurs du fil, et c'est voulu :
 * `docs/product/meeshy-composer-modele.md` § 7 dit que le quatrième profil
 * s'appelle `status` dans le CODE et « mood » dans la PROSE, **et que les deux
 * sont justes**. Ce type est la moitié PROSE de cette frontière. Il sert à
 * deux choses, toutes deux des lectures :
 *
 *  1. **nommer le libellé** — « Nouvelle humeur », « votre humeur », « on
 *     {author}'s mood » : le mot que l'auteur lit, et que le § 7 protège ;
 *  2. **tolérer une charge déjà persistée** qui porte encore `'MOOD'` — un
 *     contrat neuf s'ajoute à l'ancien, il ne le remplace pas, et le serveur
 *     ne doit pas moins bien rendre une notification qu'il rendait hier.
 *
 * Ce qui est INTERDIT est l'inverse : émettre `'MOOD'` comme discriminant.
 * `SocialPostType` (`types/notification.ts`) est le seul type des champs qui
 * voyagent, et il ne le connaît plus. Cliquet :
 * `__tests__/types/social-post-type-wire-guard.test.ts`.
 */
export type NotificationPostLabelKind = NotificationPostKind | 'MOOD';

export type NotificationCallKind = 'audio' | 'video';

export type NotificationStringParams = {
  readonly emoji?: string;
  readonly actor?: string;
  readonly title?: string;
  readonly preview?: string;
  readonly author?: string;
  readonly count?: number;
  readonly callIcon?: string;
  /** `game.missionWindow` : l'activité de la mission et les deux bornes de sa plage, déjà localisées ; `game.missionWindowFlame` y ajoute `count`, la hauteur de la Flamme. */
  readonly mission?: string;
  readonly start?: string;
  readonly end?: string;
  /** Une grandeur déjà formatée à la locale du lecteur (« 1 000 ») — l'exploit d'un palier (#10298). */
  readonly value?: string;
  /**
   * L'entité nommée par le libellé. Typée en clé de PROSE, pas en valeur de
   * fil : le catalogue est un dictionnaire, il RENDRA ce qu'on lui donne — y
   * compris le nom produit « MOOD » d'une charge déjà persistée.
   */
  readonly postType?: NotificationPostLabelKind;
  readonly callType?: NotificationCallKind;
  readonly isStory?: boolean;
};

/**
 * La clé que les tables de PROSE indexent : un STATUS s'y lit « humeur »
 * (§ 7), donc les tables n'ont pas de colonne STATUS — aucune notification ne
 * peut plus dire « votre statut » d'un mood (#10526). `postProseKind` est la
 * seule traduction STATUS → MOOD du catalogue.
 */
export type NotificationProseKind = Exclude<NotificationPostLabelKind, 'STATUS'>;

type ObjMap = Record<NotificationProseKind, string>;
type CallMap = Record<NotificationCallKind, string>;

// "votre X" (possessif) — comment.your, repost
const POSS_OBJ: Record<NotificationLanguage, ObjMap> = {
  fr: { POST: 'votre publication', STORY: 'votre story', MOOD: 'votre humeur', REEL: 'votre réel' },
  en: { POST: 'your post', STORY: 'your story', MOOD: 'your mood', REEL: 'your reel' },
  es: { POST: 'tu publicación', STORY: 'tu historia', MOOD: 'tu estado de ánimo', REEL: 'tu reel' },
  pt: { POST: 'sua publicação', STORY: 'sua story', MOOD: 'seu humor', REEL: 'seu reel' },
  de: { POST: 'deinen Beitrag', STORY: 'deine Story', MOOD: 'deine Stimmung', REEL: 'deinen Reel' },
  it: { POST: 'il tuo post', STORY: 'la tua storia', MOOD: 'il tuo stato d’animo', REEL: 'il tuo reel' },
  ar: { POST: 'منشورك', STORY: 'قصتك', MOOD: 'مزاجك', REEL: 'ريلك' },
  'zh-Hans': { POST: '你的帖子', STORY: '你的快拍', MOOD: '你的心情', REEL: '你的短视频' },
};

// "à votre X" (préposition de réaction + possessif) — reaction.post
const REACT_OBJ: Record<NotificationLanguage, ObjMap> = {
  fr: { POST: 'à votre publication', STORY: 'à votre story', MOOD: 'à votre humeur', REEL: 'à votre réel' },
  en: { POST: 'to your post', STORY: 'to your story', MOOD: 'to your mood', REEL: 'to your reel' },
  es: { POST: 'a tu publicación', STORY: 'a tu historia', MOOD: 'a tu estado de ánimo', REEL: 'a tu reel' },
  pt: { POST: 'à sua publicação', STORY: 'à sua story', MOOD: 'ao seu humor', REEL: 'ao seu reel' },
  de: { POST: 'auf deinen Beitrag', STORY: 'auf deine Story', MOOD: 'auf deine Stimmung', REEL: 'auf deinen Reel' },
  it: { POST: 'al tuo post', STORY: 'alla tua storia', MOOD: 'al tuo stato d’animo', REEL: 'al tuo reel' },
  ar: { POST: 'على منشورك', STORY: 'على قصتك', MOOD: 'على مزاجك', REEL: 'على ريلك' },
  'zh-Hans': { POST: '你的帖子', STORY: '你的快拍', MOOD: '你的心情', REEL: '你的短视频' },
};

// "une X" (indéfini, accusatif) — comment.generic
const INDEF_OBJ: Record<NotificationLanguage, ObjMap> = {
  fr: { POST: 'une publication', STORY: 'une story', MOOD: 'une humeur', REEL: 'un réel' },
  en: { POST: 'a post', STORY: 'a story', MOOD: 'a mood', REEL: 'a reel' },
  es: { POST: 'una publicación', STORY: 'una historia', MOOD: 'un estado de ánimo', REEL: 'un reel' },
  pt: { POST: 'uma publicação', STORY: 'uma story', MOOD: 'um humor', REEL: 'um reel' },
  de: { POST: 'einen Beitrag', STORY: 'eine Story', MOOD: 'eine Stimmung', REEL: 'einen Reel' },
  it: { POST: 'un post', STORY: 'una storia', MOOD: 'uno stato d’animo', REEL: 'un reel' },
  ar: { POST: 'منشورًا', STORY: 'قصة', MOOD: 'مزاجًا', REEL: 'ريلًا' },
  'zh-Hans': { POST: '帖子', STORY: '快拍', MOOD: '心情', REEL: '短视频' },
};

// "dans une X" (locatif/datif) — comment.repliedIn
const LOC_OBJ: Record<NotificationLanguage, ObjMap> = {
  fr: { POST: 'dans une publication', STORY: 'dans une story', MOOD: 'dans une humeur', REEL: 'dans un réel' },
  en: { POST: 'in a post', STORY: 'in a story', MOOD: 'in a mood', REEL: 'in a reel' },
  es: { POST: 'en una publicación', STORY: 'en una historia', MOOD: 'en un estado de ánimo', REEL: 'en un reel' },
  pt: { POST: 'em uma publicação', STORY: 'em uma story', MOOD: 'em um humor', REEL: 'em um reel' },
  de: { POST: 'in einem Beitrag', STORY: 'in einer Story', MOOD: 'in einer Stimmung', REEL: 'in einem Reel' },
  it: { POST: 'in un post', STORY: 'in una storia', MOOD: 'in uno stato d’animo', REEL: 'in un reel' },
  ar: { POST: 'في منشور', STORY: 'في قصة', MOOD: 'في مزاج', REEL: 'في ريل' },
  'zh-Hans': { POST: '在帖子中', STORY: '在快拍中', MOOD: '在心情中', REEL: '在短视频中' },
};

// Nom capitalisé nu (subtitle "{nounCap} de {author}" / bare)
const POST_NOUN_CAP: Record<NotificationLanguage, ObjMap> = {
  fr: { POST: 'Publication', STORY: 'Story', MOOD: 'Humeur', REEL: 'Réel' },
  en: { POST: 'Post', STORY: 'Story', MOOD: 'Mood', REEL: 'Reel' },
  es: { POST: 'Publicación', STORY: 'Historia', MOOD: 'Estado de ánimo', REEL: 'Reel' },
  pt: { POST: 'Publicação', STORY: 'Story', MOOD: 'Humor', REEL: 'Reel' },
  de: { POST: 'Beitrag', STORY: 'Story', MOOD: 'Stimmung', REEL: 'Reel' },
  it: { POST: 'Post', STORY: 'Storia', MOOD: 'Stato d’animo', REEL: 'Reel' },
  ar: { POST: 'منشور', STORY: 'قصة', MOOD: 'مزاج', REEL: 'ريل' },
  'zh-Hans': { POST: '帖子', STORY: '快拍', MOOD: '心情', REEL: '短视频' },
};

// Nom nu, non capitalisé — pour les langues qui placent le possesseur AVANT
// l'objet (« Windie Nh’s reel », « Windie Nh 的短视频 ») et ne peuvent donc pas
// réutiliser la forme indéfinie (« a reel »).
const BARE_OBJ: Record<NotificationLanguage, ObjMap> = {
  fr: { POST: 'publication', STORY: 'story', MOOD: 'humeur', REEL: 'réel' },
  en: { POST: 'post', STORY: 'story', MOOD: 'mood', REEL: 'reel' },
  es: { POST: 'publicación', STORY: 'historia', MOOD: 'estado de ánimo', REEL: 'reel' },
  pt: { POST: 'publicação', STORY: 'story', MOOD: 'humor', REEL: 'reel' },
  de: { POST: 'Beitrag', STORY: 'Story', MOOD: 'Stimmung', REEL: 'Reel' },
  it: { POST: 'post', STORY: 'storia', MOOD: 'stato d’animo', REEL: 'reel' },
  ar: { POST: 'منشور', STORY: 'قصة', MOOD: 'مزاج', REEL: 'ريل' },
  'zh-Hans': { POST: '帖子', STORY: '快拍', MOOD: '心情', REEL: '短视频' },
};

// Subtitle "Votre X" (forme nominative possessive, gérée par langue)
const SUBTITLE_OWNER: Record<NotificationLanguage, ObjMap> = {
  fr: { POST: 'Votre publication', STORY: 'Votre story', MOOD: 'Votre humeur', REEL: 'Votre réel' },
  en: { POST: 'Your post', STORY: 'Your story', MOOD: 'Your mood', REEL: 'Your reel' },
  es: { POST: 'Tu publicación', STORY: 'Tu historia', MOOD: 'Tu estado de ánimo', REEL: 'Tu reel' },
  pt: { POST: 'Sua publicação', STORY: 'Sua story', MOOD: 'Seu humor', REEL: 'Seu reel' },
  de: { POST: 'Dein Beitrag', STORY: 'Deine Story', MOOD: 'Deine Stimmung', REEL: 'Dein Reel' },
  it: { POST: 'Il tuo post', STORY: 'La tua storia', MOOD: 'Il tuo stato d’animo', REEL: 'Il tuo reel' },
  ar: { POST: 'منشورك', STORY: 'قصتك', MOOD: 'مزاجك', REEL: 'ريلك' },
  'zh-Hans': { POST: '你的帖子', STORY: '你的快拍', MOOD: '你的心情', REEL: '你的短视频' },
};

// Subtitle "Nouvelle X" (forme avec accord de genre, gérée par langue)
const FRIEND_SUBTITLE: Record<NotificationLanguage, ObjMap> = {
  fr: { POST: 'Nouvelle publication', STORY: 'Nouvelle story', MOOD: 'Nouvelle humeur', REEL: 'Nouveau réel' },
  en: { POST: 'New post', STORY: 'New story', MOOD: 'New mood', REEL: 'New reel' },
  es: { POST: 'Nueva publicación', STORY: 'Nueva historia', MOOD: 'Nuevo estado de ánimo', REEL: 'Nuevo reel' },
  pt: { POST: 'Nova publicação', STORY: 'Nova story', MOOD: 'Novo humor', REEL: 'Novo reel' },
  de: { POST: 'Neuer Beitrag', STORY: 'Neue Story', MOOD: 'Neue Stimmung', REEL: 'Neuer Reel' },
  it: { POST: 'Nuovo post', STORY: 'Nuova storia', MOOD: 'Nuovo stato d’animo', REEL: 'Nuovo reel' },
  ar: { POST: 'منشور جديد', STORY: 'قصة جديدة', MOOD: 'مزاج جديد', REEL: 'ريل جديد' },
  'zh-Hans': { POST: '新帖子', STORY: '新快拍', MOOD: '新心情', REEL: '新短视频' },
};

// Corps du push VoIP d'appel entrant — phrase complète par type d'appel
// (le hardcode français « Appel vidéo »/« Appel audio » violait le Prisme,
// audit appels 2026-07-11 #11).
const INCOMING_CALL_BODY: Record<NotificationLanguage, CallMap> = {
  fr: { audio: 'Appel audio', video: 'Appel vidéo' },
  en: { audio: 'Audio call', video: 'Video call' },
  es: { audio: 'Llamada de voz', video: 'Videollamada' },
  pt: { audio: 'Chamada de voz', video: 'Chamada de vídeo' },
  de: { audio: 'Sprachanruf', video: 'Videoanruf' },
  it: { audio: 'Chiamata vocale', video: 'Videochiamata' },
  ar: { audio: 'مكالمة صوتية', video: 'مكالمة فيديو' },
  'zh-Hans': { audio: '语音通话', video: '视频通话' },
};

const CALL_LABEL: Record<NotificationLanguage, CallMap> = {
  fr: { audio: 'audio', video: 'vidéo' },
  en: { audio: 'audio', video: 'video' },
  es: { audio: 'de voz', video: 'de vídeo' },
  pt: { audio: 'de voz', video: 'de vídeo' },
  de: { audio: 'Anruf', video: 'Videoanruf' },
  it: { audio: 'vocale', video: 'video' },
  ar: { audio: 'صوتية', video: 'فيديو' },
  'zh-Hans': { audio: '语音通话', video: '视频通话' },
};

// Contexte de reaction.commentVerbose : " sur le <entité> de {author}", entité-conscient.
// Couvre les clés de PROSE (`NotificationProseKind`) — une réaction à un commentaire sur un REEL/STATUS
// ne s'effondre plus vers « post » (symétrie avec reaction.post qui porte déjà le postType).
const COMMENT_CONTEXT: Record<NotificationLanguage, ObjMap> = {
  fr: { POST: ' sur le post de {author}', STORY: ' sur la story de {author}', MOOD: ' sur l’humeur de {author}', REEL: ' sur le réel de {author}' },
  en: { POST: ' on {author}’s post', STORY: ' on {author}’s story', MOOD: ' on {author}’s mood', REEL: ' on {author}’s reel' },
  es: { POST: ' en la publicación de {author}', STORY: ' en la historia de {author}', MOOD: ' en el estado de ánimo de {author}', REEL: ' en el reel de {author}' },
  pt: { POST: ' na publicação de {author}', STORY: ' na story de {author}', MOOD: ' no humor de {author}', REEL: ' no reel de {author}' },
  de: { POST: ' im Beitrag von {author}', STORY: ' in der Story von {author}', MOOD: ' in der Stimmung von {author}', REEL: ' im Reel von {author}' },
  it: { POST: ' nel post di {author}', STORY: ' nella storia di {author}', MOOD: ' nello stato d’animo di {author}', REEL: ' nel reel di {author}' },
  ar: { POST: ' على منشور {author}', STORY: ' على قصة {author}', MOOD: ' على مزاج {author}', REEL: ' على ريل {author}' },
  'zh-Hans': { POST: '（在 {author} 的帖子中）', STORY: '（在 {author} 的快拍中）', MOOD: '（在 {author} 的心情中）', REEL: '（在 {author} 的短视频中）' },
};

const SUPPORTED = new Set<string>(NOTIFICATION_LANGUAGES);

export function normalizeNotificationLanguage(code?: string | null): NotificationLanguage {
  if (!code) return 'fr';
  const lc = code.toLowerCase();
  if (lc.startsWith('zh')) return 'zh-Hans';
  const base = lc.split(/[-_]/)[0] ?? '';
  return SUPPORTED.has(base) ? (base as NotificationLanguage) : 'fr';
}

type ByteUnits = { readonly b: string; readonly kb: string; readonly mb: string };

/**
 * Unités d’octets par langue. Le français emploie la notation « octet »
 * (o / Ko / Mo) ; toutes les autres langues du catalogue utilisent la notation
 * B / KB / MB, universellement lisible dans un contexte technique. Sans cette
 * localisation, une notification anglaise/allemande affichait « 15.0 Mo » —
 * mot localisé (Video / Foto…) mais unité de taille restée française.
 */
const FRENCH_BYTE_UNITS: ByteUnits = { b: 'o', kb: 'Ko', mb: 'Mo' };
const DEFAULT_BYTE_UNITS: ByteUnits = { b: 'B', kb: 'KB', mb: 'MB' };

/**
 * Formate une taille de fichier en octets vers un libellé court localisé.
 *
 * La langue est normalisée via {@link normalizeNotificationLanguage} (parité
 * stricte avec {@link notificationString}), donc `'fr-FR'` → `'fr'`, `'en-US'`
 * → `'en'`, une langue hors catalogue → `'fr'`.
 *
 * Le palier bascule sur la valeur ARRONDIE (comme `formatCallDataSize`) : sinon
 * 1 048 500 o (< 1 Mio, mais /1024 = 1023,93) afficherait « 1024 Ko » au lieu de
 * « 1.0 Mo ».
 */
export function formatFileSizeI18n(lang: string | null | undefined, bytes: number): string {
  const units = normalizeNotificationLanguage(lang) === 'fr' ? FRENCH_BYTE_UNITS : DEFAULT_BYTE_UNITS;
  if (bytes < 1024) return `${bytes} ${units.b}`;
  const kb = Math.round(bytes / 1024);
  if (kb < 1024) return `${kb} ${units.kb}`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} ${units.mb}`;
}

function interpolate(template: string, tokens: Record<string, string>): string {
  // Chaque `{token}` capture aussi l'espace qui le flanque. Un token absent
  // (`emoji` est optionnel, mais les templates l'enchâssent entre deux espaces)
  // ne doit pas laisser d'espace orphelin : entre deux espaces il se réduit à un
  // seul, en bord il disparaît. Une valeur NON vide conserve ses espaces
  // littéraux tels quels — le contenu utilisateur n'est jamais altéré, et le
  // contexte à espace-en-tête de `COMMENT_CONTEXT` reste intact.
  return template.replace(/( ?)\{(\w+)\}( ?)/g, (_match, lead: string, key: string, tail: string) => {
    const value = tokens[key];
    if (value === undefined || value === '') {
      return lead && tail ? ' ' : '';
    }
    return lead + value + tail;
  });
}

export function notificationString(
  lang: string | null | undefined,
  key: NotificationStringKey,
  params: NotificationStringParams = {},
): string {
  const L = normalizeNotificationLanguage(lang);
  const template = TEMPLATES[L][key];
  if (template === undefined) return '';

  const tokens: Record<string, string> = {
    emoji: params.emoji ?? '',
    actor: params.actor ?? '',
    title: params.title ?? '',
    preview: params.preview ?? '',
    author: params.author ?? '',
    count: params.count != null ? String(params.count) : '',
    callIcon: params.callIcon ?? '',
    mission: params.mission ?? '',
    start: params.start ?? '',
    end: params.end ?? '',
    value: params.value ?? '',
  };

  const prose = postProseKind(params.postType);
  if (prose) {
    tokens.possObj = POSS_OBJ[L][prose];
    tokens.reactObj = REACT_OBJ[L][prose];
    tokens.indefObj = INDEF_OBJ[L][prose];
    tokens.locObj = LOC_OBJ[L][prose];
    tokens.nounCap = POST_NOUN_CAP[L][prose];
    tokens.bareObj = BARE_OBJ[L][prose];
    tokens.ownerSubtitle = SUBTITLE_OWNER[L][prose];
    tokens.friendSubtitle = FRIEND_SUBTITLE[L][prose];
  }
  if (params.callType) {
    tokens.callLabel = CALL_LABEL[L][params.callType];
    tokens.callBody = INCOMING_CALL_BODY[L][params.callType];
  }

  if (key === 'reaction.commentVerbose' || key === 'reaction.commentContext') {
    // postType (entité réelle) prime ; `isStory` reste un repli legacy binaire.
    const kind: NotificationProseKind = prose ?? (params.isStory ? 'STORY' : 'POST');
    tokens.context = params.author
      ? interpolate(COMMENT_CONTEXT[L][kind], { author: params.author })
      : '';
  }

  return interpolate(template, tokens);
}

// ──────────────────────────────────────────────────────────────────────────
// Display builder — titre (headline) + sous-titre localisés (source unique)
// ──────────────────────────────────────────────────────────────────────────
//
// La liste in-app (iOS/iPadOS/macOS) et le web affichent un titre « acteur +
// action » précis et conscient de l'entité (story / réel / publication / humeur
// / statut). Historiquement ce titre était reconstruit côté client en français
// codé en dur — d'où des libellés imprécis et non localisés (« a commenté votre
// publication » même pour une réponse à un commentaire sur une story).
//
// `buildNotificationDisplay` centralise ce calcul côté serveur, à la langue
// résolue du destinataire (Prisme-first). Le résultat est PERSISTÉ sur la
// Notification puis renvoyé tel quel via REST / socket / push — donc identique
// sur toutes les plateformes. Le client n'ajoute QUE la décoration dépendante
// de l'appareil : la date locale (fuseau + format régional).
//
// Le sous-titre retourné NE contient PAS de date — le client l'append.
// Retourne `{ title: null }` pour les types non gérés ici (messages, appels,
// système…) : le client conserve alors son rendu de repli.

export type NotificationDisplayInput = {
  readonly type: string;
  /** Nom affiché de l'acteur (déjà résolu). */
  readonly actorName?: string | null;
  /** Type d'entité sociale liée (pilote l'accord et le nom) — normalisé en interne. */
  readonly postType?: string | null;
  readonly emoji?: string | null;
  /** Aperçu du commentaire parent (réponse à un commentaire). */
  readonly parentCommentPreview?: string | null;
  /**
   * Nom de l'AUTEUR du contenu visé, quand ce n'est pas le lecteur — « a
   * commenté un réel DE WINDIE NH ». Fusionné dans la phrase d'action plutôt
   * que juxtaposé en sous-titre, pour que la formulation soit la même que
   * lorsque le contenu appartient au lecteur (« a commenté VOTRE réel »).
   *
   * Ignoré par les types dont l'action est déjà possessive : « a commenté
   * votre réel de Windie Nh » désignerait deux propriétaires.
   */
  readonly authorName?: string | null;
  /**
   * Nom CANONIQUE de la conversation visée, quand la phrase doit la nommer —
   * « a rejoint Les Amis » (#10299). Absent ou vide ⇒ « la conversation ».
   */
  readonly conversationTitle?: string | null;
};

export type NotificationDisplay = {
  /** Titre « acteur + action » localisé, conscient de l'entité, ou null. */
  readonly title: string | null;
  /** Base de sous-titre localisée (SANS date — le client l'append), ou null. */
  readonly subtitle: string | null;
  /**
   * L'action SEULE, sans l'acteur (« a commenté un réel ») — le titre en est
   * exactement la composition `<acteur> <action>`.
   *
   * Elle existe parce qu'une bannière push iOS ne peut PAS porter le titre
   * riche : sur le chemin Communication Notification, iOS réécrit le titre
   * avec le `displayName` de l'`INPerson` expéditeur. L'action doit donc
   * voyager séparément pour être rendue sous le nom. `null` partout où
   * `title` est `null`.
   */
  readonly action: string | null;
};

/**
 * La clé de libellé par type de contenu référençant — UNE ligne par valeur que
 * la base sait produire.
 *
 * Elle en portait une cinquième, `MOOD: 'reference.status'`, qui était une
 * TRADUCTION INTERNE entre deux noms d'une même chose. Le § 7 dit qu'il n'y en
 * a qu'un sur le fil : la traduction se fait maintenant UNE fois, à la
 * frontière (`wirePostKind`), et cette table n'a plus à la connaître (#4906).
 */
const REFERENCE_KEY_BY_KIND: Record<NotificationPostKind, NotificationStringKey> = {
  POST: 'reference.post',
  REEL: 'reference.reel',
  STORY: 'reference.story',
  STATUS: 'reference.status',
};

/**
 * Les clés que le catalogue sait rendre — PROJECTION d'un `ObjMap`, jamais une
 * liste tenue à la main. Une liste recopiée est exactement ce qui laisse un
 * membre neuf de `PostType` passer pour « inconnu » et retomber sur le libellé
 * générique : ici, le membre neuf casse d'abord les neuf tables de libellés
 * (elles sont exhaustives par type), puis entre ici tout seul.
 */
const POST_LABEL_KINDS: ReadonlySet<string> = new Set(Object.keys(POST_NOUN_CAP.fr));

/**
 * La frontière, en une fonction : une clé de PROSE devient l'identifiant que
 * le FIL connaît. C'est le SEUL endroit du catalogue où « MOOD » se traduit
 * vers le fil — partout ailleurs il reste un mot, jamais un discriminant.
 */
const wirePostKind = (kind: NotificationProseKind): NotificationPostKind =>
  kind === 'MOOD' ? 'STATUS' : kind;

/**
 * Le mot qu'un lecteur lit pour un contenu : un STATUS est une « humeur »
 * (§ 7) — qu'on le republie, y réagisse, le commente ou y soit mentionné
 * (#10525, #10526). Prose seulement : le discriminant du fil reste STATUS.
 * Tolérante par contrat : une charge déjà persistée en `'MOOD'` se rend
 * encore, un type absent ou inconnu rend `undefined`.
 */
export function postProseKind(kind?: string | null): NotificationProseKind | undefined {
  if (!kind) return undefined;
  const up = kind.toUpperCase();
  const prose = up === 'STATUS' ? 'MOOD' : up;
  return POST_LABEL_KINDS.has(prose) ? (prose as NotificationProseKind) : undefined;
}

/**
 * L'action d'une arrivée de membre, SANS l'acteur — « a rejoint Les Amis ».
 * Site UNIQUE : le titre persisté (`buildNotificationDisplay`) et le corps de
 * push (`fanout/member-joined.ts`) la composent ici, donc ne divergent pas.
 */
export function memberJoinedAction(lang: string | null | undefined, conversationTitle?: string | null): string {
  const title = conversationTitle?.trim();
  return title
    ? notificationString(lang, 'member.joinedAction', { title })
    : notificationString(lang, 'member.joinedConversationAction');
}

export function buildNotificationDisplay(
  lang: string | null | undefined,
  input: NotificationDisplayInput,
): NotificationDisplay {
  const L = normalizeNotificationLanguage(lang);
  const actor = (input.actorName && input.actorName.trim() !== '')
    ? input.actorName.trim()
    : notificationString(L, 'someone');
  const emoji = input.emoji ?? undefined;
  const kind = postProseKind(input.postType);
  const ns = (key: NotificationStringKey, postType?: NotificationProseKind) =>
    notificationString(L, key, { ...(emoji ? { emoji } : {}), ...(postType ? { postType } : {}) });
  const nounCap = kind ? notificationString(L, 'comment.subtitleBare', { postType: kind }) : null;
  const author = (input.authorName && input.authorName.trim() !== '') ? input.authorName.trim() : null;
  // Un seul point de composition : le titre NAÎT du fragment d'action, et le
  // fragment est conservé tel quel. Rien ne peut diverger entre les deux.
  const framed = (fragment: string, subtitle: string | null): NotificationDisplay => ({
    title: `${actor} ${fragment}`.trim(),
    subtitle,
    action: fragment,
  });

  switch (input.type) {
    // ── Réactions sur contenu (post / story / humeur / réel) ──
    case 'post_like':
    case 'story_reaction':
    case 'status_reaction':
      return framed(
        ns('reaction.post', kind ?? 'POST'),
        kind ? notificationString(L, 'comment.subtitleOwner', { postType: kind }) : null,
      );

    // ── Commentaire sur VOTRE contenu ──
    case 'post_comment':
    case 'story_new_comment': {
      const ownKind = kind ?? (input.type === 'story_new_comment' ? 'STORY' : 'POST');
      return framed(
        ns('comment.your', ownKind),
        notificationString(L, 'comment.subtitleOwner', { postType: ownKind }),
      );
    }

    // ── Commentaire sur le contenu d'un AMI (fil / engagement) ──
    //
    // L'auteur du contenu, quand on le connaît, entre DANS la phrase : la
    // forme « de {author} » ne se concatène pas côté serveur car les langues
    // ne s'accordent pas sur sa place (« Windie Nh’s reel », « Windie Nh 的
    // 短视频 ») — chaque catalogue porte donc sa propre variante.
    case 'friend_story_comment':
      return framed(
        author
          ? notificationString(L, 'comment.genericFrom', { postType: kind ?? 'STORY', author })
          : ns('comment.generic', kind ?? 'STORY'),
        nounCap,
      );
    // ── Réaction d'un tiers au contenu d'un proche, relayée (#14068) ──
    case 'friend_content_reaction':
      return framed(
        author
          ? notificationString(L, 'activity.reactionFrom', { ...(emoji ? { emoji } : {}), postType: kind ?? 'POST', author })
          : ns('activity.reaction', kind ?? 'POST'),
        nounCap,
      );
    // ── Partage, relayé à l'entourage (#14069) — sans auteur tiers : son propre contenu ──
    case 'friend_content_share':
      return framed(
        author
          ? notificationString(L, 'activity.shareFrom', { postType: kind ?? 'POST', author })
          : ns('activity.share', kind ?? 'POST'),
        nounCap,
      );
    // ── Republication (#14070) et citation (#14072), relayées à l'entourage de l'auteur ──
    case 'friend_content_repost':
      return framed(
        author ? notificationString(L, 'activity.repostFrom', { postType: kind ?? 'POST', author }) : ns('activity.repost', kind ?? 'POST'),
        nounCap,
      );
    case 'friend_content_quote':
      return framed(
        author ? notificationString(L, 'activity.quoteFrom', { postType: kind ?? 'POST', author }) : ns('activity.quote', kind ?? 'POST'),
        nounCap,
      );
    case 'story_thread_reply':
      return framed(
        author
          ? notificationString(L, 'comment.repliedInFrom', { postType: kind ?? 'STORY', author })
          : ns('comment.repliedIn', kind ?? 'STORY'),
        nounCap,
      );

    // ── Réponse à VOTRE commentaire (corrige le bug « a commenté votre publication ») ──
    case 'comment_reply': {
      const parent = input.parentCommentPreview?.trim();
      return framed(
        notificationString(L, 'comment.repliedToYours'),
        (parent && parent !== '')
          ? notificationString(L, 'comment.replyWithParent', { preview: parent })
          : (nounCap ?? notificationString(L, 'comment.reply')),
      );
    }

    // ── Réaction sur VOTRE commentaire ──
    case 'comment_like':
    case 'comment_reaction':
      return framed(ns('reaction.comment'), nounCap);

    // ── Relation : demande reçue / demande acceptée ──
    //
    // Sans phrase d'action, ces deux types n'avaient qu'un `content` en GROUPE
    // NOMINAL (« Nouvelle demande de contact ») : une bannière ne peut pas en
    // tirer « X veut se connecter » sans réécrire du français en dur, ce que le
    // Prisme (i18n serveur) interdit. Aucun sous-titre : il n'y a pas de
    // contenu visé dont on nommerait l'entité.
    case 'friend_request':
    case 'contact_request':
      return framed(notificationString(L, 'contact.requestAction'), null);
    case 'friend_accepted':
    case 'contact_accepted':
      return framed(notificationString(L, 'contact.acceptedAction'), null);

    // ── Un contact du carnet vient d'arriver (#8105) : « Marie est sur Meeshy ! » ──
    case 'contact_joined':
      return framed(notificationString(L, 'contact.joinedAction'), null);

    // ── Un contact est revenu (#8285) : « Marie était sur Meeshy récemment » ──
    case 'contact_recently_active':
      return framed(notificationString(L, 'contact.recentlyActiveAction'), null);

    // ── La messagerie d'appel manqué (#21180) : « Message de Jean après un appel manqué ».
    //    Pas de fragment d'action : la bannière garde l'acteur en titre et la pièce au corps. ──
    case 'voicemail':
      return { title: notificationString(L, 'voicemail.title', { actor }), subtitle: null, action: null };

    // ── La Connaissance est née toute seule (#13932) : « Marie est maintenant une Connaissance » ──
    case 'relation_acquaintance':
      return framed(notificationString(L, 'contact.acquaintanceAction'), null);

    // ── Le jeu (#9490) : un duo se joue entre amis, on nomme l'ami. La ligue et la saison
    //    n'ont pas d'acteur : le titre reste au client, la phrase est dans le corps. ──
    case 'game_duo_invited':
      return framed(notificationString(L, 'game.duoInvitedAction'), null);
    case 'game_duo_accepted':
      return framed(notificationString(L, 'game.duoAcceptedAction'), null);

    // ── Un membre arrive dans une conversation (#10299) : « Awa a rejoint Les Amis » ──
    //
    // La phrase NOMME la conversation, comme le sous-titre d'un message de
    // groupe. L'action est aussi le CORPS que l'éventail pousse
    // (`memberJoinedAction`) : la bannière iOS la dédoublonne contre le corps,
    // FCM et WebPush — sans sous-titre — la lisent dans le corps.
    case 'member_joined':
      return framed(memberJoinedAction(L, input.conversationTitle), null);

    // ── Republication (#10525) : « a republié votre réel / story / humeur / publication » ──
    //
    // Le verbe est celui du bouton (« Republier »), jamais « partager » — qui
    // nomme l'envoi d'un lien dans une conversation. Un STATUS se DIT « humeur »
    // (`postProseKind`), le fil garde STATUS.
    case 'post_repost':
      return framed(
        ns('repost', kind ?? 'POST'),
        kind ? notificationString(L, 'comment.subtitleOwner', { postType: kind }) : null,
      );

    // ── Nouveau contenu d'un ami ──
    case 'friend_new_story':
      return framed(
        notificationString(L, 'friend.story'),
        notificationString(L, 'friend.subtitleNew', { postType: 'STORY' }),
      );
    case 'friend_new_post':
      // Un réel reste le type de notification `friend_new_post` (variante de post),
      // mais son titre ET son sous-titre restent conscients de l'entité — le
      // discriminant `postType: REEL` est justement « conservé pour l'affichage
      // client ». Sans titre réel-conscient, un nouveau réel s'annonçait « a
      // publié un nouveau post » alors que le sous-titre disait déjà « Nouveau
      // réel » : titre et sous-titre se contredisaient sur la même entrée.
      return framed(
        notificationString(L, kind === 'REEL' ? 'friend.reel' : 'friend.post'),
        notificationString(L, 'friend.subtitleNew', { postType: kind === 'REEL' ? 'REEL' : 'POST' }),
      );
    case 'friend_new_mood':
      // « MOOD » est ici une clé de PROSE, jamais un discriminant : le
      // sous-titre que l'auteur lit dit « Nouvelle humeur », et c'est
      // exactement la moitié de la frontière que le § 7 protège. Le
      // discriminant qui voyage avec la notification, lui, dit STATUS.
      return framed(
        notificationString(L, 'friend.mood'),
        notificationString(L, 'friend.subtitleNew', { postType: 'MOOD' }),
      );

    // ── Référence dans un contenu, ou mention en conversation / commentaire ──
    case 'mention':
    case 'user_mentioned':
      // Le type du contenu décide du libellé. Absent, c'est une mention en
      // conversation ou en commentaire : le libellé générique reste le bon.
      //
      // Deux variables parce que deux questions : `kind` NOMME l'entité (prose,
      // le mot que l'auteur lit), `wirePostKind(kind)` la ROUTE vers sa clé de
      // libellé (identifiant, ce que la base sait produire).
      return kind
        ? framed(ns(REFERENCE_KEY_BY_KIND[wirePostKind(kind)]), nounCap)
        : framed(notificationString(L, 'mention'), nounCap);

    default:
      // Types non gérés ici (messages, appels, contacts, système…) :
      // le client conserve son rendu de repli.
      return { title: null, subtitle: null, action: null };
  }
}
