import { parseConversationNotice, type ConversationNotice } from '@meeshy/shared/utils/conversation-notice';
import { conversationPreviewString, formatMessageLifetime } from '@meeshy/shared/utils/conversation-preview-strings';
import { conversationTraceText, parseConversationTrace, type ConversationTraceMetadata } from '@meeshy/shared/utils/conversation-trace';
import { parseJoinNotice } from '@meeshy/shared/utils/join-notice';
import { arrivalsNoticeText, parseArrivalsNotice, type ArrivalsNoticeMetadata } from '@meeshy/shared/utils/arrivals-notice';
import { callActionNoticeText, parseCallActionNotice, type CallActionNoticeMetadata } from '@meeshy/shared/utils/call-action-notice';
import { captureNoticeText, parseCaptureNotice, type CaptureNoticeMetadata } from '@meeshy/shared/utils/capture-notice';
import { editedByThirdParty } from '@meeshy/shared/utils/message-edit-attribution';
import { quotableNoticeKind } from '@meeshy/shared/utils/quotable-notice';

import type { Message } from '@/lib/api/types';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { metadataOf } from './message-metadata';

/**
 * LES ÉTATS DE TÊTE D'UN MESSAGE — épinglé, transféré, système (#5936).
 *
 * Miroir de `BubbleContentBuilder.Kind` (dispatch système),
 * `ForwardBadgePolicy.swift` (attribution d'un transfert) et
 * `FocalRow.badgesSection` / `BubbleStandardLayout` (ordre : épinglé,
 * transféré, éphémère — « modifié » est une méta, pas un badge de tête, il
 * reste hors de cette loi). Loi PURE, consommée par les DEUX peaux
 * (`focal-row.tsx`, `bubble.tsx`) — un seul site, jamais deux.
 */

/**
 * Trois issues, jamais un `String?` — miroir `ForwardBadgePolicy.swift:18-25`
 * (« l'ancienne signature optionnelle laissait l'appelant confondre "pas de
 * groupe à nommer" et "interdit de nommer", et retomber sur le nom de la
 * PERSONNE »).
 */
export type ForwardAttribution =
  | { readonly kind: 'group'; readonly name: string }
  | { readonly kind: 'person'; readonly name: string }
  | { readonly kind: 'anonymous' };

export type MessageBadge =
  | { readonly kind: 'pinned' }
  | { readonly kind: 'forwarded'; readonly attribution: ForwardAttribution }
  /** `byModerator` (#11375) — la dernière modification est celle d'un modérateur de plateforme, à visage découvert. */
  | { readonly kind: 'edited'; readonly byModerator: boolean };

/**
 * Un message système, au sens `event-names.ts:109-116` : « il arrive sous
 * `message:new` comme tous les autres (`messageType: 'system'`) ». Un OU,
 * jamais l'un des deux seul — la notice de chiffrement (`conversation-
 * encryption.ts:252-259`) ne porte QUE `messageType:'system'`, sans
 * `messageSource` (qui reste `'user'` par défaut).
 *
 * Site UNIQUE — remplace les trois lectures locales de `messageSource ===
 * 'system'` (`river/geometry.ts`, `summary/assembly.ts`), qui manquaient la
 * notice de chiffrement.
 */
export function isSystemMessage(message: Pick<Message, 'messageType' | 'messageSource'>): boolean {
  return message.messageType === 'system' || message.messageSource === 'system';
}

/**
 * LA SURFACE DE GESTES DU MESSAGE (#17441) — appui long, menu et glissé. Une
 * prise de parole la prend ; une rangée système n'y entre que si elle est un
 * avis CITABLE (appel, arrivée, départ annoncé, `quotableNoticeKind`) : le
 * menu ne lui offre alors que « Répondre », la loi décidant du reste.
 */
export function takesMessageGestures(message: Pick<Message, 'messageType' | 'messageSource'> & Partial<Pick<Message, 'metadata'>>): boolean {
  return !isSystemMessage(message) || quotableNoticeKind(message) !== null;
}

/**
 * Ce qu'une rangée système RENDRAIT — sans dire COMMENT (chaque peau dessine
 * sa propre géographie, `SystemNotice`). `deleted`/`burned` restent au
 * domicile de `protectionOf` (D-23) : cette loi ne les redit pas.
 */
export type SystemRow =
  | { readonly kind: 'call'; readonly text: string; readonly callType: 'audio' | 'video' }
  | {
      readonly kind: 'join';
      readonly displayName: string;
      readonly handle: string | null;
      readonly isAnonymous: boolean;
      /** Le pseudo de l'arrivant (#16338) — la mention que « dis-lui salut » écrit. */
      readonly username?: string;
      /** Le membre qui l'a fait entrer (#7593) — absent quand il est venu de lui-même. */
      readonly addedBy?: string;
    }
  | { readonly kind: 'group'; readonly notice: ConversationNotice }
  /** Les arrivées REGROUPÉES de Meeshy Global (#7740) — une ligne par fenêtre de dix minutes. */
  | { readonly kind: 'arrivals'; readonly notice: ArrivalsNoticeMetadata }
  /** La capture d'un contenu qui disparaît (#9617) — l'heure d'ENVOI se dit dans le fuseau du lecteur. */
  | { readonly kind: 'capture'; readonly notice: CaptureNoticeMetadata }
  /** Ce qui s'est fait pendant un appel (#24124) — capture, enregistrement, partage d'écran. */
  | { readonly kind: 'callAction'; readonly notice: CallActionNoticeMetadata }
  /** Qui a épié, capturé ou enregistré la conversation (#26335) — une ligne par personne et par geste. */
  | { readonly kind: 'trace'; readonly notice: ConversationTraceMetadata }
  | { readonly kind: 'notice'; readonly text: string };

/**
 * `metadata.kind === 'call' | 'call-live'` (`call-summary.ts:46`) porte le
 * résumé d'appel ; l'avis d'arrivée est lu par `parseJoinNotice` (VALIDE,
 * jamais casté — `@meeshy/shared`) ; sinon un texte plat, ou rien
 * (`content` vide ET aucune métadonnée reconnue — iOS `EmptyView`,
 * `FocalSystemRows.swift:151`).
 */
export function systemRowOf(message: Pick<Message, 'messageType' | 'messageSource' | 'content' | 'metadata'>): SystemRow | null {
  if (!isSystemMessage(message)) return null;

  const metadata = metadataOf(message);
  const kind = metadata !== null ? metadata.kind : undefined;
  if (kind === 'call' || kind === 'call-live') {
    const callType = metadata?.callType === 'video' ? 'video' : 'audio';
    return { kind: 'call', text: message.content, callType };
  }

  const joinNotice = parseJoinNotice(metadata);
  if (joinNotice !== null) {
    /* `JoinNoticePresentation.init` (`BubbleSystemViews.swift:159-173`) : le
       nom DONNÉ au formulaire prime, le pseudo descend en handle — omis s'il
       répète le nom retenu. Celui d'un participant SANS COMPTE (`ano_…`) est
       un identifiant technique, jamais montré (#9710) : le masque dit déjà
       qui il est (#10101). Décidé par `isAnonymous`, pas par le
       préfixe — un compte peut s'appeler `ano_bob`. */
    const givenName = joinNotice.givenName !== undefined && joinNotice.givenName.trim() !== '' ? joinNotice.givenName : undefined;
    const primaryName = givenName ?? joinNotice.displayName;
    const username = joinNotice.username !== undefined && joinNotice.username.trim() !== '' ? joinNotice.username : undefined;
    const handle = !joinNotice.isAnonymous && username !== undefined && username !== primaryName ? `@${username}` : null;
    return {
      kind: 'join',
      displayName: primaryName,
      handle,
      isAnonymous: joinNotice.isAnonymous,
      ...(username === undefined || joinNotice.isAnonymous ? {} : { username }),
      ...(joinNotice.addedBy === undefined ? {} : { addedBy: joinNotice.addedBy.displayName }),
    };
  }

  /* LES AVIS DE VIE DU GROUPE (#7593, #7673) — le sens voyage dans
     `metadata`, jamais dans `content`, qui n'est qu'un repli FRANÇAIS. */
  const groupNotice = parseConversationNotice(metadata);
  if (groupNotice !== null) return { kind: 'group', notice: groupNotice };

  const arrivals = parseArrivalsNotice(metadata);
  if (arrivals !== null) return { kind: 'arrivals', notice: arrivals };

  /* Une métadonnée de capture illisible (issue qui contredit la nature, heure
     invalide) n'est pas un avis : elle retombe sur le repli de `content`. */
  const capture = parseCaptureNotice(metadata);
  if (capture !== null) return { kind: 'capture', notice: capture };

  const callAction = parseCallActionNotice(metadata);
  if (callAction !== null) return { kind: 'callAction', notice: callAction };

  const trace = parseConversationTrace(metadata);
  if (trace !== null) return { kind: 'trace', notice: trace };

  if (message.content !== '') return { kind: 'notice', text: message.content };
  return null;
}

/** Le TEXTE PLAT d'une rangée système — le seul texte qu'un lecteur d'écran
 * doit prononcer (`composeMessageLabel`) et le seul que `SystemNotice`
 * affiche pour `call`/`notice`. L'avis d'arrivée compose le sien
 * (`bubble.joinNotice.joined`, `BubbleSystemViews.swift:313-319`). */
export function systemRowText(row: SystemRow, language: string = currentInterfaceLanguage(), timeZone: string = readerTimeZone()): string {
  switch (row.kind) {
    case 'call':
    case 'notice':
      return row.text;
    case 'join':
      return row.addedBy === undefined
        ? conversationPreviewString(language, 'system.member.joined', { actor: row.displayName })
        : conversationPreviewString(language, 'system.member.added', { actor: row.addedBy, target: row.displayName });
    case 'group':
      return groupNoticeText(row.notice, language);
    case 'arrivals':
      return arrivalsNoticeText(row.notice, language);
    case 'capture':
      return captureNoticeText(row.notice, { language, timeZone });
    case 'callAction':
      return callActionNoticeText(row.notice, language);
    case 'trace':
      return conversationTraceText(row.notice, language);
  }
}

/**
 * LE NOM ACCESSIBLE d'une rangée système — son texte, et, pour l'avis
 * d'arrivée d'un invité, « sans compte » (#10101). À l'œil, le masque le dit
 * seul : la pastille qui le répétait à côté du nom a quitté la rangée. Le
 * lecteur d'écran, qui ne voit pas le masque, l'entend ici — le site UNIQUE
 * que `SystemNotice` et `composeMessageLabel` lisent tous deux.
 */
export function systemRowLabel(row: SystemRow, language: InterfaceLanguage = currentInterfaceLanguage()): string {
  const text = systemRowText(row, language);
  return row.kind === 'join' && row.isAnonymous ? `${text}, ${translate(language, 'message.join.noAccount')}` : text;
}

/** Le fuseau IANA de l'appareil du lecteur ; illisible ⇒ `captureNoticeText` retombe sur UTC. */
function readerTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

/**
 * LES MÊMES PHRASES QUE LA LISTE (#7673) — `conversationPreviewString`, le
 * catalogue du composeur partagé que la ligne de liste et le SDK iOS lisent
 * déjà, dans les sept langues. Aucune jumelle dans le catalogue d'interface.
 */
function groupNoticeText(notice: ConversationNotice, language: string): string {
  switch (notice.kind) {
    case 'member-removed':
      return conversationPreviewString(language, 'system.member.removed', {
        actor: notice.actor.displayName,
        target: notice.target.displayName,
      });
    case 'member-left':
      return conversationPreviewString(language, 'system.member.left', { actor: notice.actor.displayName });
    case 'conversation-renamed':
      return conversationPreviewString(language, 'system.conversation.renamed');
    case 'conversation-image':
      return conversationPreviewString(language, 'system.conversation.image');
    case 'message-lifetime':
      return notice.seconds === null
        ? conversationPreviewString(language, 'system.lifetime.off', { actor: notice.actor.displayName })
        : conversationPreviewString(language, 'system.lifetime.set', {
            actor: notice.actor.displayName,
            duration: formatMessageLifetime(language, notice.seconds),
          });
    case 'conversation-background':
      return conversationPreviewString(language, notice.change === 'reset' ? 'system.background.reset' : 'system.background.set', {
        actor: notice.actor.displayName,
      });
  }
}

/**
 * Liste BLANCHE, jamais noire (`ForwardBadgePolicy.swift:31-44`) : un type de
 * conversation neuf ou absent échoue FERMÉ — une règle de confidentialité ne
 * peut pas autoriser une divulgation qu'elle ne sait pas classer.
 */
const PUBLICLY_REACHABLE_TYPES: ReadonlySet<string> = new Set(['public', 'global', 'broadcast', 'channel', 'community']);

function trimmedName(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * `ForwardBadgePolicy.attribution(for:)` (`:55-65`) — `.person` reste
 * INATTEIGNABLE ici : `forwardedFrom.sender` n'est pas déclaré sur `Message`
 * de `@meeshy/shared` (§ 3.6 de la spécification #5936), donc un tête-à-tête
 * retombe sur `anonymous`, jamais un nom deviné. La branche `.person` existe
 * dans `forwardLabelOf` pour le jour où l'API la sert.
 *
 * `null` ⇒ ce message n'est pas un transfert (ni `forwardedFromId` ni
 * `forwardedFromConversationId`).
 */
export function forwardAttributionOf(
  message: Pick<Message, 'forwardedFromId' | 'forwardedFromConversationId' | 'forwardedFromConversation'>,
): ForwardAttribution | null {
  if (message.forwardedFromId === undefined && message.forwardedFromConversationId === undefined) return null;

  const conversation = message.forwardedFromConversation;
  const type = conversation?.type ?? null;
  if (type === null || !PUBLICLY_REACHABLE_TYPES.has(type)) return { kind: 'anonymous' };

  const name = trimmedName(conversation?.title ?? null) ?? trimmedName(conversation?.identifier ?? null);
  return name === null ? { kind: 'anonymous' } : { kind: 'group', name };
}

/**
 * `BubbleMetaBadges.swift:126-135` — LE LIBELLÉ VIENT DU CATALOGUE (#7337).
 *
 * Il était EN DUR, en français, sous un doc-comment qui invoquait D-13 à
 * CONTRESENS : « la prose du dépôt reste en français, D-13 ». D-13 dit
 * l'inverse (`apps/web/decisions.md`, § D-13) — la prose qui reste en
 * français, ce sont « commentaires, messages de gate, documents de décision,
 * messages de commit », et la phrase se termine par « — et les textes
 * affichés à l'utilisateur, QUI RELÈVENT DE L'INTERNATIONALISATION, pas du
 * nommage ». La décision EXCLUT ce cas ; le commentaire l'appelait à son
 * secours. Sans cette correction, la règle se re-justifiait toute seule au
 * lot suivant.
 *
 * Les trois valeurs sont celles du catalogue iOS — `bubble.meta.forwarded`,
 * `bubble.meta.forwarded.fromGroup`, `bubble.meta.forwarded.from`.
 */
export function forwardLabelOf(attribution: ForwardAttribution, language: InterfaceLanguage): string {
  switch (attribution.kind) {
    case 'group':
      return translate(language, 'message.forwarded.fromGroup', { name: attribution.name });
    case 'person':
      return translate(language, 'message.forwarded.fromPerson', { name: attribution.name });
    case 'anonymous':
      return translate(language, 'message.forwarded');
  }
}

type BadgeFields = Pick<
  Message,
  'pinnedAt' | 'forwardedFromId' | 'forwardedFromConversationId' | 'forwardedFromConversation' | 'expiresAt' | 'isEdited' | 'editedById'
>;

/**
 * `badgesSection` (`FocalRow.swift:376-407`) : épinglé, puis transféré, puis
 * éphémère — DANS CET ORDRE. « modifié » ferme la liste : ce n'est pas un
 * badge de tête côté iOS (il vit dans la colonne méta / inline dans la
 * bulle), mais cette loi PURE le porte en dernier pour qu'un seul site
 * décide de l'ordre complet d'un message — chaque peau choisit ensuite où
 * elle rend chaque élément.
 */
export function badgesOf(message: BadgeFields): readonly MessageBadge[] {
  const badges: MessageBadge[] = [];

  if (message.pinnedAt !== undefined) badges.push({ kind: 'pinned' });

  const attribution = forwardAttributionOf(message);
  if (attribution !== null) badges.push({ kind: 'forwarded', attribution });

  if (message.isEdited) badges.push({ kind: 'edited', byModerator: editedByThirdParty(message) });

  return badges;
}

/**
 * L'ÉPHÉMÈRE A QUITTÉ CETTE LOI (#7454) — et l'absence mérite d'être écrite,
 * puisque #5936 l'y avait délibérément mis pour que l'ORDRE complet d'un
 * message se décide à un seul site.
 *
 * La raison est que `expiresAt` ne DIT PLUS si un message décompte : pour un
 * éphémère, `message:new` ne le porte pas du tout (contrat #7451, point 4), et
 * l'échéance qui vaut est celle que compose `resolveEphemeralDeadline`
 * (`lib/view/ephemeral-reception.ts`) depuis la RÉCEPTION locale. Garder ici
 * une seconde lecture de `expiresAt` aurait fait exactement la jumelle
 * divergente que le doc-comment d'origine voulait empêcher — un badge monté
 * sur une condition, un décompte calculé sur une autre.
 *
 * Ce que cette loi ordonne reste vrai : le chrome de protection
 * (`protection-chrome.tsx`) se peint entre les badges de tête et le corps,
 * là où `ephemeral` se rangeait.
 *
 * `badgesOf` a perdu son paramètre `now` du même mouvement : l'éphémère était
 * la seule entrée qui lisait une horloge. Le garder aurait été un paramètre
 * mort, que `noUnusedParameters` refuse — et une invitation à recomposer ici
 * une décision temporelle qui n'y vit plus.
 */

/**
 * « MODIFIÉ » EST-IL DANS LA SORTIE DE LA LOI ? (revue #5936, défaut majeur
 * 1) — les deux peaux monta(i)ent `EditedMark` en relisant `message.isEdited`
 * en direct, ce qui rendait l'entrée `edited` de `badgesOf` orpheline :
 * aucun pixel ne dépendait plus de ce qu'elle calcule. Site UNIQUE désormais.
 */
export function editedOf(badges: readonly MessageBadge[]): boolean {
  return badges.some((badge) => badge.kind === 'edited');
}

/** « MODIFIÉ PAR UN MODÉRATEUR » (#11375) — même site unique, lu par les deux peaux. */
export function editedByModeratorOf(badges: readonly MessageBadge[]): boolean {
  return badges.some((badge) => badge.kind === 'edited' && badge.byModerator);
}
