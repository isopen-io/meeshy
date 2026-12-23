import { useFreshReactions } from '@/lib/view/fresh-reactions';
import { quotedPieceIdOf } from '@/lib/view/quoted-preview';
import type { EphemeralDeadline } from '@meeshy/shared/utils/ephemeral-deadline';

import { checkStatusOf, isMineOf, servedRowLanguage, translatedLanguagesOf } from '@/lib/view/message';
import { badgesOf, editedByModeratorOf, editedOf, systemRowOf } from '@/lib/view/message-badges';
import { bodyKindOf, moodCitationOf, placeOf, storyCitationOf } from '@/lib/view/message-body';
import { initialsOf, participantAvatarOf } from '@/lib/view/conversation';
import { usePresence } from '@/lib/view/use-presence';
import { threadRowKeyOf } from '@/lib/view/use-arrival-motion';
import type { LocalDelivery } from '@/lib/view/message';
import type { AuthorStoryRing } from '@/lib/view/author-story-ring';
import { prismFor, served } from '@/lib/api/prism';
import type { ConsumeViewOnceHandler } from '@/lib/api/view-once';
import { mediaCarrierOf } from '@/lib/view/media';
import type { Message } from '@/lib/api/types';
import { carriesGroupFlags, type PlacedMessage } from '@/lib/grouping';
import { endToEndSealed } from '@/lib/view/end-to-end-sealed';
import { time } from '@/lib/grouping';
import { languageBand, mountsBottomLine } from '@/lib/reading-mode/meta';
import { protectionOf } from '@/lib/reading-mode/protection';
import { BUBBLE_STICKER_SIDE } from '@/lib/reading-mode/metrics';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

import { hereKeyOf } from '@/lib/view/use-conversation-viewing';
import { AuthorAvatar } from './author-avatar';
import { PersonName } from './person-name';
import { Attachments } from './attachment-blocks';
import { EmojiOnly, LocationCard, MoodQuote, StickerArtwork, StoryCitationCard } from './message-body-blocks';
import { PollSlot } from './poll-slot';
import { ProtectedContent, ProtectionNotice } from './protected-content';
import { ProtectionChrome } from './protection-chrome';
import { LongMessageText } from './long-message-text';
import { MessageEmbeddedLinkText, MessageLinkCards } from './message-link-cards';
import { SystemNotice } from './system-notice';
import { linkRenderingOf } from '@/lib/view/sender-links';
import { callNoticeTarget } from '@/lib/calls/call-notice';
import { carriesExternalOrigin } from '@/lib/view/content-origin';
import { messageTextScaleStyle } from '@/lib/view/message-text-scale';
import {
  Badges,
  Check,
  EditedMark,
  ExternalOriginMark,
  Flags,
  PrismPastille,
  Quote,
  ReactionChip,
  reactionEntries,
} from './message-blocks';
import { FailedSendBand } from './failed-send-band';

const defaultNow = (): number => Date.now();

/**
 * LA BULLE — le composant le plus dense de l'interface, et celui sur lequel la
 * fidelite se juge.
 *
 * Trois choses que le rendu iOS fait et qu'on rate en le regardant vite :
 *
 * 1. Le rayon est UNIFORME (18 px, quatre coins), il n'y a NI queue, NI coin
 *    asymetrique, NI ombre, NI degrade de fond. Les ombres ont ete retirees
 *    cote iOS pour la fluidite du defilement — les reposer ici couterait des
 *    passes offscreen sur exactement l'appareil vise.
 * 2. L'avatar et le nom vivent DANS le pied de la bulle, pas a cote d'elle, et
 *    ne s'affichent que sur le DERNIER message d'une suite (jamais le
 *    premier), en groupe, et seulement en reception.
 * 3. La bulle ENVOYEE est l'indigo de marque, le MEME dans toutes les
 *    conversations ; seule la bulle RECUE porte l'accent de la conversation.
 *
 * LA PROTECTION (D-23, #5676) — `deleted` SEUL ne monte AUCUNE bulle :
 * `BubbleDeletedView` (`Bubble/BubbleSystemViews.swift`) est une vue À PART,
 * une capsule alignée du côté de l'expéditeur avec l'espace opposé de 50 px,
 * jamais le fond indigo/accent. `expired` ne rend rien (`EmptyView`).
 * `veiled` ET `burned` gardent la bulle entière (fond, rayon, pied) et
 * enveloppent SEULEMENT citation/pièces-jointes/texte/panneau secondaire —
 * jamais la bande de reprise d'un envoi échoué (`:131-145` reste HORS voile).
 * `burned` REJOINT `veiled` : c'est `ThemedMessageBubble.swift:305-324`
 * exactement (`.burned where !isRevealed → BubbleBurnedView`, sinon le
 * contenu) — la bulle iOS montre déjà le contenu PENDANT la fenêtre de
 * révélation et ne bascule sur `BubbleBurnedView` qu'une fois éteinte.
 * Le pied N'AFFICHE `PrismPastille`/`Flags` QUE quand `mountsBottomLine(...)`
 * l'autorise (critère c, #5676 — la bulle APPELLE enfin la loi du pied
 * qu'elle ignorait) : un message voilé ne montre plus JAMAIS sa langue
 * d'origine en clair.
 */

export function Bubble({
  place,
  languages,
  isGrouped,
  viewerId,
  localDelivery,
  sendStartedAt,
  sendProgressKey,
  sendFailureReason,
  onRetry,
  onDiscard,
  revealable = true,
  onJumpToMessage,
  onOpenStory,
  highlighted = false,
  expired = false,
  ephemeralDeadline,
  onConsumeViewOnce,
  onEphemeralExpired,
  now = defaultNow,
  displayLanguage,
  onPickLanguage,
  onPickGroupLanguage,
  myReactions,
  onReact,
  selected,
  onToggleSelect,
  onOpenDetail,
  senderStoryRing,
}: {
  place: PlacedMessage;
  languages: readonly string[];
  isGrouped: boolean;
  viewerId: string;
  /** Traduire (#5814) — une langue IMPOSÉE au rang 0 du Prisme, `undefined`
   * ⇒ la résolution ordinaire (`languages`) décide seule. */
  displayLanguage?: string;
  /**
   * LE GESTE QUI POSE `displayLanguage` (revue #5814, défaut majeur 12) —
   * même contrat que `focal-row.tsx` : le pied de la bulle (pastille +
   * drapeaux) appelle CE prop, la MÊME loi que le sous-menu « Traduire » du
   * menu du message (`useMessageMenu.onPickLanguage`), jamais une
   * révélation locale divergente. Fourni TOUJOURS par l'hôte en production.
   */
  onPickLanguage?: (code: string) => void;
  /** Le pied du PORTEUR choisit pour sa suite (#24663) — même contrat que `focal-row.tsx`. */
  onPickGroupLanguage?: (code: string) => void;
  /** Les emojis que CE lecteur a posés sur CE message — marque `ReactionChip
   * mine` (#5814, T12). */
  myReactions?: readonly string[];
  /** Bascule MA réaction en tapant une capsule : la mienne se retire (#5865),
   * celle d'autrui pose la même (#10583). `undefined` ⇒ la capsule reste un
   * `<span>` inerte (loi 4 : pas de bouton qui promet un effet qu'il n'a pas). */
  onReact?: (emoji: string) => void;
  /** Mode sélection ACTIF (`undefined` hors sélection). */
  selected?: boolean;
  /** VA AVEC `selected` — sans elle la coche serait INERTE (loi 4).
   * Prend l'id : référence STABLE chez l'hôte, `memo` préservé. */
  onToggleSelect?: (messageId: string) => void;
  /** L'opinion de CE client sur l'envoi, tant que le transport n'a pas tranché. */
  localDelivery?: LocalDelivery;
  /** Epoch ms du début de la tentative en cours — l'horloge des 200 ms
   * (§5 étape 9 de la spécification #5813). */
  sendStartedAt?: number;
  sendProgressKey?: string;
  /** LA CAUSE de l'échec, en clair (`sendFailureReason`) — portée par la
   * bande elle-même : `lastError` était capturé et lu par PERSONNE. */
  sendFailureReason?: string;
  onRetry?: () => void;
  onDiscard?: () => void;
  /**
   * LE CONTENU EST-IL SEULEMENT LA ? (#6862) — `false` quand la charge ne
   * PORTE PAS le texte : la lecture souveraine de l'administration retient
   * `content`, `translations` et les URL des pieces AU SERVEUR. Le voile
   * offrirait alors un tap qui decouvre une bulle VIDE (loi 4). `true` par
   * defaut : le fil ordinaire recoit le texte, seulement masque a l'affichage.
   * Couvre aussi le CHIFFREMENT, que `protectionOf` ne connait pas — d'ou le
   * `|| !revealable` sur `isProtected` ci-dessous.
   */
  revealable?: boolean;
  /** Saute au message cité (#5566 défaut 10 : le bouton de citation ne faisait rien). */
  /** `pieceId` (#9911) — la pièce que la citation nomme : le saut met sa tuile en évidence. */
  onJumpToMessage: (messageId: string, pieceId?: string) => void;
  /** Ouvre la story citée (#5936) — voir `focal-row.tsx`, même contrat. */
  onOpenStory?: (messageId: string) => void;
  /** Mis en évidence brièvement après un saut de citation. */
  highlighted?: boolean;
  /** FORCÉ par l'hôte quand le chrome de protection a annoncé l'échéance de CE message. */
  expired?: boolean;
  /** L'échéance de CE lecteur, composée par l'hôte — voir `focal-row.tsx`, même contrat (#7454). */
  ephemeralDeadline: EphemeralDeadline;
  /** Consomme une vue unique (D-10, `lib/api/view-once.ts`). */
  onConsumeViewOnce?: ConsumeViewOnceHandler;
  onEphemeralExpired?: (messageId: string) => void;
  /** Horloge injectable — jamais `Date.now()` lu directement. */
  now?: () => number;
  /** L'anneau de story de l'expéditeur — voir `focal-row.tsx`, même contrat (#7528). */
  senderStoryRing?: AuthorStoryRing;
  /**
   * LA COCHE OUVRE LA FICHE (#7352, V4) — câblé sur `Check` (`message-blocks
   * .tsx`), qui n'accepte `onOpen` que sur les DEUX rendus de cette peau
   * (bulle libre / bulle pleine, la coche ne peignant de toute façon que
   * sur `isMine`). `undefined` ⇒ le glyphe reste NU (loi 4). L'hôte
   * réutilise `messageMenu.setDetailFor` (`use-message-menu.ts`), la MÊME
   * fiche que « Plus… » ouvre déjà — jamais une seconde machine d'état.
   */
  onOpenDetail?: (messageId: string) => void;
}) {
  const { message, tail } = place;
  /* Les adresses d'un anonyme restent du texte (#10286) — UNE décision, lue aussi par la rangée plate. */
  const links = linkRenderingOf(message);
  /* EN SÉLECTION, un tap sur la rangée BASCULE la coche de sélection
     (`thread-modes.tsx`, `onRowTap`) : l'accusé y redevient un glyphe NU,
     sinon un seul geste ouvrirait la fiche ET basculerait la sélection. */
  const openDetail =
    onOpenDetail === undefined || selected !== undefined ? undefined : () => onOpenDetail(message.id);
  const nowMs = now();
  /* LA PRÉSENCE VIVANTE DE L'EXPÉDITEUR (#10571) — avant tout retour anticipé. */
  const senderPresence = usePresence(message.sender, { now });
  const freshReactions = useFreshReactions(message.id, reactionEntries(message.reactionSummary));
  const kind = expired ? 'expired' : protectionOf(message, nowMs);
  const isMine = isMineOf(message, viewerId);
  /** L'accusé QUE CETTE PEAU A LE DROIT DE PEINDRE — `null` ⇒ rien
   * (`lib/view/message.ts`, site unique partagé avec `FocalRow`). */
  const checkStatus = checkStatusOf(message, localDelivery);

  if (kind === 'expired') return null;

  /**
   * LA RANGÉE SYSTÈME (#5936) — testée AVANT la protection, comme la
   * rangée plate : `BubbleSystemViews.swift`, capsule CENTRÉE, AUCUNE
   * `.rounded-bubble`, aucun pied.
   */
  const systemRow = systemRowOf(message);
  if (systemRow !== null) {
    return (
      <div data-message={message.id} style={{ marginBottom: tail ? 6 : 2 }}>
        <SystemNotice row={systemRow} timeString={time(message.createdAt)} surface="bubble" callTarget={callNoticeTarget(message, viewerId)} languages={languages} />
      </div>
    );
  }

  /**
   * `deleted` SEUL prend la vue à part, SANS bulle. `burned` REJOINT
   * `veiled` plus bas — c'est exactement `ThemedMessageBubble.swift:305-324`
   * (`.burned where !blurController.isRevealed → BubbleBurnedView`, SINON le
   * contenu standard) : la bulle iOS montre déjà le contenu PENDANT la
   * fenêtre de révélation et ne bascule sur le tombstone qu'une fois la
   * fenêtre éteinte. Router `burned` ici COUPERAIT cette fenêtre à l'instant
   * même où la consommation serveur répond — avant les 5 s payées par le
   * lecteur (D-23 §1.4 point 4).
   */
  if (kind === 'deleted') {
    /* EN QUEUE D'UNE SUITE REÇUE, LE TOMBSTONE GARDE L'IDENTITÉ DE LA SUITE
       (#24664) : la bulle pose l'avatar et le nom sur sa QUEUE, et la
       supprimer les retirait à tous les messages du même auteur. */
    const keepsIdentity = isGrouped && !isMine && tail;
    return (
      <div data-message={message.id} style={{ marginBottom: tail ? 6 : 2 }}>
        <ProtectionNotice kind={kind} surface="bubble" isMine={isMine} />
        {keepsIdentity ? (
          <div data-identity className="flex items-center gap-2 pt-1">
            <BubbleSenderAvatar message={message} photo={participantAvatarOf(message.sender)} presence={senderPresence} storyRing={senderStoryRing} />
            <BubbleSenderName message={message} storyRing={senderStoryRing} />
          </div>
        ) : null}
      </div>
    );
  }

  // Texte ET pistes AUDIO traduites (#5805) — miroir `BubbleContentBuilder
  // .buildAvailableFlags(translations:translatedAudios:)` (`:365-395`) : un
  // vocal traduit SANS traduction texte monte lui aussi la bande de drapeaux,
  // une image dont seul l'`alt` est traduit ne la monte PAS (revue #5805).
  const translatedLanguages = translatedLanguagesOf(message);
  /** `displayLanguage` est une INSERTION au rang 0 (#5814) — UN résolveur
   * (`resolvePrismTranslation`, D-14), jamais un second, et depuis la revue
   * #5805 UNE SEULE composition : `prismFor` (`api/prism.ts`) est le site
   * unique de l'insertion, que ce ternaire recopiait pour la quatrième fois. */
  const preferredLanguages = prismFor({ readerLanguages: languages, displayLanguage });
  const rendered = served({
    preferredLanguages,
    originalLanguage: message.originalLanguage,
    translations: message.translations,
    original: message.content,
  });
  /** LA RÉSOLUTION NATURELLE, SANS `displayLanguage` — voir `focal-row.tsx`,
   * même correction, même raison : `PrismPastille` ne doit pas se démonter
   * en réponse au clic qui vient de le presser. */
  const naturalServed = served({
    preferredLanguages: languages,
    originalLanguage: message.originalLanguage,
    translations: message.translations,
    original: message.content,
  });
  const naturalServedLanguage = servedRowLanguage({
    served: naturalServed,
    preferredLanguages: languages,
    attachments: message.attachments,
    fallbackLanguage: message.originalLanguage,
  });

  /**
   * L'identite ne se montre QUE : en groupe, en reception, et sur la QUEUE
   * d'une suite. Trois conditions, et c'est la troisieme qu'on oublie —
   * l'afficher sur la tete donnerait un fil visuellement juste mais different
   * d'iOS a chaque suite de deux messages.
   */
  const showsIdentity = isGrouped && !isMine && tail;
  const senderPhoto = participantAvatarOf(message.sender);

  // `kind === 'veiled' | 'burned'` toutes deux passent par `ProtectedContent`.
  const sealedEndToEnd = endToEndSealed(message);
  const isProtected = kind !== 'standard' || !revealable || sealedEndToEnd;
  /** LA LANGUE ACTIVE DU PIED (revue #5814, défaut majeur 12) — la langue
   * RÉELLEMENT servie par la rangée, jamais un état local. `servedRowLanguage`
   * (revue #5805) et non `rendered.language` : sur un message MÉDIA-SEUL le
   * texte est vide, donc `rendered.language` vaut l'originale alors que la
   * transcription à l'écran, elle, est traduite — la bande proposait alors
   * la langue DÉJÀ servie, un contrôle sans effet. */
  const activeLanguage = servedRowLanguage({
    served: rendered,
    preferredLanguages,
    attachments: message.attachments,
    fallbackLanguage: message.originalLanguage,
  });
  const footerLanguages = languageBand({
    originalLanguage: message.originalLanguage,
    preferredLanguages: languages,
    translations: translatedLanguages,
    servedLanguage: activeLanguage,
  });

  const reactions = reactionEntries(message.reactionSummary);

  /**
   * LES BADGES DE TÊTE, LE CORPS ET LA STORY CITÉE (#5936) — `badgesOf`
   * porte l'ORDRE complet (l'éphémère et « modifié » restent
   * `EphemeralBadge`/`EditedMark`, chacun à sa place) ; `bodyKindOf` décide
   * sticker → emoji seul → texte ; un sticker ou un emoji seul n'a AUCUNE
   * `.rounded-bubble` (`bareBody`, BSL:998-1011 / `BubbleSticker.swift:9-11`).
   *
   * `ephemeralBadge`/`isEdited` LISENT CETTE SORTIE (revue-correction #5936,
   * défaut majeur 1) — voir le même doc-comment côté `focal-row.tsx`.
   */
  const badges = badgesOf(message);
  const isEdited = editedOf(badges);
  const externalMark = carriesExternalOrigin(message) ? <ExternalOriginMark language={currentInterfaceLanguage()} /> : null;
  const storyCitation = storyCitationOf(message);
  const moodCitation = moodCitationOf(message);
  const sharedPlace = placeOf(message);
  const body = bodyKindOf(message);
  const bareBody = body.kind === 'sticker' || body.kind === 'emoji-only';

  /** LE PIED — la loi (D-23, #5676) : jamais de drapeau en clair sur un message voilé, un seul jeu par suite. */
  const showsBottomLine = mountsBottomLine({
    hasTranslation: translatedLanguages.length > 0,
    isVeiled: isProtected,
    isLastInGroup: carriesGroupFlags(place),
    hasReactions: reactions.length > 0,
  });
  /** Le pied choisit pour la SUITE (#24663) ; sans capacité de langue, aucun contrôle (#6862). */
  const footerPick = onPickLanguage === undefined ? undefined : (onPickGroupLanguage ?? onPickLanguage);

  const receivedBg = 'color-mix(in srgb, var(--accent) var(--ios-bubble-other-opacity), var(--ios-surface))';
  const receivedHairline = 'color-mix(in srgb, var(--accent) var(--ios-bubble-other-hairline-opacity), transparent)';
  const bubbleSkin = isMine
    ? {
        /* L'ENCRE DE MARQUE SE RÉPOSE DANS LA BULLE (#10734) : liens, citation,
           barre de lecture, méta et bande d'échec lisent `--color-ios-on-brand`
           / `--color-meta-mine` ; sur un accent clair (encre noire), ils
           restaient blancs. Sans accent personnel, les jetons de marque. */
        '--color-ios-on-brand': 'var(--bubble-mine-personal-ink, var(--ios-on-brand))',
        '--color-meta-mine': 'var(--bubble-mine-personal-meta, var(--ios-bubble-meta-mine))',
        backgroundColor: 'var(--bubble-mine-personal, var(--color-bubble-mine))',
        color: 'var(--color-ios-on-brand)',
        '--color-karaoke-ink': 'var(--color-ios-on-brand)',
        '--audio-capsule-tint': 'currentColor',
      }
    : { backgroundColor: receivedBg, border: `1px solid ${receivedHairline}`, color: 'var(--color-ios-ink)' };

  /* La story citée REMPLACE la citation ordinaire — « une scène ne tient pas
     dans une bulle » : elle vit HORS de la boîte (voir plus bas, juste sous
     les badges), donc ni l'une ni l'autre ici. */
  const quoteBlock =
    moodCitation !== null ? (
      <MoodQuote citation={moodCitation} isMine={isMine} language={currentInterfaceLanguage()} now={new Date(nowMs)} />
    ) : storyCitation === null && message.replyTo ? (
      <Quote
        quote={message.replyTo}
        isMine={isMine}
        languages={languages}
        onJump={() => onJumpToMessage(message.replyTo!.id, quotedPieceIdOf(message.replyTo!))}
        citingId={message.id}
        now={new Date(nowMs)}
      />
    ) : null;

  const contentBlock = (
    <>
      {/* UN CORPS NU EN RÉPONSE (#10628, `BubbleStandardLayout+EmojiReply
          .swift`) : seule la carte citée garde la peau de la bulle, en petit
          — sa peau « mine » est écrite pour le fond indigo et deviendrait du
          blanc sur blanc sans lui —, l'emoji ou le sticker se pose dessous,
          en grand et sans boîte. */}
      {bareBody && quoteBlock !== null ? (
        <div className="rounded-bubble mb-1 w-fit max-w-full px-3.5 py-2.5" style={bubbleSkin}>
          {quoteBlock}
        </div>
      ) : (
        quoteBlock
      )}
      {/* « MODIFIÉ » — INLINE dans le corps, entre la citation et le texte
          (#5936, `BubbleStandardLayout.swift:1064-1066`). `EditedMark` porte
          déjà `aria-hidden` (revue-correction #5936, défaut majeur 8) : le
          mot est dans `rowLabel`, il ne se prononce pas une seconde fois. */}
      {isEdited ? <EditedMark onBrandBubble={isMine && !bareBody} byModerator={editedByModeratorOf(badges)} /> : null}
      {message.attachments && body.kind !== 'sticker' ? (
        <Attachments
          attachments={message.attachments}
          languages={languages}
          fallbackLanguage={message.originalLanguage}
          carrier={mediaCarrierOf({ message, caption: rendered, senderAvatarUrl: senderPhoto })}
          mediaFrame="box"
          isMine={isMine}
          message={message}
          {...(displayLanguage !== undefined ? { displayLanguage } : {})}
        />
      ) : null}
      {/* Le lieu est HÉBERGÉ dans la boîte (`BubbleContentBuilder.swift:134-137`). */}
      {sharedPlace !== null ? <LocationCard place={sharedPlace} accent="var(--accent)" language={currentInterfaceLanguage()} /> : null}

      {body.kind === 'sticker' ? (
        <StickerArtwork sticker={body.sticker} picture={body.picture} side={BUBBLE_STICKER_SIDE} senderName={message.sender?.displayName} fusion={place.fusion} />
      ) : body.kind === 'emoji-only' ? (
        <EmojiOnly text={body.text} fontSize={body.fontSize} />
      ) : rendered.text ? (
        /* Le contenu AFFICHE est deja la traduction preferee, rendu
           exactement comme du contenu natif — ni encadre, ni italique, ni
           annonce. C'est le Prisme : la traduction ne se signale que par
           la pastille du pied. `lang` porte la langue REELLEMENT servie,
           pour que la synthese vocale la prononce juste.

           ET C'EST CE TEXTE-LÀ QUI S'ENRICHIT (#7032) — le SERVI, jamais
           l'original : le lecteur clique ce qu'il lit. `validatedMentions`
           est le jeu que la passerelle a résolu (`messages-reads.ts`,
           `messageNewPayload.ts`), en minuscules ; `undefined` ⇒ le serveur ne
           s'est pas prononcé et tout handle est un lien.

           `hashtags` reste à son défaut FAUX : les hashtags n'existent que
           pour les publications (aucune jointure message ↔ hashtag dans le
           schéma), et un `#mot` cliquable ici ouvrirait un écran que rien ne
           peut remplir. `linkColor` suit la bulle — la teinte de marque ne se
           lit pas sur l'indigo d'un message envoyé. */
        /* `plainTextHidden` — LE MASQUE DE #7032, QUI N'AVAIT JAMAIS ÉTÉ
            PORTÉ SUR CETTE PEAU (trouvé en jouant #7142 sur les DEUX peaux).

            Le texte servi est DÉJÀ dans `aria-label={rowLabel}`
            (`composeMessageLabel`, `thread-modes.tsx`) — pour TOUT message, pas
            seulement un protégé. Sans ce masque, l'arbre d'accessibilité le
            porte DEUX fois : c'est le défaut majeur 1/4 de la revue #5935,
            corrigé en #7032 sur `focal-row.tsx` et resté entier ici.

            Mesuré avant d'être posé, sur un message ORDINAIRE :

              focal   : libellé = texte | DOM expose le texte = false
              bubbles : libellé = texte | DOM expose le texte = TRUE

            Ce lot devait le corriger : #7142 exige que le texte d'une rangée
            révélée soit prononcé par le libellé OU par le DOM, « jamais les
            deux, jamais aucun ». Alimenter la phase sans poser ce masque
            aurait rendu ce critère VRAI sur Focal et FAUX sur Bulles — et la
            divergence entre les deux peaux est elle-même un défaut (dimension
            6 : même geste, même effet).

            Seuls les segments NON interactifs sont masqués : `aria-hidden` sur
            le paragraphe entier rendrait chaque mention focusable ET invisible
            (violation `aria-hidden-focus`, pire qu'un texte nu). Les liens
            restent atteignables, nommés et au clavier. */
        /* LA CARTE REMPLACE SON LIEN (#21307) — l'adresse qu'elle représente quitte le texte lu. */
        <MessageEmbeddedLinkText original={message.content} served={rendered.text} trackingLinks={message.trackingLinks} enabled={links !== 'plain'}>
          {(text) => (
            <LongMessageText
              messageId={threadRowKeyOf(message)}
              text={text}
              lang={rendered.language}
              className="text-bubble leading-[1.35] whitespace-pre-wrap"
              style={messageTextScaleStyle(message.effectFlags)}
              mentions={message.validatedMentions}
              trackingLinks={message.trackingLinks}
              links={links}
              linkColor={isMine ? 'var(--color-ios-on-brand)' : 'var(--accent, var(--color-ios-brand))'}
              toggleColor={isMine ? 'var(--color-ios-on-brand)' : 'var(--color-ios-ink)'}
              plainTextHidden
            />
          )}
        </MessageEmbeddedLinkText>
      ) : null}
      {/* La carte d'un lien — conversation (#8099) ou contenu (#19334) —, SOUS
          le texte comme iOS (`BubbleLinkEmbed.swift`). */}
      {bareBody || links === 'plain' ? null : <MessageLinkCards text={message.content} trackingLinks={message.trackingLinks} messageId={message.id} chosenLanguage={displayLanguage} />}
      {/* Le sondage (#12639) : ses options SOUS la question, qui est le texte du message. */}
      <PollSlot message={message} question={rendered} />
    </>
  );

  const protectedContentBlock = isProtected ? (
    <ProtectedContent
      messageId={message.id}
      kind={kind}
      isViewOnce={message.isViewOnce}
      isBlurred={message.isBlurred === true}
      contentLength={message.content.length}
      attachments={message.attachments}
      surface="bubble"
      isMine={isMine}
      revealable={revealable}
      endToEnd={sealedEndToEnd}
      onConsumeViewOnce={onConsumeViewOnce}
      media={{
        frame: 'box',
        languages,
        fallbackLanguage: message.originalLanguage,
        carrier: mediaCarrierOf({ message, caption: rendered, senderAvatarUrl: senderPhoto }),
        isMine,
        ...(displayLanguage !== undefined ? { displayLanguage } : {}),
      }}
      now={now}
    >
      {contentBlock}
    </ProtectedContent>
  ) : (
    contentBlock
  );

  return (
    <div
      data-message={message.id}
      /* PAS d'`aria-selected` ICI (revue #5814) — invalide sur un `div` sans
         rôle, et doublé par l'hôte. L'état vit sur la COCHE (`role="checkbox"`
         + `aria-checked`), qui est aussi le chemin CLAVIER. */
      className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
      /* L'espacement vertical DEPEND de la place dans le groupe : 6 px en
         queue, 2 px au milieu. C'est ce qui fait lire une suite comme un
         bloc plutot que comme des messages independants. */
      style={{ marginBottom: tail ? 6 : 2 }}
    >
      <div
        className="thread-bubble-measure relative max-w-[70%] min-w-0"
        style={{ marginInlineStart: isMine ? 50 : 0, marginInlineEnd: isMine ? 0 : 50 }}
      >
        {/* LA COCHE DE SÉLECTION (#5814, question 5) — DANS la gouttière de
            50 px que `marginInlineStart/End` réserve juste au-dessus, jamais
            en dehors (revue #5814 : la première écriture la posait « du côté
            opposé à l'espace réservé », c'est-à-dire en DÉBORD du fil, là où
            rien ne garantit qu'elle tienne à l'écran). Pour un message ENVOYÉ
            la gouttière est à gauche (`marginInlineStart: 50`), pour un
            message REÇU elle est à droite (`marginInlineEnd: 50`).
            `role="checkbox"` réel : un contrôle qui a un effet, atteignable au
            clavier, dont l'état est LU par un lecteur d'écran. */}
        {selected !== undefined ? (
          <button
            type="button"
            role="checkbox"
            aria-checked={selected}
            onClick={(event) => {
              event.stopPropagation();
              onToggleSelect?.(message.id);
            }}
            className="absolute z-[1] grid place-items-center"
            style={{ top: -2, [isMine ? 'left' : 'right']: -46, width: 44, minHeight: 44 }}
          >
            <span
              aria-hidden
              className="grid place-items-center rounded-full"
              style={{
                width: 20,
                height: 20,
                border: `1.5px solid ${selected ? 'var(--accent)' : 'var(--color-ios-ink-3)'}`,
                backgroundColor: selected ? 'var(--accent)' : 'transparent',
                color: 'var(--color-ios-on-brand)',
                fontSize: 11,
              }}
            >
              {selected ? '✓' : null}
            </span>
            <span className="offscreen">{translate(currentInterfaceLanguage(), 'thread.select.message')}</span>
          </button>
        ) : null}
        {/* LES BADGES DE TÊTE (#5936) — AU-DESSUS de la bulle, HORS du fond
            coloré, alignés du côté de la bulle (`BubbleStandardLayout
            .swift:522-541`). */}
        <div className={`flex items-center gap-1.5 ${isMine ? 'justify-end' : 'justify-start'}`}>
          <Badges badges={badges} />
        </div>

        {/* LE CHROME DE PROTECTION — AU-DESSUS de la bulle, HORS du fond
            coloré (`BubbleStandardLayout.swift:543-550`), aligné du côté de la
            bulle. LE MÊME composant que la rangée plate (#7454) : décompte de
            l'éphémère et désignation de la vue unique, une seule écriture. */}
        <ProtectionChrome
          deadline={ephemeralDeadline}
          align={isMine ? 'end' : 'start'}
          {...(onEphemeralExpired === undefined ? {} : { onExpired: () => onEphemeralExpired(message.id) })}
        />

        {/* LA STORY CITÉE — HORS de la boîte colorée (« une scène ne tient
            pas dans une bulle », `BubbleStandardLayout.swift:557-565`). */}
        {storyCitation !== null ? (
          <div className={`mb-1 flex ${isMine ? 'justify-end' : 'justify-start'}`}>
            <StoryCitationCard
              citation={storyCitation}
              accent="var(--accent)"
              language={currentInterfaceLanguage()}
              now={new Date(nowMs)}
              {...(onOpenStory === undefined ? {} : { onOpen: onOpenStory })}
            />
          </div>
        ) : null}

        {bareBody ? (
          /* UN STICKER OU UN EMOJI SEUL N'A NI FOND, NI COIN, NI BORDURE
             (#5936, `BubbleSticker.swift:9-11`, `BubbleStandardLayout
             .swift:998-1011` pour l'emoji) : le pied compact (heure +
             accusé) se pose À CÔTÉ de l'artwork, jamais dans une boîte.
             LA BANDE DE REPRISE — HORS voile (D-23) — n'a ICI aucun fond
             indigo à côté duquel se lire : `textColor` reste l'erreur, comme
             la rangée plate (`focal-row.tsx`), jamais le blanc réservé à la
             boîte colorée. */
          <>
            {localDelivery === 'failed' ? (
              <FailedSendBand
                {...(sendFailureReason === undefined ? {} : { reason: sendFailureReason })}
                {...(onRetry === undefined ? {} : { onRetry })}
                {...(onDiscard === undefined ? {} : { onDiscard })}
                textColor="var(--color-error)"
              />
            ) : null}
            <div className={`flex items-end gap-1.5 ${isMine ? 'justify-end' : 'justify-start'}`}>
              <div className={`flex min-w-0 flex-col ${isMine ? 'items-end' : 'items-start'}`}>{protectedContentBlock}</div>
              <div
                className="flex items-center gap-1 pb-0.5"
                /* LA MÉTA NEUTRE, QUEL QUE SOIT L'EXPÉDITEUR — `BubbleFooter
                   .compactMetaColor` (`:62-66`) le dit mot pour mot : « le
                   compact footer s'affiche TOUJOURS hors d'une bulle
                   (free-floating emoji), donc on n'a pas de fond brand à
                   contraster ». `--color-meta-mine` vaut `white 70%` (dérivée
                   de `BubbleFooter.swift:283`, `ios.css:99`) : posée ICI, sur
                   le fond de conversation d'un schéma CLAIR, elle rendait
                   l'heure d'un emoji ou d'un sticker ENVOYÉ illisible —
                   mesuré 1,3:1 (revue-correction #5936). */
                style={{ color: 'var(--color-meta)' }}
              >
                {externalMark}
                <time
                  className="text-time font-medium tabular-nums"
                  dateTime={new Date(message.createdAt).toISOString()}
                >
                  {time(message.createdAt)}
                </time>
                {checkStatus === null ? null : (
                  <Check
                    status={checkStatus}
                    isMine={isMine}
                    {...(sendStartedAt === undefined ? {} : { sendStartedAt })}
                    {...(sendProgressKey === undefined ? {} : { progressKey: sendProgressKey })}
                    {...(openDetail === undefined ? {} : { onOpen: openDetail })}
                  />
                )}
              </div>
            </div>
          </>
        ) : (
          <div
            data-effects-surface
            {...(highlighted ? { 'data-highlighted': '' } : {})}
            className="relative rounded-bubble px-3.5 py-2.5"
            style={bubbleSkin}
          >
            {/*
              LA BANDE DE REPRISE EST **DANS** LA BULLE, pas sous le fil —
              c'est le parti d'iOS : un bandeau global dirait « un envoi a
              échoué » sans dire LEQUEL. HORS VOILE (D-23) : un échec se voit
              même sur un message protégé.
            */}
            {localDelivery === 'failed' ? (
              <FailedSendBand
                {...(sendFailureReason === undefined ? {} : { reason: sendFailureReason })}
                {...(onRetry === undefined ? {} : { onRetry })}
                {...(onDiscard === undefined ? {} : { onDiscard })}
                textColor={isMine ? 'var(--color-ios-on-brand)' : 'var(--color-error)'}
              />
            ) : null}

            {protectedContentBlock}

            <div
              className={`flex items-start gap-2 ${showsIdentity ? 'pt-2' : 'pt-1'}`}
              style={{ color: isMine ? 'var(--color-meta-mine)' : 'var(--color-meta)' }}
            >
              {showsIdentity ? <BubbleSenderAvatar message={message} photo={senderPhoto} presence={senderPresence} storyRing={senderStoryRing} /> : null}
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                {showsIdentity ? <BubbleSenderName message={message} storyRing={senderStoryRing} /> : null}
                <div className="flex items-center gap-1">
                  {/* PrismPastille/Flags N'APPARAISSENT QUE quand la loi du pied
                      l'autorise (D-23, critère c) — la bulle IGNORAIT cette loi
                      avant ce lot et rendait ces contrôles sur CHAQUE message,
                      voilé compris (`bulle.md` § 9 écart 5). */}
                  {showsBottomLine ? (
                    <>
                      {/* SANS CAPACITÉ DE LANGUE, AUCUN CONTRÔLE DE LANGUE
                          (#6862) — `onPickLanguage?.(…)` rendait ces deux
                          boutons INERTES chez l'hôte qui ne la porte pas
                          (l'administration) : cliquer ne changeait pas le
                          texte lu. La pastille RESTE, en indicateur muet ; les
                          drapeaux, eux, ne sont qu'un contrôle. */}
                      {/* LES DRAPEAUX DISENT DÉJÀ LA TRADUCTION (#7599, miroir iOS #7603) —
                          la pastille 🌐 ne se pose que s'il n'y a aucun drapeau. */}
                      {footerPick === undefined || footerLanguages.length === 0 ? (
                        <PrismPastille
                    language={currentInterfaceLanguage()}
                    subject="message"
                          servedLanguage={naturalServedLanguage}
                          originalLanguage={message.originalLanguage}
                          active={activeLanguage}
                          {...(footerPick === undefined
                            ? {}
                            : { onToggle: () => footerPick(message.originalLanguage) })}
                        />
                      ) : null}
                      {footerPick === undefined ? null : (
                        <Flags languages={footerLanguages} active={activeLanguage} onPick={footerPick} />
                      )}
                    </>
                  ) : null}
                  <span className="flex-1" />
                  {externalMark}
                  <time
                    className="text-time font-medium tabular-nums"
                    dateTime={new Date(message.createdAt).toISOString()}
                  >
                    {time(message.createdAt)}
                  </time>
                  {/* `checkStatusOf` et non `deliveryOf` (revue-correction #5813) :
                      `null` sur un envoi ÉCHOUÉ, dont la bande dit déjà « Non
                      envoyé ». Peindre là la coche « envoyé » (ce que
                      `deliveredCount: 0` produit) contredirait la bande à dix
                      pixels de distance, `title` compris. */}
                  {checkStatus === null ? null : (
                    <Check
                      status={checkStatus}
                      isMine={isMine}
                      onFill
                      {...(sendStartedAt === undefined ? {} : { sendStartedAt })}
                      {...(sendProgressKey === undefined ? {} : { progressKey: sendProgressKey })}
                      {...(openDetail === undefined ? {} : { onOpen: openDetail })}
                    />
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {reactions.length > 0 ? (
          /* Les reactions se posent en DEBORD du coin bas, du cote OPPOSE au
             bord d'ecran : a moitie sous la bulle, a moitie dehors. Les
             centrer sous la bulle les ferait passer pour un contenu. */
          <div
            className={`absolute flex gap-1 ${isMine ? 'left-0 -translate-x-1' : 'right-0 translate-x-1'}`}
            style={{ bottom: -8 }}
          >
            {reactions.map(([glyph, count]) => {
              const mine = myReactions?.includes(glyph) ?? false;
              return (
                <ReactionChip
                  key={glyph}
                  glyph={glyph}
                  count={count}
                  mine={mine}
                  impact={freshReactions.get(glyph)}
                  {...(onReact === undefined ? {} : { onToggle: () => onReact(glyph), reactorsFor: message.id })}
                />
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}

type SenderIdentityProps = {
  readonly message: Message;
  readonly storyRing: AuthorStoryRing | undefined;
};

/** L'AVATAR DE LA SUITE — celui de la bulle de queue, et du tombstone qui la remplace (#24664). */
function BubbleSenderAvatar({ message, storyRing, photo, presence }: SenderIdentityProps & { readonly photo: string | undefined; readonly presence: ReturnType<typeof usePresence> }) {
  return (
    <AuthorAvatar
      authorId={hereKeyOf(message.sender)}
      sender={message.sender}
      participant={{ id: message.senderId, name: message.sender?.displayName ?? '' }}
      initials={initialsOf(message.sender?.displayName ?? '')}
      color="var(--accent)"
      size={32}
      name={message.sender?.displayName ?? ''}
      /* L'IDENTITÉ MÈNE AU PROFIL (#7241). Le pseudo vit sous
         `sender.user.username`, JAMAIS à la racine du participant
         (`packages/shared/types/participant.ts:113`) — le socket le
         sert imbriqué, la liste REST à la racine, repliée par
         `withSenderAccount` (#7991). Absent (participant anonyme), l'avatar
         reste muet plutôt que d'ouvrir `/u/`. */
      {...(typeof message.sender?.user?.username === 'string' && message.sender.user.username !== ''
        ? { profileUsername: message.sender.user.username }
        : {})}
      {...(storyRing === undefined ? {} : { storyRing })}
      /* LA PHOTO DE L'EXPÉDITEUR (#6975), par la MÊME loi que la
         rangée plate — les deux tenues du même message ne peuvent
         pas servir deux visages différents. */
      {...(photo === undefined ? {} : { src: photo })}
      /* L'horloge INJECTABLE de cette bulle (prop `now`) est celle
         que `usePresence` reçoit : la loi 1/3/5 se mesure sans
         dépendre de l'horloge réelle (revue #5935). */
      presence={presence}
    />
  );
}

/** LE NOM MÈNE OÙ L'AVATAR MÈNE (#7241) — même loi (`identityTarget`), jamais une
 * seconde décision. Sans pseudo, `PersonName` rend exactement le `<span>` qu'il remplace. */
function BubbleSenderName({ message, storyRing }: SenderIdentityProps) {
  return (
    <PersonName
      name={message.sender?.displayName ?? ''}
      username={message.sender?.user?.username}
      participantId={message.senderId}
      {...(storyRing === undefined ? {} : { storyRing })}
      className="text-title font-semibold"
      style={{ color: 'var(--color-ios-ink)' }}
    />
  );
}

