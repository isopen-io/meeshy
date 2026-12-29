import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { PopOn } from './toggle-pop';
import { createPortal } from 'react-dom';

import { ComposeLanguageControl } from '@/components/compose-language-control';
import { CommentComposerTools } from '@/components/comment-composer-tools';
import type { PickedSticker } from '@/components/composer-sticker-sheet';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { FEED_GLYPHS } from '@/components/glyphs-feed';
import { MentionFieldPanel } from '@/components/mention-suggestions';
import { OpeningVeil, PendingTilesOpening } from '@/components/piece-opening';
import { dailyGestureLimitText, type DailyGestureLimit } from '@/lib/api/daily-gesture-limit';
import { COMMENT_MAX_LENGTH } from '@/lib/api/publication-comments';
import { MAX_POST_MEDIA } from '@meeshy/shared/types/attachment';

import type { CommentDraft } from '@/lib/comments/comment-draft';
import { COMMENT_MEDIA_ACCEPT, acceptCommentFiles, withCommentPiece, type CommentFilesRefusal } from '@/lib/comments/comment-media';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { releasePreviewUrl } from '@/lib/send/attachment-preview-url';
import { removePendingAttachment, replacePendingAttachment, type PendingAttachment } from '@/lib/send/attachments';
import { pastedContentOf } from '@/lib/send/paste-route';
import { withReplyMention, type CommentReplyTarget } from '@/lib/view/comment-reply-target';
import { enterKeyIntent } from '@/lib/view/ime-enter';
import { layerMotion, useLayerPresence } from '@/lib/view/layer-presence';
import { appSettingsOpener } from '@/lib/view/settings-recovery';
import type { CatalogueFileDeps } from '@/lib/stickers/catalogue-file';
import { copiedStickerPick } from '@/lib/stickers/copied-sticker';
import type { CameraEngine } from '@/lib/stories/studio-camera-engine';
import type { StudioRetouchDeps } from '@/lib/stories/studio-retouch';
import type { MentionSource } from '@/lib/view/mention-source';
import { commentFieldScaleStyle } from '@/lib/view/comment-text-scale';
import { useComposeLanguage } from '@/lib/view/use-compose-language';
import { useComposeLanguageQuestion } from '@/lib/view/use-compose-language-question';
import { useMentionField } from '@/lib/view/use-mention-field';
import { useSendScalePress } from '@/lib/view/use-send-scale-press';
import { carriesFiles } from '@/lib/view/use-window-file-drop';
import { recordingSupported, useRecorder, type RecorderEngine, type RecorderStatus } from '@/lib/view/use-recorder';

/**
 * **LE COMPOSEUR DE COMMENTAIRE** — miroir réduit de
 * `PostDetailView+CommentComposer.swift` et de `StoryComposerBarView`
 * (`StoryViewerView+CanvasComposerBar.swift`) : **UNE seule zone de saisie**
 * (spécification porteur du 2026-05-28 citée par le fichier Swift). Il joint
 * photos, GIF, vidéos et sons de l'appareil (#9167, #9318), enregistre un
 * vocal, insère un emoji et envoie un sticker (#9318, ses outils :
 * `comment-composer-tools.tsx`) ; le lieu reste hors tranche — donc aucun
 * bouton de lieu ici.
 *
 * **LE CHAMP SE VIDE AVANT LE RÉSEAU.** L'optimiste vit dans la liste
 * (`performComment` l'y pose) : garder le texte dans le champ le montrerait
 * DEUX FOIS. Un refus permanent le REND — sans quoi ce que le lecteur vient
 * d'écrire serait perdu par un 403, ce qu'aucun produit ne fait.
 *
 * **LE BOUTON D'ENVOI EXISTE TOUJOURS, IL EST DÉSACTIVÉ À VIDE** — et c'est
 * la seule forme d'inertie acceptable ici (loi 4) : `disabled` ANNONCE
 * l'indisponibilité au lecteur d'écran, au lieu d'un bouton actif qui ne fait
 * rien. Un envoi EN VOL le désactive aussi : deux taps enverraient deux
 * commentaires (`replayCost: 'diverges'` côté passerelle — l'idempotence par
 * `X-Client-Mutation-Id` garde un REJEU, pas deux intentions distinctes).
 */

/** LE PLATEAU DES PIÈCES (#9167) — celui du composeur de message, chargé à la
 * première pièce jointe : ses vignettes portent « Éditer » et ouvrent la MÊME
 * retouche en série (`composer-retouch.tsx`). */
const loadComposerTray = () => import('@/components/composer-tray');
const ComposerTray = lazy(loadComposerTray);

/** Le plateau arrive pendant qu'on écrit ou qu'on survole avec un fichier, jamais avec l'écran. */
const warmComposerTray = (): void => {
  loadComposerTray().catch(() => undefined);
};

/** LA CAMÉRA (#9736) — le studio de capture du composeur de message, chargé au premier appui. */
const ComposerCapture = lazy(() => import('@/components/composer-retouch').then((m) => ({ default: m.ComposerCapture })));

/** La cible du ⌄ : 44 px, la taille minimale d'un contrôle au doigt. */
const FOLD_TARGET_PX = 44;

/**
 * LE FOCUS EST-IL DANS LE COMPOSEUR ? — écouté sur `focusin`/`focusout` de la
 * forme (ils bouillonnent, `focus`/`blur` non), et annoncé à l'hôte à chaque
 * changement. Une sortie vers un élément ENCORE dans la forme (champ → ⌄ →
 * envoi, à la tabulation) n'est pas une sortie.
 */
function useComposerWriting(
  formRef: { readonly current: HTMLFormElement | null },
  onWritingChange: ((writing: boolean) => void) | undefined,
  mounted: boolean,
): boolean {
  const [writing, setWriting] = useState(false);
  const report = useRef(onWritingChange);
  report.current = onWritingChange;
  useEffect(() => {
    const form = formRef.current;
    if (form === null) return;
    const onIn = () => setWriting(true);
    const onOut = (e: FocusEvent) => {
      if (e.relatedTarget instanceof Node && form.contains(e.relatedTarget)) return;
      setWriting(false);
    };
    form.addEventListener('focusin', onIn);
    form.addEventListener('focusout', onOut);
    return () => {
      form.removeEventListener('focusin', onIn);
      form.removeEventListener('focusout', onOut);
    };
  }, [formRef, mounted]);
  useEffect(() => {
    report.current?.(writing);
  }, [writing]);
  useEffect(() => () => report.current?.(false), []);
  return writing;
}

export type CommentComposerResult = {
  readonly ok: boolean;
  readonly message?: InterfaceCatalogKey | undefined;
  /** La limite du jour atteinte (#9670) : sa phrase porte l'heure de reprise, que `message` (sans heure) ne dit pas. */
  readonly dailyLimit?: DailyGestureLimit | undefined;
};

/** Ce que le composeur DIT d'une issue — la limite du jour avec son heure, sinon la clé servie. */
const noticeTextOf = (language: InterfaceLanguage, message: InterfaceCatalogKey, dailyLimit: DailyGestureLimit | undefined): string =>
  dailyLimit === undefined ? translate(language, message as 'comment.send.error') : dailyGestureLimitText(language, dailyLimit);

/** CE QUE LE COMPOSEUR A À DIRE, et de quelle encre — `refused` a perdu le
 * texte (il est rendu au champ) ; `unconfirmed` l'a posé sans confirmation. */
type ComposerNotice = { readonly text: string; readonly issue: 'refused' | 'unconfirmed' };

/** LA MONTÉE D'UNE PIÈCE (#9736) — l'hôte qui téléverse la rapporte par
 * `localId`, de 0 à 1, ou `null` tant qu'elle se prépare ; la vignette du plateau la montre. */
export type CommentUploadReport = (localId: string, fraction: number | null) => void;

/** UN FICHIER ÉCARTÉ SE DIT (#9736) — jamais une sélection qui ne produit rien. */
function refusalText(language: InterfaceLanguage, refusal: CommentFilesRefusal): string {
  if (refusal.reason === 'limit') return translate(language, 'comments.media.limit', { count: String(MAX_POST_MEDIA) });
  return translate(language, 'comments.media.unsupported', { name: refusal.name });
}

/** LE MICRO QUI NE S'OUVRE PAS SE DIT (#9318) — les libellés du composeur du fil. */
const MIC_NOTICE: Readonly<Partial<Record<RecorderStatus, InterfaceCatalogKey>>> = {
  refused: 'composer.mic.refused',
  unsupported: 'composer.mic.unavailable',
};

/** Le palier de taille choisi par le glissé sur Envoyer (#23153) — 0 : la taille du lecteur — et la langue du texte (#26317). */
export type CommentSendScale = { readonly textScaleStep: number; readonly language: string };

export type CommentComposerProps = {
  readonly language: InterfaceLanguage;
  /** Le texte, et les photos, GIF, vidéos et sons joints — vocal compris (#9167, #9318) — l'hôte les téléverse
   * (`uploadContext: comment`) avant de les envoyer dans `attachmentIds`. */
  readonly onSend: (content: string, pending: readonly PendingAttachment[], report: CommentUploadReport, sent?: CommentSendScale) => Promise<CommentComposerResult>;
  /** Absent ⇒ le composeur laisse place à une invitation à se connecter :
   * `POST /posts/:postId/comments` exige un `registeredUser` (`comments.ts:184`),
   * donc un champ offert à un visiteur anonyme serait un contrôle qui ment. */
  readonly canWrite: boolean;
  /** LE CONTEXTE DES MENTIONS (#7846) — la publication commentée
   * (`useMentionSource`) ; `null` : aucune liste ne s'ouvre. */
  readonly mentionSource?: MentionSource | null;
  /**
   * **LA CIBLE D'UNE RÉPONSE** (#8583) — posée par le glissé d'une rangée ou
   * son bouton « Répondre ». Le composeur l'ANNONCE (bandeau « Répondre à X »
   * et son ×), prend le FOCUS, et préremplit la @mention d'une réponse à une
   * réponse — miroir de `commentReplyBanner` et `beginReply(to:)`
   * (`FeedCommentsSheet.swift`). C'est l'hôte qui tient la cible et l'envoie
   * avec le texte : le composeur ne connaît ni la racine ni le réseau.
   */
  readonly replyTo?: CommentReplyTarget | null;
  readonly onCancelReply?: () => void;
  /**
   * **ON ÉCRIT** (#8643) — vrai tant que le focus est DANS le composeur (champ,
   * ⌄, envoi). L'hôte d'un lecteur plein écran en fait réduire la scène
   * au-dessus de la barre (`lib/view/scene-yields.ts`).
   */
  readonly onWritingChange?: (writing: boolean) => void;
  /**
   * **REPLIÉ EN BULLE** (#9894) — annoncé à chaque changement, état initial
   * compris : l'hôte d'un lecteur de story en fait monter ou redescendre sa
   * zone de commentaires (`lib/view/comments-zone.ts`).
   */
  readonly onFoldChange?: (folded: boolean) => void;
  /** Un envoi RÉUSSI replie la saisie (lecteur de story ou de réel : on
   * revient à la lecture, la scène reprend sa taille). Absent : on enchaîne. */
  readonly foldOnSend?: boolean;
  /**
   * **LE STICKER, SEUL OU AVEC SON TEXTE** (#9318, #23514) — un commentaire
   * est un sticker seul ou un sticker + texte (#23325) : le texte en cours
   * part AVEC le sticker (`content`, vide sans brouillon), en un geste, et le
   * champ se vide — il revient sur un refus. Un sticker COLLÉ part seul, le
   * brouillon reste (#22968). Les pièces restent au plateau :
   * un sticker ne voyage avec aucun autre média. Absent ⇒ aucun
   * bouton sticker (un contrôle sans effet mentirait). Un sticker COPIÉ
   * (lien `meeshy-sticker:` seul) collé dans le champ part par le même
   * chemin (#22968), au lieu d'entrer comme du texte.
   */
  readonly onSendSticker?: (picked: PickedSticker, content: string, spoken: string) => Promise<CommentComposerResult>;
  /** TÉMOIN : la relecture et le dessin d'un sticker du catalogue, collé ou choisi. */
  readonly stickerFileDeps?: CatalogueFileDeps;
  /**
   * **LE BROUILLON** (#9743) — le texte et les pièces repris à l'ouverture, et
   * rendus à l'hôte à chaque changement : fermer la feuille ne les perd pas.
   * Lu UNE fois, au montage ; l'hôte remonte le composeur pour en changer.
   */
  readonly draft?: CommentDraft;
  readonly onDraftChange?: (draft: CommentDraft) => void;
  /** L'objectif et le rendu du studio de capture — injectés par les témoins. */
  readonly capture?: { readonly camera?: CameraEngine; readonly render?: StudioRetouchDeps };
  /** Le micro et son horloge — injectés par les témoins ; absent, le micro
   * du navigateur (`useRecorder`), rendu seulement s'il existe. */
  readonly recording?: { readonly engine: RecorderEngine; readonly now?: () => number };
};

export function CommentComposer({
  language,
  onSend,
  canWrite,
  mentionSource = null,
  replyTo = null,
  onCancelReply,
  onWritingChange,
  onFoldChange,
  foldOnSend = false,
  onSendSticker,
  stickerFileDeps,
  recording,
  capture,
  draft,
  onDraftChange,
}: CommentComposerProps) {
  const [capturing, setCapturing] = useState(false);
  const [text, setText] = useState(draft?.text ?? '');
  const [pending, setPending] = useState<readonly PendingAttachment[]>(draft?.pending ?? []);
  const reportDraft = useRef(onDraftChange);
  reportDraft.current = onDraftChange;
  const draftMounted = useRef(false);
  useEffect(() => {
    /* Le premier passage ne fait que relire ce que l'hôte vient de donner. */
    if (draftMounted.current) reportDraft.current?.({ text, pending });
    draftMounted.current = true;
  }, [text, pending]);
  const compose = useComposeLanguage();
  const { language: spokenNow, setText: hearText, noteSent } = compose;
  const { ask, question } = useComposeLanguageQuestion(compose, 'comment');
  useEffect(() => hearText(text), [text, hearText]);
  const pickerRef = useRef<HTMLInputElement | null>(null);
  const [sending, setSending] = useState(false);
  /* LA MONTÉE DES PIÈCES EN VOL (#9736) — `null` hors téléversement. */
  const [uploading, setUploading] = useState<ReadonlyMap<string, number | null> | null>(null);
  const [notice, setNotice] = useState<ComposerNotice | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const fieldId = useId();
  const mention = useMentionField({ text, fieldRef, onText: setText, source: mentionSource });
  const formRef = useRef<HTMLFormElement | null>(null);
  const [userFolded, setUserFolded] = useState(false);
  const folded = userFolded && replyTo === null;
  const banner = useLayerPresence(replyTo);
  const writing = useComposerWriting(formRef, onWritingChange, canWrite);
  /* LE MICRO DU COMPOSEUR DU FIL (#9318) — le même hook, la même barre
     d'enregistrement (`ComposerTray`, variante `recording-bar`). */
  const recorder = useRecorder({ ...recording, onCallTake: (piece) => setPending((current) => withCommentPiece(current, piece)) });
  const canRecord = recording !== undefined || recordingSupported();
  const isRecording = recorder.state.status === 'recording';
  const micNotice = MIC_NOTICE[recorder.state.status];
  /* UN REFUS DÉFINITIF MÈNE AUX RÉGLAGES DE L'APP (#10824, comme #8882) —
     dans la coque Android, deux refus et le micro ne se redemande plus. */
  const openAppSettings = recorder.state.status === 'refused' ? appSettingsOpener() : null;

  /* RENDRE LA LECTURE (un envoi réussi chez un hôte `foldOnSend`, ou le ⌄) :
     le focus quitte le composeur pour le FIL qui le porte (sa racine
     `tabIndex=-1`), jamais pour `<body>` — au clavier, on repartirait du haut
     du document. Le focus ne se rend que s'il est ENCORE dans le composeur :
     un envoi confirmé après la fermeture de la feuille, ou après que le
     lecteur est allé ailleurs, ne retire plus le focus que l'hôte a rendu
     (#16762). */
  const release = useCallback(() => {
    const form = formRef.current;
    if (form === null || !form.contains(document.activeElement)) return;
    const thread = form.parentElement?.closest<HTMLElement>('[tabindex="-1"]') ?? null;
    if (thread !== null) thread.focus();
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }, []);

  /* LE REPLI (#9122, #9894, miroir `StoryComposerFold`) — le ⌄, tout à droite
     et toujours visible, retire le focus du champ (le clavier virtuel se
     ferme) et réduit la barre à UNE bulle de commentaire ; le brouillon reste
     dans `text`. La bulle la rouvre SANS rendre le focus au champ — aucun
     clavier ne surgit ; le focus va au ⌄, pour qu'au clavier physique on
     enchaîne. Une réponse en cours la rouvre : sa bannière vit dedans. */
  const foldRef = useRef<HTMLButtonElement | null>(null);
  const bodyId = useId();
  const fold = useCallback(() => {
    release();
    setUserFolded(true);
  }, [release]);
  const unfold = useCallback(() => {
    setUserFolded(false);
    requestAnimationFrame(() => foldRef.current?.focus());
  }, []);
  useEffect(() => {
    if (replyTo !== null) setUserFolded(false);
  }, [replyTo]);
  const reportFold = useRef(onFoldChange);
  reportFold.current = onFoldChange;
  useEffect(() => {
    reportFold.current?.(folded);
  }, [folded]);

  /* LA MENTION PRÉREMPLIE SUIT LA CIBLE — posée pour une réponse à une
     réponse, retirée quand la cible change ou disparaît, jamais cumulée
     (`withReplyMention`). Et le focus va au champ : glisser un commentaire,
     c'est demander à écrire. */
  const appliedMention = useRef<string | null>(null);
  useEffect(() => {
    const next = replyTo?.mention ?? null;
    const previous = appliedMention.current;
    appliedMention.current = next;
    if (previous !== next) setText((current) => withReplyMention(current, previous, next));
    if (replyTo !== null) fieldRef.current?.focus();
  }, [replyTo]);

  /* `recorded` — le vocal que « Envoyer » de la barre d'enregistrement
     ajoute À LA VOLÉE (#9318, miroir `sendRecordingNow` du fil) : il part avec
     le texte et le plateau, d'un seul geste. */
  const [sentCount, setSentCount] = useState(0);
  /* L'APERÇU DE LA TAILLE (#23153) : le glissé sur Envoyer la prévisualise dans le champ, au facteur DEMI d'un
     commentaire — ce qui se lira dans la rangée. */
  const [scaleStep, setScaleStep] = useState(0);
  const send = useCallback(async (recorded: PendingAttachment | null, textScaleStep: number, spoken: string) => {
    const content = text.trim();
    const base = pending;
    const pieces = recorded === null ? base : withCommentPiece(base, recorded);
    if ((content === '' && pieces.length === 0) || sending) return;
    setSending(true);
    setNotice(null);
    /* Vidé AVANT l'appel — l'optimiste est déjà dans la liste. Des pièces
       jointes montent d'abord (#9167) : l'optimiste n'existe qu'après elles,
       donc le brouillon RESTE, en vol, jusqu'à l'issue. */
    if (pieces.length === 0) setText('');
    else setUploading(new Map(pieces.map((piece) => [piece.localId, 0])));
    setScaleStep(0);
    const result = await onSend(
      content,
      pieces,
      (localId, fraction) => setUploading((current) => (current === null ? current : new Map(current).set(localId, fraction === null ? null : Math.min(1, Math.max(0, fraction))))),
      { textScaleStep, language: spoken },
    );
    setUploading(null);
    if (result.ok) {
      noteSent();
      setSentCount((count) => count + 1);
      setText((current) => (pieces.length > 0 && current === text ? '' : current));
      /* Une pièce ajoutée pendant l'envoi reste ; celles qui sont parties s'en vont. */
      setPending((current) => current.filter((piece) => !base.includes(piece)));
      /* Parties : la rangée du fil lit l'adresse du serveur, l'aperçu local ne sert plus. */
      pieces.forEach((piece) => releasePreviewUrl(piece.localId));
    }
    setSending(false);
    if (result.message !== undefined) {
      setNotice({
        text: noticeTextOf(language, result.message, result.dailyLimit),
        issue: result.ok ? 'unconfirmed' : 'refused',
      });
    }
    /* RENDU au lecteur sur un refus : son texte lui appartient. */
    if (!result.ok) {
      setText(content);
      /* Le vocal enregistré à la volée rejoint le plateau : il est au lecteur. */
      if (recorded !== null) setPending((current) => (current === base ? pieces : current));
      fieldRef.current?.focus();
      return;
    }
    if (foldOnSend) release();
  }, [text, pending, sending, onSend, language, foldOnSend, release, noteSent]);

  /* LA QUESTION DE LANGUE (#26317) passe avant tout départ ; un vocal déjà arrêté rejoint le plateau si on la referme. */
  const submit = useCallback(
    (recorded: PendingAttachment | null = null, textScaleStep = 0) => {
      if (sending) return;
      ask(
        text,
        (spoken) => void send(recorded, textScaleStep, spoken),
        () => {
          if (recorded !== null) setPending((current) => withCommentPiece(current, recorded));
        },
      );
    },
    [ask, text, sending, send],
  );

  /** L'EMOJI ENTRE AU CURSEUR (#9318) — la sélection éventuelle est remplacée,
   * le curseur se pose après lui, exactement comme dans le fil. */
  const insertEmoji = useCallback(
    (emoji: string) => {
      const el = fieldRef.current;
      const start = el?.selectionStart ?? text.length;
      const end = el?.selectionEnd ?? text.length;
      mention.write(`${text.slice(0, start)}${emoji}${text.slice(end)}`, start + emoji.length);
    },
    [text, mention],
  );

  const sendSticker = useCallback(
    async (picked: PickedSticker, withDraft: boolean) => {
      if (onSendSticker === undefined) return;
      setNotice(null);
      const content = withDraft ? text.trim() : '';
      if (content !== '') setText('');
      const result = await onSendSticker(picked, content, spokenNow);
      if (!result.ok && content !== '') setText((current) => (current === '' ? content : current));
      if (result.message === undefined) return;
      setNotice({ text: noticeTextOf(language, result.message, result.dailyLimit), issue: result.ok ? 'unconfirmed' : 'refused' });
    },
    [onSendSticker, language, text, spokenNow],
  );

  /** UN STICKER COPIÉ COLLÉ PART COMME UN STICKER (#22968) — le reste se colle comme avant, laissé au navigateur. */
  const pasteSticker = useCallback(
    (text: string): boolean => {
      if (onSendSticker === undefined) return false;
      const copied = copiedStickerPick(text, { fileDeps: stickerFileDeps, alone: true, language });
      if (copied === null) return false;
      void copied.then((picked) => {
        if (picked !== null) return sendSticker(picked, false);
        setNotice({ text: translate(language, 'composer.sticker.unavailable'), issue: 'refused' });
        return undefined;
      });
      return true;
    },
    [onSendSticker, stickerFileDeps, sendSticker, language],
  );

  /** ARRÊTER → JOINDRE (miroir `stopRecordingToTray` du fil) : le vocal entre au plateau. */
  const stopRecordingToTray = useCallback(() => {
    void recorder.stop().then((piece) => {
      if (piece !== null) setPending((current) => withCommentPiece(current, piece));
    });
  }, [recorder]);

  const sendRecordingNow = useCallback(() => {
    void recorder.stop().then((piece) => submit(piece));
  }, [recorder, submit]);

  /** CE QUI ENTRE AU PLATEAU — la photothèque et la caméra passent par la même borne et le même refus dit. */
  const addFiles = (files: readonly File[]) => {
    const accepted = acceptCommentFiles(pending, files);
    setPending(accepted.list);
    setNotice(accepted.refusal === undefined ? null : { text: refusalText(language, accepted.refusal), issue: 'refused' });
  };

  const takeFiles = (files: readonly File[]): boolean => {
    if (files.length > 0) addFiles(files);
    return files.length > 0;
  };

  /* LE GESTE D'ENVOYER (#23153, iOS `ComposerSendButton` en `mode: .comment`) — le même que celui du fil : toucher
     envoie, appui bref puis glissé vertical règle la taille, lâcher envoie. */
  const sendPress = useSendScalePress({
    scales: text.trim() !== '' && !sending,
    keepsFieldFocus: false,
    hint: translate(language, 'composer.line.send.scale'),
    onPreview: setScaleStep,
    onSend: (step) => submit(null, step ?? 0),
  });

  if (!canWrite) {
    return (
      <p data-comment-composer="signed-out" className="text-caption px-3 py-3" style={{ color: 'var(--color-ios-ink-2)' }}>
        {translate(language, 'comments.signin')}
      </p>
    );
  }

  const vide = text.trim() === '' && pending.length === 0;
  const shownNotice: ComposerNotice | null =
    notice ?? (micNotice === undefined ? null : { text: translate(language, micNotice), issue: 'refused' });

  return (
    <form
      ref={formRef}
      data-comment-composer
      data-comment-writing={writing ? '' : undefined}
      className="flex flex-col gap-1 px-3 py-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onDragOver={(e) => {
        if (!carriesFiles(e.dataTransfer)) return;
        e.preventDefault();
        warmComposerTray();
      }}
      onDrop={(e) => {
        if (!carriesFiles(e.dataTransfer)) return;
        e.preventDefault();
        takeFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {/* REPLIÉE (#9122), la barre n'est plus qu'une icône de commentaire ; le
          champ reste MONTÉ, caché — miroir de la plaque iOS gardée à hauteur
          nulle : le brouillon ne dépend d'aucun démontage. */}
      {folded ? (
        <button
          type="button"
          data-comment-unfold=""
          aria-label={translate(language, 'comments.composer.unfold')}
          aria-expanded={false}
          aria-controls={bodyId}
          onClick={unfold}
          className="grid place-items-center self-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ width: FOLD_TARGET_PX, height: FOLD_TARGET_PX, background: 'var(--color-ios-card)', color: 'var(--color-ios-ink)', outlineColor: 'var(--color-ios-brand)' }}
        >
          <span data-glyph="chatCircle" className="inline-flex">
            <GlyphSvg glyph={FEED_GLYPHS.chatCircle} size={20} />
          </span>
        </button>
      ) : null}
      <div id={bodyId} data-comment-composer-body="" className={folded ? 'hidden' : 'contents'}>
      {banner.value === null ? null : (
        <div
          data-comment-reply-banner={banner.value.commentId}
          className="flex items-center gap-2 pb-1"
          {...layerMotion(banner.leaving, { '--layer-shift': '0 8px', '--layer-scale': '1' } as CSSProperties)}
        >
          <span aria-hidden className="shrink-0 rounded-full" style={{ width: 3, height: 32, background: 'var(--color-ios-brand)' }} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-check font-semibold" style={{ color: 'var(--color-ios-brand)' }}>
              {translate(language, 'comments.reply.to', { name: banner.value.authorName })}
            </p>
            {banner.value.excerpt === null ? null : (
              /* LA CIBLE RESTE LISIBLE (#8644) : pendant qu'on écrit dans une
                 feuille de lecteur, la liste s'efface — l'extrait est alors ce
                 qui garde en vue le commentaire auquel on répond. Trois lignes,
                 jamais une (140 caractères au plus, `comment-reply-target`). */
              <p
                data-comment-reply-excerpt=""
                className="line-clamp-3 text-caption"
                style={{ color: 'var(--color-ios-ink-2)' }}
              >
                {banner.value.excerpt}
              </p>
            )}
          </div>
          {onCancelReply === undefined ? null : (
            <button
              type="button"
              data-comment-reply-cancel
              aria-label={translate(language, 'comments.reply.cancel')}
              onClick={() => {
                onCancelReply();
                fieldRef.current?.focus();
              }}
              className="grid shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ width: 44, height: 44, color: 'var(--color-ios-ink-2)', outlineColor: 'var(--color-ios-brand)' }}
            >
              <Glyph name="x" size={16} />
            </button>
          )}
        </div>
      )}
      {pending.length === 0 ? null : (
        <div
          data-comment-tray=""
          aria-busy={sending}
          className={sending ? 'pointer-events-none' : undefined}
          style={{ ['--accent' as string]: 'var(--color-ios-brand)' }}
        >
          <Suspense fallback={<PendingTilesOpening pending={pending} />}>
            <ComposerTray
              variant="above"
              pending={pending}
              onRemove={(localId) => {
                releasePreviewUrl(localId);
                setPending((current) => removePendingAttachment(current, localId));
              }}
              onReplace={(localId, file) => {
                releasePreviewUrl(localId);
                setPending((current) => replacePendingAttachment(current, localId, file));
              }}
              {...(uploading === null ? {} : { uploading })}
              notice={null}
              place={null}
              onRemovePlace={() => undefined}
            />
          </Suspense>
        </div>
      )}
      {isRecording ? (
        <div style={{ ['--accent' as string]: 'var(--color-ios-brand)' }}>
          <Suspense fallback={<div style={{ minHeight: 56 }} aria-hidden />}>
            <ComposerTray
              variant="recording-bar"
              recorderState={recorder.state}
              onCancelRecording={recorder.cancel}
              onStopToTray={stopRecordingToTray}
              onSendRecording={sendRecordingNow}
            />
          </Suspense>
        </div>
      ) : null}
      {/* PENDANT L'ENREGISTREMENT, la barre prend la place de la rangée ; le
          champ reste MONTÉ, caché — le brouillon ne dépend d'aucun démontage. */}
      <div className={isRecording ? 'hidden' : 'relative flex items-end gap-2'}>
      <MentionFieldPanel field={mention} language={language} />
      <input
        ref={pickerRef}
        type="file"
        data-comment-attach-input=""
        accept={COMMENT_MEDIA_ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = '';
          takeFiles(files);
        }}
      />
      <label className="sr-only" htmlFor={fieldId}>
        {translate(language, 'comments.placeholder')}
      </label>
      {/* LA PLAQUE DU CHAMP (#8643) — le ⌄ n'y vit plus : il est TOUT À DROITE
          de la rangée, après l'envoi (#9894). */}
      <div data-comment-plate="" className="relative flex min-w-0 flex-1">
      <textarea
        id={fieldId}
        ref={fieldRef}
        data-comment-field
        enterKeyHint="send"
        value={text}
        rows={1}
        maxLength={COMMENT_MAX_LENGTH}
        placeholder={translate(language, 'comments.placeholder')}
        /* `onInput`, JAMAIS `onChange` — mesuré par son témoin : sous le
           runtime Preact (D-2), `onChange` d'un champ est l'événement NATIF
           `change`, qui ne part qu'à la PERTE DU FOCUS. Le bouton d'envoi
           serait donc resté désactivé pendant toute la frappe, et le texte
           n'aurait atteint l'état qu'après un clic ailleurs : un composeur
           qu'on ne peut pas envoyer sans d'abord en sortir. */
        onInput={(e) => {
          setText(e.currentTarget.value);
          mention.syncCaret(e.currentTarget);
        }}
        onFocus={() => {
          warmComposerTray();
          mention.onFocus();
        }}
        onBlur={mention.onBlur}
        onPaste={(e) => {
          const pasted = pastedContentOf(e.clipboardData);
          const taken = pasteSticker(pasted.text) || takeFiles(pasted.files);
          if (taken) e.preventDefault();
        }}
        onClick={(e) => mention.syncCaret(e.currentTarget)}
        onKeyUp={(e) => mention.syncCaret(e.currentTarget)}
        {...mention.aria}
        onKeyDown={(e) => {
          if (mention.onKeyDown(e.nativeEvent)) return;
          /* Entrée ENVOIE, Maj+Entrée saute une ligne — la convention du
             composeur du fil (`composer.tsx`), jamais une seconde. */
          const enter = enterKeyIntent(e.nativeEvent, { multiline: true });
          if (enter === 'none') return;
          e.preventDefault();
          if (enter === 'submit') submit();
        }}
        className="max-h-32 min-h-11 flex-1 resize-none rounded-chip px-3 py-2.5 text-body focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{
          background: 'var(--color-ios-card)',
          color: 'var(--color-ios-ink)',
          outlineColor: 'var(--color-ios-brand)',
          ...commentFieldScaleStyle(scaleStep),
        }}
      />
      </div>
      <button
        type="submit"
        data-comment-send
        disabled={vide || sending}
        {...sendPress.handlers}
        aria-label={translate(language, 'comments.send')}
        {...sendPress.aria}
        className="relative grid shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{
          backgroundColor: 'var(--color-ios-card)',
          width: 44,
          height: 44,
          touchAction: 'none',
          color: vide || sending ? 'var(--color-ios-ink-3)' : 'var(--color-ios-on-brand)',
          outlineColor: 'var(--color-ios-brand)',
        }}
      >
        <span
          data-send-brand=""
          aria-hidden="true"
          className="absolute inset-0 rounded-full"
          style={{ backgroundColor: 'var(--color-ios-brand)', opacity: vide || sending ? 0 : 1, transition: 'opacity var(--motion-reduced-duration) var(--motion-reduced)' }}
        />
        <PopOn value={sentCount} className="relative grid place-items-center">
          <Glyph name="arrowUp" size={18} />
        </PopOn>
      </button>
      {folded ? null : (
      <button
        ref={foldRef}
        type="button"
        data-comment-fold=""
        aria-label={translate(language, 'comments.composer.fold')}
        aria-expanded
        aria-controls={bodyId}
        /* Le doigt ne VOLE pas le focus au champ avant le clic : le repli
           décide lui-même où va le focus (`release`). */
        onPointerDown={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={fold}
        className="grid shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ width: FOLD_TARGET_PX, height: FOLD_TARGET_PX, color: 'var(--color-ios-ink-2)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <Glyph name="caretDown" size={14} />
      </button>
      )}
      </div>
      {isRecording ? null : (
        <CommentComposerTools
          language={language}
          onAttach={() => pickerRef.current?.click()}
          onRecord={canRecord ? recorder.start : undefined}
          recordBusy={recorder.state.status === 'requesting'}
          onEmoji={insertEmoji}
          onSticker={onSendSticker === undefined ? undefined : (picked) => void sendSticker(picked, true)}
          draft={text}
          stickerFileDeps={stickerFileDeps}
          onCamera={() => setCapturing(true)}
          languageControl={text.trim() === '' && !pending.some((piece) => piece.file.type.startsWith('audio/')) ? null : <ComposeLanguageControl compose={compose} />}
        />
      )}
      {question}
      {capturing
        ? createPortal(
            <Suspense fallback={<OpeningVeil onCancel={() => setCapturing(false)} />}>
              <ComposerCapture
                onCancel={() => setCapturing(false)}
                onDone={(file) => {
                  setCapturing(false);
                  addFiles([file]);
                }}
                {...(capture?.camera === undefined ? {} : { camera: capture.camera })}
                {...(capture?.render === undefined ? {} : { render: capture.render })}
              />
            </Suspense>,
            document.body,
          )
        : null}
      {/**
       * L'ANNONCE — `performComment` distingue « parti » de « posé mais non
       * confirmé » ; sans ce texte, le second serait indiscernable du
       * premier (le défaut qu'a payé `REACTION_PENDING_MESSAGE`).
       *
       * **ET ELLE SE VOIT** (revue-correction #7135, défaut majeur 8). Elle
       * vivait en `sr-only`, mesurée à 1 × 1 px : quand la passerelle refusait
       * une publication, le seul signal offert à qui VOIT était un champ qui
       * se vide et une rangée fantôme qui reste. La même surface affiche
       * pourtant l'échec d'un GESTE de rangée en clair — l'écran parlait deux
       * langues. `role="status"` et `aria-live` restent : la voix n'y perd
       * rien, c'est l'œil qui y gagne. L'encre suit l'issue, comme sur la
       * rangée : refus en `--color-error`, non-confirmé en encre neutre.
       *
       * PAS DE « RÉESSAYER » ICI, ET C'EST MESURÉ : sur un refus PERMANENT,
       * `performComment` a déjà défait l'optimiste et RENDU le texte au champ
       * — le bouton d'envoi EST le rejeu, et un second bouton à côté ferait
       * deux portes pour un geste. Sur une issue passagère, la rangée
       * optimiste TIENT : rejouer enverrait un `X-Client-Mutation-Id` NEUF
       * (`replayCost: 'diverges'` côté passerelle), donc un SECOND
       * commentaire, pas une reprise du premier. La reprise de cette
       * famille-là est la file #5868.
       */}
      {shownNotice === null ? null : (
        <p
          role="status"
          aria-live="polite"
          data-comment-notice
          data-comment-notice-issue={shownNotice.issue}
          className="text-caption"
          style={{ color: shownNotice.issue === 'refused' ? 'var(--color-error)' : 'var(--color-ios-ink-2)' }}
        >
          {shownNotice.text}
        </p>
      )}
      {notice === null && openAppSettings !== null ? (
        <button
          type="button"
          data-comment-open-settings=""
          onClick={openAppSettings}
          className="text-caption font-semibold self-start"
          style={{ color: 'var(--color-ios-brand)', minHeight: 44 }}
        >
          {translate(language, 'composer.openSettings')}
        </button>
      ) : null}
      </div>
    </form>
  );
}
