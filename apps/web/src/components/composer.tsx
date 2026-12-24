import { Suspense, lazy, memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { VOICE_RECORDING_MAX_MS } from '@meeshy/shared/types/capture-limits';
import type { ParticipantPermissions } from '@meeshy/shared/types/participant';

import { ComposerLanguagePill } from './composer-language-pill';
import { ComposerLine, type ComposerLineRight } from './composer-line';
import { ComposerWandButton } from './composer-wand-button';
import { useComposerFold, useReportComposerPending } from './thread-composer-fold';
import { ComposerContentCard } from './composer-content-card';
import { ComposerBand } from './composer-band';
import { ComposerReplyBand } from './composer-reply-band';
import { confirmSendGesture } from './composer-send-rebound';
import { MentionFieldPanel } from './mention-suggestions';
import { ComposerEmojiSheet, ComposerStickerSheet } from './composer-sheets-lazy';
import type { ComposerNotice } from './composer-tray';
import {
  acceptPendingFiles,
  addPendingAttachment,
  mayAttach,
  pendingAttachmentOf,
  removePendingAttachment,
  replacePendingAttachment,
  type PendingAttachment,
  type PendingProvenance,
} from '@/lib/send/attachments';
import { releasePreviewUrl } from '@/lib/send/attachment-preview-url';
import { guestKindsAllowMime, type GuestAttachments } from '@/lib/send/guest-attachment-policy';
import { textOriginAfterEdit, type TextOrigin } from '@/lib/send/paste-route';
import {
  contactCardFile,
  contactFromVCardFile,
  contactSourceOf,
  defaultContactHost,
  pickContact,
} from '@/lib/send/contact-card';
import type { ParsedVCard } from '@meeshy/shared/types/contact-card';
import { characterCounterOf, isProtectedComposition, type ComposeProtection } from '@/lib/send/compose-protection';
import { composeWordCount } from '@/lib/send/compose-language';
import { lineAboveAddRoom, lineCharacterCount, linePlacement, nextLineStage, offersSticker, pendingDot, sendVisible, type LineStage } from '@/lib/send/composer-one-line';
import { composerAtRest } from '@/lib/send/composer-rest';
import { useElementSize } from '@/lib/view/use-element-size';
import { sendsWhileRecording } from '@/lib/send/composer-voice-band';
import type { ComposerDraft } from '@/lib/send/draft-store';
import type { ComposerRefill } from '@/lib/send/composer-refill';
import type { ComposerVoicemail } from '@/lib/send/use-composer-access';
import type { StickyProtection } from '@/lib/send/protection-preference';
import { NO_IMPOSED_PROTECTION } from '@/lib/send/reply-contagion';
import type { ImposedReplyProtection } from '@meeshy/shared/utils/reply-protection-contagion';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import type { ComposerDraftReport } from '@/lib/view/use-draft';
import { useDraftPieces, type DraftPiecesPort } from '@/lib/view/use-draft-pieces';
import { useHeldSend, type BeforeSend } from '@/lib/view/use-held-send';
import type { ReplyToPreview } from '@/lib/view/use-reply-preview';
import { useComposerInserts } from '@/lib/view/composer-insert';
import { useComposeLanguage } from '@/lib/view/use-compose-language';
import { useComposerProtection } from '@/lib/view/use-composer-protection';
import { useComposerScalePreview } from '@/lib/view/use-composer-scale-preview';
import { useComposerWand } from '@/lib/view/use-composer-wand';
import { useComposerBand } from '@/lib/view/use-composer-band';
import { useReduceSwipe } from '@/lib/view/reduce-swipe';
import { primaryPointerIsCoarse, useVirtualKeyboard } from '@/lib/view/use-virtual-keyboard';
import { useComposerVoice } from '@/lib/view/use-composer-voice';
import { browserIdle } from '@/lib/view/screen-preload';
import type { SharedPlace } from '@/lib/send/shared-place';
import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import { locationSupported, useLocationRequest } from '@/lib/view/use-location-request';
import { recordingSupported, useRecorder } from '@/lib/view/use-recorder';
import { appSettingsOpener } from '@/lib/view/settings-recovery';
import { toggleEmphasis } from '@meeshy/shared/utils/text-format';
import type { EmphasisStyle } from '@meeshy/shared/utils/text-segments';
import { ComposerFormatBar, emphasisShortcutOf } from './composer-format-bar';
import { useMentionField } from '@/lib/view/use-mention-field';
import { enterKeyIntent } from '@/lib/view/ime-enter';
import { useWindowFileDrop } from '@/lib/view/use-window-file-drop';
import { ComposerDropVeil } from './composer-drop-veil';
import { handleComposerPaste } from './composer-paste';
import { usePollComposer } from './composer-poll';
import { registerBuiltStickerSender } from '@/lib/stickers/sticker-build-request';

/**
 * LA FEUILLE DE LANGUE, CHARGÉE À LA DEMANDE (#5828) — même discipline que
 * `ComposerTray` ci-dessous : elle ne pèse sur le chunk du fil que si un
 * lecteur touche la pastille.
 */
const LanguageSheet = lazy(() => import('./language-sheet').then((m) => ({ default: m.LanguageSheet })));

/**
 * LE COMPOSEUR.
 *
 * LA BARRE TIENT SUR UNE LIGNE (#24424, planche `docs/product/barre-de-saisie-une-ligne/README.md`) :
 *
 * 1. `(+)` puis le champ, qui porte micro, baguette, @ et photo — aucune
 *    rangée d'outils au-dessus. Le texte qui s'allonge libère le champ par
 *    paliers (`composer-one-line.ts`) ; `composer-line.tsx` RENDS la ligne.
 * 2. Le bouton de droite est ENVOYER quand il y a quelque chose à envoyer et
 *    que la touche Retour du clavier logiciel ne le fait pas déjà, sinon le
 *    sticker sur un texte long, sinon rien — jamais un bouton grisé.
 * 3. Le fond du composeur est TRANSPARENT (aucun materiau, decision #3920) :
 *    ce sont les bandeaux et le champ qui portent leur propre fond.
 *
 * #5668 — LES PIÈCES JOINTES, LE VOCAL ET LE TIROIR. Le panneau
 * (Photos/Fichier/Vocal), la bande d'aperçu, la barre d'enregistrement et la
 * bande de refus micro vivent dans `./composer-tray` — CHARGÉ À LA DEMANDE
 * (`lazy()`), jamais dans le chunk du fil (§ 7 de la spécification #5668).
 * Ce fichier possède l'ÉTAT (`pending`, `panelOpen`, `useRecorder()`) ;
 * `ComposerTray` ne fait que le RENDRE.
 */

const ComposerTray = lazy(() => import('./composer-tray'));
/** Le menu de la baguette (#24424, § E) et les icônes de ses effets : chargé à la demande, préchargé au repos. */
const loadWandMenu = () => import('./composer-wand-menu');
const ComposerWandMenu = lazy(() => loadWandMenu().then((m) => ({ default: m.ComposerWandMenu })));
/** La rangée d'emojis ne paraît qu'à la demande (sticker de droite) : chargée à la demande, préchargée au repos. */
const loadEmojiRail = () => import('./composer-emoji-rail');
const ComposerEmojiRail = lazy(() => loadEmojiRail().then((m) => ({ default: m.ComposerEmojiRail })));
/** La caméra de la barre (#9123) — le studio viseur armé, chargé à la demande. */
const ComposerCapture = lazy(() => import('./composer-retouch').then((m) => ({ default: m.ComposerCapture })));

/** IDENTITÉ STABLE pour l'appelant qui omet `preferred` (les témoins, surtout)
 * — un `[]` littéral en valeur par défaut serait reconstruit à CHAQUE rendu
 * et invaliderait le `useMemo` de `useComposeLanguage` en boucle (CLAUDE.md §
 * Prisme, cycle 123 : « son IDENTITÉ change à chaque rendu chez tout hôte qui
 * le construit en ligne »). */
const NO_PREFERRED_LANGUAGES: readonly string[] = [];

type DraftNow = {
  readonly text: string;
  readonly pending: readonly PendingAttachment[];
  readonly place: SharedPlace | null;
};
const EMPTY_DRAFT: DraftNow = { text: '', pending: [], place: null };

/**
 * `memo` (revue-correction #6175, défaut majeur 3) — `thread.tsx` re-rend à
 * CHAQUE image de défilement d'une liste virtualisée (son propre
 * doc-comment le dit) ; sans `memo`, `Composer` — la partie la plus dense de
 * l'arbre du composeur, rangée haute comprise — repassait par un rendu
 * complet à chaque frame de scroll, alors qu'AUCUNE de ses props n'avait
 * changé. Effectif seulement parce que `thread.tsx` stabilise désormais
 * `onSend`/`onCancelReply` (`useCallback`) et `replyTo` (`useMemo`) : un
 * `memo` posé sur des props reconstruites en ligne ne sert à rien — c'est le
 * motif que les 40+ écrans à venir copieront, il doit être juste ICI.
 */
export const Composer = memo(function Composer({
  preferred = NO_PREFERRED_LANGUAGES,
  onSend,
  onTextChange,
  replyTo,
  onCancelReply,
  imposedProtection = NO_IMPOSED_PROTECTION,
  rights,
  draft,
  stickyProtection,
  onDraftChange,
  maxLength,
  scope,
  guestAttachments,
  refill,
  voicemail,
  draftPieces,
  beforeSend,
}: {
  /** LE PRISME DU LECTEUR (#5828) — repli de la langue d'écriture quand
   * aucune détection ne tranche : `useComposeLanguage` lit `preferred[0]`,
   * jamais `preferred` en bloc. Un tableau MÉMOÏSÉ côté hôte
   * (`useReaderLanguages`, `thread.tsx`), jamais reconstruit en ligne
   * (CLAUDE.md § Prisme, cycle 123). */
  preferred?: readonly string[];
  onSend: (payload: {
    text: string;
    attachments: readonly PendingAttachment[];
    language: string;
    /** LA PROTECTION CHOISIE (#6175) — éphémère / flou / effets décoratifs,
     * composée par la rangée haute. `{}` quand rien n'est armé. */
    protection: ComposeProtection;
    /** LE LIEU PARTAGÉ (#7280) — ce que la tuile « Position » a obtenu du
     * navigateur, `null` quand aucun n'est attaché. Il part dans un champ
     * `location` DÉDIÉ du corps (`perform-send.ts § bodyOf`), jamais fusionné
     * dans un `metadata` brut. */
    place: SharedPlace | null;
    /** LE STICKER DE LA BIBLIOTHÈQUE (#7938) — posé par le panneau
     * « Stickers » seul ; son image part en pièce jointe. */
    sticker?: MessageSticker | null;
    origin?: TextOrigin;
  }) => void;
  /**
   * LA SORTIE DE FRAPPE (#5793) — appelée à CHAQUE changement du champ
   * (texte courant, ou `''` juste après un envoi) : `thread.tsx` la branche
   * sur `useTypingEmitter`, qui décide seul du débounce et du keepalive
   * (`typing:start`/`stop`, miroir `ConversationSocketHandler.swift:284-292`).
   * Ce composant n'a AUCUNE règle de frappe — il se contente de RAPPORTER
   * le texte, motif `onSend` : la RÈGLE vit chez l'appelant.
   */
  onTextChange?: (text: string) => void;
  /**
   * LA CITATION PRÉ-ADRESSÉE — `language` est la LANGUE DANS LAQUELLE
   * `excerpt` EST SERVI (`served().language`, jamais la langue d'origine du
   * message). Sans elle, un extrait résolu par le Prisme se prononcerait avec
   * la voix du DOCUMENT : le défaut du cycle 122 du `CLAUDE.md` — un résolveur
   * qui élit le bon texte n'a corrigé personne tant que ce qu'il élit n'est
   * pas ANNONCÉ à qui l'affiche. `bubble.tsx:180` et `focal-row.tsx:263`
   * posent déjà `lang={rendered.language}` pour la même raison.
   */
  replyTo?: ReplyToPreview;
  onCancelReply?: () => void;
  /** CE QUE LE MESSAGE CITÉ IMPOSE À LA RÉPONSE (#8557) — `imposedReplyProtection`
   * de `@meeshy/shared`, calculé par l'hôte (`useThreadCompose`). Il RECOUVRE
   * l'état des bascules sans jamais l'écrire : retirer la citation rend l'état
   * d'avant, et la préférence collante (#8306) ne le voit pas. */
  imposedProtection?: ImposedReplyProtection;
  /** #5668 — les droits d'envoi du LECTEUR (`Participant.permissions`) : une
   * tuile du tiroir ne se rend que si son geste a un effet (loi 4). Absent ⇒
   * tout est autorisé (aucun participant chargé encore). */
  rights?: ParticipantPermissions;
  /** L'INVITÉ D'UN LIEN RESTREINT PAR FAMILLE (#10003) — ses familles (World
   * Wide : `.txt` et audio) décident seules de ce que le composeur offre et
   * accepte ; `guestAttachmentKindsFor` (`lib/send/guest-attachment-policy.ts`)
   * les lit sur la session. Absent ⇒ les droits de `rights`, comme avant. */
  guestAttachments?: GuestAttachments;
  /** Le brouillon d'un envoi qui n'est pas parti (#20075, #20197) — texte, pièces, lieu —, repris une fois, avant ce qu'on a tapé depuis. */
  refill?: ComposerRefill;
  voicemail?: ComposerVoicemail;
  /** Les pièces du brouillon (#24425) : reprises au montage, rangées à chaque sélection. Absent ⇒ rien de durable. */
  draftPieces?: DraftPiecesPort | undefined;
  /** Ce qui doit se régler avant un envoi (#16352) : le composeur garde tout tant que la question est ouverte. */
  beforeSend?: BeforeSend | undefined;
  /**
   * LA GRAINE DU BROUILLON RESTAURÉ (#6175) — lue UNE fois au montage
   * (`useState` paresseux ci-dessous), jamais relue après : c'est l'hôte
   * (`thread.tsx`, `useComposerDraft`) qui possède la persistance, ce
   * composant ne fait que SEMER son état local avec cette valeur, exactement
   * comme `usePersistedReadingMode` sème `stickyMode`. `null`/`undefined` ⇒
   * aucun brouillon.
   */
  draft?: ComposerDraft | null;
  /**
   * LES PROTECTIONS ARMÉES DE LA CONVERSATION (#8306) — lues UNE fois au
   * montage, comme `draft` ; elles priment sur celles du brouillon. L'hôte
   * les réécrit depuis `onDraftChange` (`useComposerDraft`), ce composant
   * ne fait que semer son état.
   */
  stickyProtection?: StickyProtection | null;
  /** Appelée à CHAQUE changement (texte, langue, protection) — la politique
   * de débounce vit chez l'hôte (`useComposerDraft`), jamais ici. */
  onDraftChange?: (report: ComposerDraftReport) => void;
  /** Absent en conversation standard (§1.2 point 2, #6175) — aucun appelant
   * ne le fournit cette itération, faute de source honnête de la limite
   * serveur (issue gateway compagnon). Le compteur ne se rend QUE si fourni.
   * Le collage (#9037) suit la MÊME limite : ce `maxLength` s'il est fourni,
   * sinon `MAX_MESSAGE_LENGTH` partagé (2000, `lib/send/paste-route.ts`). */
  maxLength?: number;
  /** Le lecteur et la conversation (`wandRecentsScopeOf`) : les dernières combinaisons de la baguette y sont gardées (#24424, § E4). */
  scope?: string;
}) {
  const [text, setText] = useState(() => draft?.text ?? '');
  const [focused, setFocused] = useState(false);
  /** Les portes que la hauteur du champ laisse tenir au-dessus de (+), au focus (`lineAboveAddRoom`). */
  const [aboveAddRoom, setAboveAddRoom] = useState(0);
  const [pending, setPending] = useState<readonly PendingAttachment[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  /** LA DERNIÈRE CAUSE DE REFUS D'UN FICHIER (droit, taille, nombre) —
   * `null` quand il n'y en a pas. Le refus du MICRO, lui, vit dans l'état du
   * hook : les deux se rendent au MÊME endroit (`ComposerNotice`). */
  const [fileRefusal, setFileRefusal] = useState<string | null>(null);
  const recorder = useRecorder({
    limit: { maxMs: VOICE_RECORDING_MAX_MS, onReached: (attachment) => setPending((prev) => addPendingAttachment(prev, attachment)) },
  });
  /** LA POSITION (#7280) — le hook possède l'état de la DEMANDE (refus,
   * recherche, panne) ET le lieu obtenu, exactement comme `useRecorder`
   * possède l'état du micro et le vocal qu'il rend. */
  const locator = useLocationRequest();
  const [emojiSheetOpen, setEmojiSheetOpen] = useState(false);
  const [stickerSheetOpen, setStickerSheetOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const library = useRef<HTMLInputElement>(null);
  /* LE SONDAGE (#12639) — tuile et feuille servies par `composer-poll.tsx`, jamais sans un fil qui l'admet. */
  const poll = usePollComposer({ onOpen: () => setPanelOpen(false) });
  const [capturing, setCapturing] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  /** LA MENTION (#7826, #7846) — le mécanisme PARTAGÉ par tous les champs
   * qui mentionnent (`use-mention-field.ts`) : curseur, clavier de la liste,
   * insertion. Sans `source`, il lit celle que le fil ouvert publie. */
  const writeText = (next: string) => {
    setText(next);
    onTextChange?.(next);
    compose.setText(next);
  };
  const mention = useMentionField({ text, fieldRef: field, onText: writeText });
  /* « DIS-LUI SALUT » (#16338) — les mentions d'un avis d'arrivée s'écrivent ici, à la suite du texte. */
  useComposerInserts({ text, fieldRef: field, onText: writeText });
  /* LA SÉLECTION (#7849) — non vide, elle fait paraître la barre de format. */
  const [hasSelection, setHasSelection] = useState(false);
  const syncSelection = (el: HTMLTextAreaElement) => setHasSelection(el.selectionEnd > el.selectionStart);
  /* `selectionchange` sur le DOCUMENT : c'est le seul signal que Preact
     (production) et React (témoins) reçoivent tous deux quand on sélectionne
     au doigt ou à la souris — `onSelect` n'y est pas le même événement. */
  useEffect(() => {
    const onSelectionChange = () => {
      const el = field.current;
      if (el !== null && document.activeElement === el) syncSelection(el);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, []);
  /* UN LIEU SEUL SUFFIT À ENVOYER — comme une pièce jointe seule. Sans lui
     dans cette somme, partager sa position aurait demandé d'écrire un mot,
     et le bouton d'envoi serait resté invisible sur un composeur qui porte
     pourtant quelque chose (loi 4, vue depuis l'autre bout). */
  const sendTarget = text.trim().length > 0 || pending.length > 0 || locator.place !== null;
  const hasReply = replyTo !== undefined;
  const isRecording = recorder.state.status === 'recording';

  /**
   * LA LANGUE D'ÉCRITURE (#5828) — décide ce qui PART, jamais le rang 1 du
   * Prisme du LECTEUR. `compose.language` est LA valeur envoyée ; la pastille
   * n'affiche jamais autre chose (loi 4 : elle ne ment pas).
   *
   * `initialLanguage: draft?.language` (#6175) — le brouillon restauré pose
   * la langue COURANTE au montage, jamais ÉPINGLÉE : une détection franche
   * la déplace encore (§ T7 de la spécification).
   */
  const compose = useComposeLanguage({ preferred, ...(draft?.language === undefined ? {} : { initialLanguage: draft.language }) });
  const [languageSheetOpen, setLanguageSheetOpen] = useState(false);
  const languagePillRef = useRef<HTMLButtonElement>(null);

  /** La langue d'INTERFACE, lue UNE fois par rendu — les libellés de ce composant la partagent tous. */
  const uiLanguage = currentInterfaceLanguage();

  /* LA PROTECTION (#6175, #8306, #8557) — semée par la préférence de la conversation puis le brouillon, recouverte par
     ce que la citation impose ; la baguette (#24424, § E) la règle. Flou et vue unique restent exclusifs (#7667). */
  const shield = useComposerProtection({ stickyProtection, draft, imposed: imposedProtection, language: uiLanguage });
  const { protection, effective } = shield;
  useDraftPieces({ port: draftPieces, pending, setPending, protection: effective, onNotKept: () => setFileRefusal(translate(uiLanguage, 'composer.draftPieces.notKept')) });
  const wand = useComposerWand({ protection: shield, scope });
  /* La bande n'a qu'un occupant, et un menu ouvert depuis le champ garde la ligne au focus (#24424, #24546). */
  const band = useComposerBand({ wand, panelOpen, setPanelOpen, recording: isRecording, field, root: rootRef });
  const wandMenuId = useId();
  useEffect(
    () =>
      browserIdle(() => {
        void loadWandMenu();
        void loadEmojiRail();
      }),
    [],
  );

  /**
   * LE RAPPORT DE BROUILLON (#6175) — à CHAQUE changement de texte, de
   * langue ou de protection, l'hôte est informé ; LUI seul décide QUAND
   * l'écriture atteint le magasin (`useComposerDraft`, fin de mot / 400 ms /
   * vidage immédiat). `replyToId` n'est PAS reporté par ce composant — il
   * n'a que la citation PRÉ-ADRESSÉE (`replyTo.author`/`excerpt`), jamais
   * l'identifiant ; c'est `thread.tsx`, qui possède `replyTarget`, qui le
   * composera dans une itération à venir (§1.2 point 6).
   */
  useEffect(() => {
    if (refill === undefined) return;
    refill.consume();
    const next = refill.text === '' || text === '' ? refill.text + text : `${refill.text}\n${text}`;
    setText(next);
    compose.setText(next);
    if (refill.attachments.length > 0) setPending((current) => [...refill.attachments, ...current]);
    if (refill.place !== null && locator.place === null) locator.restore(refill.place);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- repris UNE fois par texte rendu, jamais à la frappe.
  }, [refill]);

  useEffect(() => {
    onDraftChange?.({ text, language: compose.language, protection });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `onDraftChange` est fourni par l'hôte, pas une dépendance de CE rapport (motif `onTextChange`/`onSend` du fichier).
  }, [text, compose.language, protection]);

  /**
   * LOI 4 SUR LE MICRO DE LA RANGÉE (revue-correction #5668) — il n'était
   * gardé par RIEN, alors que la tuile « Vocal » du tiroir l'était déjà :
   * un participant ANONYME, dont les droits par défaut posent
   * `canSendAudios: false` (`@meeshy/shared/types/participant.ts § DEFAULT_ANONYMOUS_PERMISSIONS`),
   * voyait donc une porte que la passerelle allait refuser en 403
   * (`MessagingService.ts:284-298`) — après avoir téléversé l'audio. Et sans
   * `MediaRecorder`/`getUserMedia` (contexte non sécurisé, navigateur
   * ancien), la porte ne mène nulle part : la spécification #5668 § 0 dit
   * « le micro n'est PAS rendu ». Les deux gardes sont la MÊME question.
   */
  const mayAttachHere = (mimeType: string): boolean =>
    guestAttachments === undefined ? mayAttach(rights, mimeType) : guestKindsAllowMime(guestAttachments.kinds, mimeType);
  const canRecord = recordingSupported() && mayAttachHere('audio/*');
  useEffect(() => {
    if (voicemail === undefined) return;
    voicemail.consume();
    if (canRecord) recorder.start({ voicemailCallId: voicemail.callId });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une demande de messagerie se prend UNE fois.
  }, [voicemail]);
  /* LA MÊME QUESTION POSÉE À LA POSITION — un navigateur sans
     `navigator.geolocation` (contexte non sécurisé, moteur ancien) n'a
     AUCUNE porte à montrer. Le panneau, lui, existe toujours : la tuile
     « Emoji » n'a besoin d'aucun droit ni d'aucun moteur. */
  const canLocate = locationSupported();

  /* CE QUE LA POSITION A REFUSÉ, DIT À LA MÊME PLACE QUE LE RESTE (#7280) —
     un second bandeau propre à la position se serait empilé sur celui du
     micro ; `ComposerNotice` est l'emplacement UNIQUE, et il porte déjà le
     couple « cause + moyen de rejouer ». `unsupported` n'offre PAS de
     « Réessayer » : un navigateur sans géolocalisation ne l'acquiert pas
     entre deux taps, et promettre un rejeu impossible est la forme que
     `NoticeBanner` interdit explicitement (loi 4). `locating` n'a pas de
     sortie non plus — elle DIT l'attente, et elle se résout seule. */
  /* UN REFUS DÉFINITIF MÈNE AUX RÉGLAGES DE L'APP (#8882) — dans la coque
     Android, la permission refusée deux fois ne se redemande plus. */
  const openAppSettings = appSettingsOpener();
  const refusalExit = (retry: () => void): Pick<ComposerNotice, 'onRetry' | 'retryLabel'> =>
    openAppSettings === null ? { onRetry: retry } : { onRetry: openAppSettings, retryLabel: translate(uiLanguage, 'composer.openSettings') };
  const locationNotice: ComposerNotice | null =
    locator.state.status === 'locating'
      ? { message: translate(uiLanguage, 'composer.location.locating'), onDismiss: locator.dismiss }
      : locator.state.status === 'denied'
        ? { message: translate(uiLanguage, 'composer.location.denied'), ...refusalExit(locator.request), onDismiss: locator.dismiss }
        : locator.state.status === 'failed'
          ? { message: translate(uiLanguage, 'composer.location.failed'), onRetry: locator.request, onDismiss: locator.dismiss }
          : locator.state.status === 'unsupported'
            ? { message: translate(uiLanguage, 'composer.location.unavailable'), onDismiss: locator.dismiss }
            : null;

  const notice: ComposerNotice | null =
    locationNotice ??
    (fileRefusal !== null
      ? { message: fileRefusal, onDismiss: () => setFileRefusal(null) }
      : recorder.state.status === 'refused'
        ? {
            /* « dans les réglages », sans dire LESQUELS (revue-correction,
               mesuré sur la coque Android : la permission y est celle de
               l'APPLICATION, pas du navigateur — la copie « réglages du
               navigateur » envoyait le lecteur au mauvais endroit sur deux
               des trois plateformes). */
            message: translate(uiLanguage, 'composer.mic.refused'),
            ...refusalExit(() => recorder.start()),
            onDismiss: recorder.reset,
          }
        : recorder.state.status === 'unsupported'
          ? { message: translate(uiLanguage, 'composer.mic.unavailable'), onDismiss: recorder.reset }
          : null);

  const showAbove = pending.length > 0 || notice !== null || locator.place !== null;

  /**
   * « RÉPONDRE » MET LE CURSEUR DANS LE CHAMP (revue #5814, défaut majeur
   * 8 ; l'action s'appelait `compose` jusqu'à #7555) —
   * `useMessageMenu.onMenuAction('reply')` pose `focusTakenRef.current
   * = true` sur la PROMESSE que quelqu'un prend le focus ; mesuré,
   * `document.activeElement` valait BODY après ce geste, contrairement à
   * iOS (`ConversationView+LongPressMenu.swift`,
   * `restoreStateAfterLongPressIfNeeded`). La citation est ARMÉE (`replyTo`
   * devient défini) exactement quand ce geste a eu lieu : c'est donc la
   * TRANSITION indéfini → défini qui focalise, jamais chaque rendu où
   * `replyTo` reste défini (l'objet est reconstruit à chaque rendu de
   * l'hôte, `thread.tsx` — une dépendance sur SA RÉFÉRENCE volerait le
   * focus en boucle).
   */
  useEffect(() => {
    if (hasReply) field.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- volontairement la TRANSITION, pas l'identité de `replyTo` (voir le doc-comment).
  }, [hasReply]);

  /**
   * LE BROUILLON À L'INSTANT DU GESTE (#7985) — le dédoublonnage par CONTENU
   * est retiré (`perform-send.ts`) : deux emojis identiques tapés en série
   * sont deux messages. Ce qui protège le DOUBLE CLIC sur « Envoyer » est
   * donc le brouillon VIDÉ au moment même de l'envoi : l'état React ne l'est
   * qu'au rendu suivant, et un second clic servi avant lui relirait le texte
   * déjà parti. Ce registre est vidé SYNCHRONIQUEMENT par `resetAfterSend`,
   * et ressemé à chaque rendu depuis l'état.
   */
  const draftNow = useRef<DraftNow>(EMPTY_DRAFT);
  draftNow.current = { text, pending, place: locator.place };
  const textOrigin = useRef<TextOrigin | undefined>(draft?.text ? undefined : 'typed');
  textOrigin.current = textOriginAfterEdit(textOrigin.current, text);

  /**
   * L'EMPLACEMENT D'ENVOI N'ANIME QUE SES BASCULES (#7985) — le bouton
   * d'envoi qui arrive, les emojis qui reviennent après un envoi ; jamais le
   * premier rendu, qui montre simplement ce qui est là. Le registre passe à
   * vrai après le premier montage : lu au rendu d'une bascule, il pose la
   * classe sur l'élément qui NAÎT, dont l'animation joue une fois.
   */
  const slotSettled = useRef(false);
  useEffect(() => {
    slotSettled.current = true;
  }, []);

  const resetAfterSend = (opts?: { readonly keepFocus: boolean }) => {
    draftNow.current = EMPTY_DRAFT;
    setText('');
    onTextChange?.('');
    compose.setText(''); // Le vidage réinitialise la détection (miroir `TextAnalyzer` texte vidé).
    setPending([]);
    setPanelOpen(false);
    setAboveAddRoom(0);
    if (field.current) {
      field.current.style.height = 'auto';
      /* LE CHAMP GARDE LE FOCUS APRÈS UN ENVOI — S'IL L'AVAIT (#5813, #5668) : le clavier ne se referme pas sous le
         doigt ; un vocal ou une photo envoyés sans avoir touché le champ ne l'ouvrent pas. iOS ne pose jamais
         `isTyping = true` à l'envoi (`ConversationView.swift:314`). `keepFocus` est capturé par `send()`. */
      if (opts?.keepFocus) field.current.focus();
    }
    // LES PROTECTIONS RESTENT ARMÉES (#8306) ; les effets DÉCORATIFS décrivent CE message et repartent à zéro.
    wand.close();
    shield.resetAfterSend();
    /* LE LIEU NE SURVIT PAS AU MESSAGE QUI VIENT DE PARTIR (#7280) — même
       règle que la protection, et pour la même raison : il DÉCRIT ce
       message-là. Le garder attacherait la position d'il y a dix minutes au
       message suivant, sans que rien ne le dise. */
    locator.clear();
  };

  const send = (value: string, attachments: readonly PendingAttachment[] = draftNow.current.pending, textScaleStep = 0, settled = false) => {
    const own = value.trim();
    const { place } = draftNow.current;
    if (!own && attachments.length === 0 && place === null) return;
    if (!settled && held(attachments, textScaleStep)) return;
    const keepFocus = document.activeElement === field.current;
    // LA VALEUR AFFICHÉE EST CELLE QUI PART (#5828, Q2) — capturée AVANT
    // `resetAfterSend`, qui vide le texte et donc changerait ce que
    // `compose.language` rendrait si on le relisait après.
    const language = compose.language;
    const origin = textOrigin.current;
    /* LE PALIER DE TAILLE (#23153) décrit CE message : il part seul s'il le faut, et ne survit pas à l'envoi. */
    const protection = textScaleStep === 0 ? effective : { ...effective, textScaleStep };
    onSend({ text: own, attachments, language, protection, place, ...(origin === undefined ? {} : { origin }) });
    scale.preview(0);
    wand.recordSent();
    compose.noteSent(); // Le choix cesse d'être ÉPINGLÉ, mais reste COLLANT (Q3).
    resetAfterSend({ keepFocus });
  };

  const sendLatest = useRef(send);
  sendLatest.current = send;
  /* CE QUI PRÉCÈDE L'ENVOI (#16352) se règle sur un plateau intact : le vocal tenu y monte, donc entre au brouillon. */
  const held = useHeldSend({
    before: beforeSend,
    binding: draftPieces?.binding,
    kept: draftPieces !== undefined && !isProtectedComposition(effective),
    pending: () => draftNow.current.pending,
    hold: (attachments) => {
      draftNow.current = { ...draftNow.current, pending: attachments };
      setPending(() => attachments);
    },
    release: (textScaleStep) => sendLatest.current(draftNow.current.text, draftNow.current.pending, textScaleStep, true),
  });
  const voiceComing = recorder.state.status === 'requesting' || isRecording || pending.some(({ file }) => file.type.startsWith('audio/'));
  useEffect(() => {
    if (voiceComing) beforeSend?.warm();
  }, [voiceComing, beforeSend]);

  const sendSlot = useRef<HTMLDivElement>(null);
  /* L'APERÇU DE LA TAILLE (#23153) : le glissé sur Envoyer la prévisualise dans le champ, à la taille qui partira. */
  const scale = useComposerScalePreview(field);

  /** LA TUILE « PHOTOS »/« FICHIER » (`<input type="file">`, `composer-tray.tsx`)
   * AJOUTE À LA SÉLECTION, ne la remplace jamais — un second tap ajoute une
   * seconde pièce, jamais un remplacement silencieux. Ce qui est ÉCARTÉ (droit,
   * taille, nombre) est DIT (`acceptPendingFiles`, `send/attachments.ts`) :
   * un fichier qui disparaît sans un mot est le pire des deux mondes. */
  const addFiles = (files: FileList | readonly File[] | null, origin?: PendingProvenance['origin']) => {
    if (files === null || files.length === 0) return;
    /* `draftNow` et non `pending` : une carte de contact arrive APRÈS un
       sélecteur asynchrone, quand l'état capturé par ce rendu a pu vieillir. */
    const outcome = acceptPendingFiles({
      current: draftNow.current.pending,
      files: Array.from(files),
      ...(rights === undefined ? {} : { rights }),
      ...(guestAttachments === undefined ? {} : { guest: { kinds: guestAttachments.kinds, language: uiLanguage } }),
      ...(origin === undefined ? {} : { origin }),
      language: uiLanguage,
    });
    setFileRefusal(outcome.refusal ?? null);
    setPending(outcome.list);
  };

  /* LE (+) PORTE LE NOMBRE DE PIÈCES (#21965, iOS `ComposerPlusBadge`, #22110) : le tiroir reste ouvert pendant
     qu'on choisit, la pastille dit ce qui est déjà pris et l'étiquette le dit au lecteur d'écran. */
  const plusAction = translate(uiLanguage, panelOpen ? 'composer.attach.close' : 'composer.attach.open');
  const plusLabel =
    pending.length === 0
      ? plusAction
      : `${plusAction}, ${translate(uiLanguage, pending.length === 1 ? 'composer.attach.count.one' : 'composer.attach.count.other', { count: String(pending.length) })}`;

  const fileHovering = useWindowFileDrop((files) => addFiles(files, 'imported'));

  /**
   * LA TUILE « CONTACT » (#8242) — la fiche CHOISIE devient une carte
   * `text/vcard` (`lib/send/contact-card.ts`) qui rejoint la sélection par
   * `addFiles`, comme un fichier : mêmes droits, même aperçu, même envoi.
   * Un sélecteur refermé n'ajoute rien ; une fiche illisible est DITE.
   */
  const contactSource = useMemo(() => contactSourceOf(defaultContactHost()), []);
  const addContact = (card: ParsedVCard | null) => {
    if (card !== null) addFiles([contactCardFile(card)]);
  };
  const refuseContact = () => setFileRefusal(translate(uiLanguage, 'composer.contact.failed'));
  const contact = {
    source: contactSource,
    onRequest: () => {
      if (contactSource === 'file') return;
      pickContact(contactSource, defaultContactHost()).then(addContact, refuseContact);
    },
    onPickFile: (files: FileList | null) => {
      const file = files?.[0];
      if (file === undefined) return;
      contactFromVCardFile(file).then((card) => (card === null ? refuseContact() : addContact(card)), refuseContact);
    },
  };

  /**
   * INSÉRER UN EMOJI AU CURSEUR (#7280) — la tuile « Emoji » d'iOS
   * (`composer.attach.emoji`) n'ATTACHE rien : elle écrit dans le TEXTE en
   * cours (`onRequestTextEmoji` → `injectedEmoji`,
   * `ConversationView+Composer.swift:185-189`). C'est ce qui la distingue de
   * « Sticker », qui compose un MESSAGE à elle seule.
   *
   * AU CURSEUR, jamais en fin de champ : quelqu'un qui revient corriger un
   * mot au milieu de sa phrase et touche un emoji s'attend à le voir là où
   * il regarde. `selectionStart`/`selectionEnd` absents (champ jamais
   * focalisé) ⇒ fin du texte, le cas nominal.
   */
  /**
   * POSER OU RETIRER UNE EMPHASE (#7849) — sur la sélection, par le raccourci
   * ou la barre. La sélection SUIT le texte mis en forme : on peut enchaîner
   * gras puis italique sans resélectionner.
   */
  const applyEmphasis = (style: EmphasisStyle) => {
    const el = field.current;
    const result = toggleEmphasis(
      { text, start: el?.selectionStart ?? text.length, end: el?.selectionEnd ?? text.length },
      style,
    );
    setText(result.text);
    onTextChange?.(result.text);
    compose.setText(result.text);
    queueMicrotask(() => {
      const after = field.current;
      if (after === null) return;
      after.focus();
      after.setSelectionRange(result.start, result.end);
      mention.syncCaret(after);
      syncSelection(after);
    });
  };

  /* L'EMOJI S'ÉCRIT D'UN CLIC, LA FEUILLE RESTE OUVERTE (#23058) : le suivant s'écrit après lui. */
  const insertEmoji = (emoji: string) => {
    const el = field.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    mention.write(`${text.slice(0, start)}${emoji}${text.slice(end)}`, start + emoji.length);
  };
  /* LA PORTE @ (#24424, § F3) — écrit « @ » au curseur, détaché du mot qui précède : la liste des mentions s'ouvre. */
  const insertMention = () => {
    const start = field.current?.selectionStart ?? text.length;
    insertEmoji(start === 0 || /\s$/u.test(text.slice(0, start)) ? '@' : ' @');
  };
  const openCamera = () => {
    setPanelOpen(false);
    setCapturing(true);
  };

  /**
   * ENVOYER UN STICKER DE LA BIBLIOTHÈQUE (#7938) — un message À LUI SEUL,
   * comme sur iOS : le texte en cours, les pièces en attente et le lieu
   * restent dans le composeur. L'image relue par la feuille part en pièce
   * jointe, le descripteur (`{ stickerId }`, ou `{ templateId: 'mee.…' }`
   * pour Mee et Meo, #9034) dans le champ `sticker` du corps.
   */
  /* UN GIF CHOISI PART TOUT DE SUITE (#22997), comme un sticker : une pièce jointe animée, sans texte. Il se choisit dans
     la puce « GIF » de la feuille des stickers (#23058), qui se referme. */
  const sendGif = (file: File) => {
    setStickerSheetOpen(false);
    onSend({ text: '', attachments: [pendingAttachmentOf(file)], language: compose.language, protection: effective, place: null });
  };

  const sendSticker = ({ file, sticker }: { readonly file: File; readonly sticker: MessageSticker }) => {
    setStickerSheetOpen(false);
    onSend({
      text: '',
      attachments: [pendingAttachmentOf(file)],
      language: compose.language,
      protection: effective,
      place: null,
      sticker,
    });
  };
  const sendStickerRef = useRef(sendSticker);
  sendStickerRef.current = sendSticker;
  useEffect(() => registerBuiltStickerSender((picked) => sendStickerRef.current(picked)), []);

  /**
   * RETIRER UNE PIÈCE AVANT L'ENVOI EST LE SEUL GESTE QUI SAIT QUE SON URL
   * NE SERT PLUS JAMAIS (défaut 7, revue #5668) — cette pièce ne deviendra
   * JAMAIS l'attachement d'une bulle optimiste, donc rien d'autre ne
   * référencera `previewUrlFor(localId, …)` : la révoquer ICI, et nulle
   * part ailleurs, est sans risque.
   */
  const removeAttachment = (localId: string) => {
    releasePreviewUrl(localId);
    setPending((prev) => removePendingAttachment(prev, localId));
  };

  /* LE MICRO TENU (#24424, § I) — relâcher envoie, glisser annule, toucher lance un vocal mains libres. Envoyer pendant
     la prise emporte TOUT (texte + tiroir + ce vocal), lu au retour de l'arrêt : le brouillon tel qu'il est alors. */
  const voice = useComposerVoice({
    recorder,
    attach: (attachment) => setPending((prev) => addPendingAttachment(prev, attachment)),
    sendWith: (attachment) => {
      const { text: now, pending: pieces } = draftNow.current;
      sendLatest.current(now, attachment === null ? pieces : addPendingAttachment(pieces, attachment));
    },
  });
  /** UN SEUL CHEMIN D'ENVOI pour le bouton et la touche Entrée (I8) : pendant une prise, l'audio part avec le reste. Le
   * brouillon part TEL QU'IL EST — jamais la valeur capturée par le rendu qui a posé le gestionnaire. */
  const submit = (textScaleStep: number | null = null) =>
    isRecording ? voice.sendNow() : send(draftNow.current.text, draftNow.current.pending, textScaleStep ?? 0);

  /* LA LIGNE (#24424) — le palier suit le texte avec hystérésis ; la loi pure place chaque porte. */
  const [observeRow, rowSize] = useElementSize();
  const stageRef = useRef<LineStage>('short');
  const stage = nextLineStage({ characterCount: lineCharacterCount(text), previous: stageRef.current });
  stageRef.current = stage;
  const hasText = text.trim().length > 0;
  /* La caméra (photo du champ, appui long du (+)) n'existe que si une image peut partir (loi 4). */
  const canPhoto = mayAttachHere('image/*');
  const lineFocused = focused || band.lineHeld || languageSheetOpen;
  /* AU REPOS (#25394, iOS #25386) : sans focus, contenu, prise, panneau ni bande, le sticker paraît à droite. */
  const atRest = composerAtRest({ engaged: lineFocused, hasContent: sendTarget, recording: isRecording, panelOpen, accompanied: hasReply, bandOpen: band.occupant !== 'empty' });
  const placement = linePlacement({
    stage,
    fieldFocused: lineFocused,
    wordCount: composeWordCount(text),
    recording: isRecording,
    audioAttached: pending.some((piece) => piece.file.type.startsWith('audio/')),
    hasText,
    aboveAddRoom,
    offer: { voice: canRecord, effects: true, emoji: true, mentions: true, camera: canPhoto, language: true },
    rowWidth: rowSize.width,
    atRest,
  });
  const keyboard = useVirtualKeyboard(focused);
  const touchPrimary = useMemo(primaryPointerIsCoarse, []);
  const right: ComposerLineRight = sendsWhileRecording(isRecording)
    ? 'send'
    : sendVisible({ hasContent: sendTarget, softwareKeyboardShown: keyboard.open, touchPrimary, emojiPanelOpen: band.emojiRailOpen || emojiSheetOpen, text })
      ? 'send'
      : offersSticker({ suggested: false, placement })
        ? 'sticker'
        : 'none';
  const reduce = useReduceSwipe(useComposerFold());
  useReportComposerPending(pendingDot({ hasContent: sendTarget, recording: isRecording, replying: hasReply }));

  return (
    /* `data-composer` — l'ANCRE du gate (`check-thread-states.mjs § 7`, « 0
       contrôle sans gestionnaire »), même convention que `data-row` et
       `data-message` : sans elle, le script doit deviner la racine du
       composeur en remontant le DOM, et il attrape le lien « Retour » de
       l'en-tête. Une ancre nommée est moins chère qu'un sélecteur fragile. */
    <div ref={rootRef} data-composer className="relative flex flex-col pb-safe" style={shield.chromeStyle}>
      <MentionFieldPanel field={mention} language={uiLanguage} />

      <ComposerBand>{replyTo ? <ComposerReplyBand replyTo={replyTo} language={uiLanguage} onCancel={onCancelReply} /> : null}</ComposerBand>
      <ComposerContentCard text={text} />

      {/* AU-DESSUS DE LA RANGÉE, sous la citation — la place qu'iOS donne à
          `customAttachmentsPreview` (`+Layout.swift:165-171`) : ce qui DÉCRIT
          le message à partir se lit avant le champ, jamais coincé entre le
          champ et le bord de l'écran. */}
      <ComposerBand>
        {showAbove ? (
          <Suspense fallback={null}>
            <ComposerTray
              variant="above"
              pending={pending}
              onRemove={removeAttachment}
              onReplace={(localId, file) => {
                releasePreviewUrl(localId);
                setPending((prev) => replacePendingAttachment(prev, localId, file));
              }}
              notice={notice}
              place={locator.place}
              onRemovePlace={locator.clear}
            />
          </Suspense>
        ) : null}
      </ComposerBand>

      {/* AU-DESSUS DE LA LIGNE (#24424) — le menu de la baguette et la barre d'options de l'éphémère (§ E), le rail
          d'emojis (§ F1), la bande du vocal (§ I) : jamais une rangée d'outils permanente. */}
      <ComposerBand>
        {band.occupant === 'wand' ? (
          <Suspense fallback={null}>
            <ComposerWandMenu
              id={wandMenuId}
              page={wand.page}
              rows={wand.rows}
              language={uiLanguage}
              onRow={wand.onRow}
              onClose={wand.close}
              trigger={band.wandDoor}
              returnFocusTo={band.returnFocusTo}
              ephemeral={wand.optionsBar ? { seconds: shield.shown.ephemeralSeconds, onSelect: wand.setEphemeralSeconds } : null}
            />
          </Suspense>
        ) : band.occupant === 'emojiRail' ? (
          <Suspense fallback={null}>
            <ComposerEmojiRail language={uiLanguage} onPick={insertEmoji} onMore={() => setEmojiSheetOpen(true)} />
          </Suspense>
        ) : null}
      </ComposerBand>

      {languageSheetOpen ? (
        <Suspense fallback={null}>
          <LanguageSheet
            title={translate(currentInterfaceLanguage(), 'languageSheet.title.write')}
            selected={compose.language}
            onSelect={(code) => {
              compose.choose(code);
              setLanguageSheetOpen(false);
              field.current?.focus();
            }}
            onClose={() => {
              setLanguageSheetOpen(false);
              field.current?.focus();
            }}
          />
        </Suspense>
      ) : null}

      {emojiSheetOpen ? (
        <Suspense fallback={null}>
          <ComposerEmojiSheet onPick={insertEmoji} onClose={() => setEmojiSheetOpen(false)} restoreFocusTo={field.current} />
        </Suspense>
      ) : null}

      {stickerSheetOpen ? (
        <Suspense fallback={null}>
          <ComposerStickerSheet
            draft={text}
            onPick={sendSticker}
            {...(guestAttachments === undefined ? { onPickGif: sendGif } : {})}
            onClose={() => setStickerSheetOpen(false)}
          />
        </Suspense>
      ) : null}

      {fileHovering ? <ComposerDropVeil language={uiLanguage} /> : null}

      {capturing
        ? createPortal(
            <Suspense fallback={null}>
              <ComposerCapture
                onCancel={() => setCapturing(false)}
                onDone={(file) => {
                  setCapturing(false);
                  addFiles([file], 'captured');
                }}
              />
            </Suspense>,
            document.body,
          )
        : null}

      <ComposerBand>
        {isRecording ? (
          <Suspense fallback={<div style={{ minHeight: 56 }} aria-hidden />}>
            <ComposerTray variant="voice-band" recorderState={recorder.state} mark={voice.mark} onStop={voice.stopToTray} limitMs={VOICE_RECORDING_MAX_MS} />
          </Suspense>
        ) : null}
      </ComposerBand>
      <ComposerBand>{focused && hasSelection && !isRecording ? <ComposerFormatBar onFormat={applyEmphasis} /> : null}</ComposerBand>
      <ComposerLine
        language={uiLanguage}
        placement={placement}
        focused={lineFocused}
        recording={isRecording}
        plus={{
          label: plusLabel,
          open: panelOpen,
          count: pending.length,
          onPress: band.togglePanel,
          onCamera: canPhoto ? openCamera : null,
        }}
        reduce={reduce}
        wand={<ComposerWandButton count={wand.count} open={wand.open} menuId={wandMenuId} language={uiLanguage} onToggle={band.toggleWand} onReapply={wand.reapply} />}
        mic={canRecord ? { ...voice.hold, busy: recorder.state.status === 'requesting' } : null}
        onMention={insertMention}
        photo={{ onCamera: openCamera, onLibrary: () => library.current?.click() }}
        languagePill={<ComposerLanguagePill code={compose.language} onOpen={() => setLanguageSheetOpen(true)} buttonRef={languagePillRef} inField />}
        onFieldLeave={() => setFocused(false)}
        field={
          <textarea
            ref={field}
            rows={1}
            /* Entrée ENVOIE (`onKeyDown`) : le clavier logiciel doit le DIRE,
               comme `.submitLabel(.send)` iOS — sans quoi Android dessine un
               saut de ligne sur une touche qui part (#8031). */
            enterKeyHint="send"
            value={text}
            onFocus={() => {
              setFocused(true);
              mention.onFocus();
            }}
            onBlur={() => mention.onBlur()}
            onInput={(e) => {
              const el = e.currentTarget;
              setText(el.value);
              mention.syncCaret(el);
              onTextChange?.(el.value);
              compose.setText(el.value);
              // Croissance jusqu'a cinq lignes, comme iOS (`lineLimit(1...5)`) ; la hauteur dit la place au-dessus de (+).
              el.style.height = 'auto';
              const height = Math.min(el.scrollHeight, 5 * 22);
              el.style.height = `${height}px`;
              setAboveAddRoom(lineAboveAddRoom(height));
            }}
            onPaste={(e) =>
              handleComposerPaste(e, { maxLength, textOrigin, addFiles, onSticker: sendSticker, insertText: insertEmoji, language: uiLanguage })
            }
            onClick={(e) => mention.syncCaret(e.currentTarget)}
            onKeyUp={(e) => {
              mention.syncCaret(e.currentTarget);
              syncSelection(e.currentTarget);
            }}
            onMouseUp={(e) => syncSelection(e.currentTarget)}
            /* LE MOTIF « CHAMP + LISTE À DESCENDANT ACTIF » (#7826) — le
               champ reste un `textbox` multiligne (ARIA in HTML n'admet
               aucun autre rôle sur `<textarea>`), et annonce sa liste par
               `aria-autocomplete`/`aria-controls`/`aria-activedescendant`. */
            {...mention.aria}
            onKeyDown={(e) => {
              if (mention.onKeyDown(e.nativeEvent)) return;
              const emphasis = emphasisShortcutOf(e);
              if (emphasis !== null) {
                e.preventDefault();
                applyEmphasis(emphasis);
                return;
              }
              // La touche Entree ENVOIE (`.submitLabel(.send)`) ; Maj+Entree
              // insere une ligne.
              const enter = enterKeyIntent(e.nativeEvent, { multiline: true });
              if (enter === 'none') return;
              e.preventDefault();
              if (enter === 'submit') submit();
            }}
            placeholder={translate(uiLanguage, isRecording ? 'composer.line.recording.placeholder' : 'composer.field.placeholder')}
            aria-label={translate(uiLanguage, 'composer.field.label')}
            {...(shield.announcement === undefined ? {} : { 'aria-description': shield.announcement })}
            className="min-w-0 flex-1 resize-none bg-transparent py-3 text-input leading-[22px] outline-none placeholder:text-ios-ink-3 placeholder:whitespace-nowrap"
            style={{
              ...scale.fieldStyle,
              paddingInlineStart: placement.wand === 'field' ? 2 : 16,
              paddingInlineEnd: placement.mention === 'field' || placement.fieldEnd !== 'none' ? 2 : 16,
            }}
          />
        }
        right={right}
        onSend={(step) => {
          if (!isRecording) confirmSendGesture(sendSlot.current);
          submit(step);
        }}
        sendScale={{ scales: hasText && !isRecording, onPreview: scale.preview }}
        sticker={{ onTap: band.toggleEmojiRail, onHold: () => setEmojiSheetOpen(true) }}
        sendSlotRef={sendSlot}
        animateSlot={slotSettled.current}
        counter={characterCounterOf({ text, ...(maxLength === undefined ? {} : { maxLength }) })}
        rowRef={observeRow}
      />
      <input
        ref={library}
        type="file"
        accept="image/*,video/*"
        multiple
        hidden
        aria-label={translate(uiLanguage, 'composer.line.library')}
        data-composer-library=""
        onChange={(event) => {
          addFiles(event.currentTarget.files, 'imported');
          event.currentTarget.value = '';
        }}
      />

      {/* SOUS la rangée, à la place du clavier — `attachmentCarouselPanel`
          (`+Layout.swift:254-258`). */}
      {panelOpen ? (
        <Suspense fallback={null}>
          <ComposerTray
            variant="panel"
            onPickPhotos={(files) => addFiles(files, 'imported')}
            /* LA CAMÉRA REND DES FICHIERS, exactement comme la photothèque —
               `capture` ne change que la SOURCE, jamais ce qui revient : le
               même `addFiles` applique les mêmes droits, les mêmes bornes de
               taille et le même refus DIT (`acceptPendingFiles`). */
            onPickCamera={(files) => addFiles(files, 'imported')}
            onOpenCamera={() => {
              setPanelOpen(false);
              setCapturing(true);
            }}
            onPickFile={(files) => addFiles(files, 'imported')}
            onRequestLocation={() => {
              setPanelOpen(false);
              locator.request();
            }}
            onRequestEmoji={() => {
              setPanelOpen(false);
              setEmojiSheetOpen(true);
            }}
            onRequestSticker={() => {
              setPanelOpen(false);
              setStickerSheetOpen(true);
            }}
            contact={contact}
            {...(poll.tile === undefined ? {} : { poll: poll.tile })}
            canLocate={canLocate}
            {...(rights === undefined ? {} : { rights })}
            {...(guestAttachments === undefined ? {} : { guest: guestAttachments })}
          />
        </Suspense>
      ) : null}
      {poll.sheet}
    </div>
  );
});
