import { quotedPieceIdOf } from '@/lib/view/quoted-preview';
import { memo, useRef } from 'react';

import type { EphemeralDeadline } from '@meeshy/shared/utils/ephemeral-deadline';

import { checkStatusOf, isMineOf, servedRowLanguage } from '@/lib/view/message';
import type { LocalDelivery } from '@/lib/view/message';
import type { AuthorStoryRing } from '@/lib/view/author-story-ring';
import type { FlagMotionKind } from '@/lib/view/flag-handoff';
import { badgesOf, editedByModeratorOf, editedOf, systemRowOf } from '@/lib/view/message-badges';
import { bodyKindOf, moodCitationOf, placeOf, storyCitationOf } from '@/lib/view/message-body';
import { initialsOf } from '@/lib/view/conversation';
import { focalSenderOf } from '@/lib/view/focal-sender';
import { usePresence } from '@/lib/view/use-presence';
import { threadRowKeyOf } from '@/lib/view/use-arrival-motion';
import { prismFor, served } from '@/lib/api/prism';
import type { ConsumeViewOnceHandler } from '@/lib/api/view-once';
import { mediaCarrierOf } from '@/lib/view/media';
import { carriesGroupFlags, type PlacedMessage } from '@/lib/grouping';
import { endToEndSealed } from '@/lib/view/end-to-end-sealed';
import { time } from '@/lib/grouping';
import type { FlatRowMode } from '@/lib/reading-mode/decision';
import { mountsBottomLine } from '@/lib/reading-mode/meta';
import { protectionOf } from '@/lib/reading-mode/protection';
import {
  AVATAR_FRAME,
  AVATAR_INSET,
  AVATAR_SIZE,
  META_TEXT_OPACITY,
  ROW_PADDING_HORIZONTAL,
  STICKER_SIDE,
  TEXT_INDENT,
  rowBlockPaddingOf,
  rowRhythmOf,
} from '@/lib/reading-mode/metrics';
import { useFocusFrame } from '@/lib/view/use-focus-frame';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

import { hereKeyOf } from '@/lib/view/use-conversation-viewing';
import { authorLanguageChip } from '@/lib/view/author-language-chip';
import '@/styles/conversation-look.css';
import { AuthorAvatar } from './author-avatar';
import { PersonName } from './person-name';
import { Attachments } from './attachment-blocks';
import { FocusCard, FocusIdentity, FocusStamp, FocusStrip } from './focal-focus-overlays';
import { FocalBottomLine } from './focal-bottom-line';
import { FocalDeletedRow } from './focal-deleted-row';
import { GlyphSvg } from './glyph';
import { THREAD_IDENTITY_GLYPHS } from './glyphs-thread-identity';
import { EmojiOnly, LocationCard, MoodQuote, StickerArtwork, StoryCitationCard } from './message-body-blocks';
import { PollSlot } from './poll-slot';
import { ProtectedContent } from './protected-content';
import { ProtectionChrome } from './protection-chrome';
import { LongMessageText } from './long-message-text';
import { MessageEmbeddedLinkText, MessageLinkCards } from './message-link-cards';
import { SystemNotice } from './system-notice';
import { linkRenderingOf } from '@/lib/view/sender-links';
import { callNoticeTarget } from '@/lib/calls/call-notice';
import { Badges, Check, EditedMark, ExternalOriginMark, Quote, reactionEntries, RowQuote } from './message-blocks';
import { carriesExternalOrigin } from '@/lib/view/content-origin';
import { messageTextScaleStyle } from '@/lib/view/message-text-scale';
import { sameDeadline } from '@/lib/view/ephemeral-reception';
import { countRender } from '@/lib/view/render-counts';
import { FailedSendBand } from './failed-send-band';
import { OwnRowRail } from './own-row-rail';
import { useMessageTranslation } from './message-translation-mark';

const defaultNow = (): number => Date.now();

export type FocalRowProps = {
  mode: FlatRowMode;
  /** Une conversation de GROUPE (#10004) : le nom d'un autre auteur y prend SA teinte. */
  group?: boolean;
  place: PlacedMessage;
  languages: readonly string[];
  viewerId: string;
  /** Traduire (#5814) — une langue IMPOSÉE au rang 0 du Prisme, `undefined`
   * ⇒ la résolution ordinaire (`languages`) décide seule. UN résolveur,
   * `resolvePrismTranslation` (D-14) : jamais une seconde loi. */
  displayLanguage?: string;
  /** Le passage des drapeaux de la suite (#25180, `lib/view/flag-handoff.ts`). */
  flagMotion?: FlagMotionKind;
  /** Les emojis que CE lecteur a posés sur CE message (`reaction-store.ts`)
   * — marque `ReactionChip mine` (#5814, T12). */
  myReactions?: readonly string[];
  /** Bascule MA réaction en tapant une capsule — la mienne se retire (#5865),
   * celle d'autrui pose la même (#10583). `undefined` ⇒ `<span>` inerte (loi 4). */
  /** Reçoit l'id du message, comme `onOpenDetail` : la même référence sert à toutes les rangées, sinon `memo` ne retient rien (#5789). */
  onReact?: (messageId: string, emoji: string) => void;
  /**
   * OUVRE LA FICHE DU MESSAGE (#8536) — le MÊME panneau que « Plus… » au menu
   * du message (`useMessageMenu.setDetailFor`). Le tampon de l'ÉLU le porte :
   * « quand je touche la date : ça n'ouvre pas les détails du message ».
   * `undefined` ⇒ le tampon reste une heure lisible, sans geste (loi 4).
   */
  onOpenDetail?: (messageId: string) => void;
  /** Mode sélection ACTIF (`undefined` hors sélection) — `false` = rangée
   * non cochée, `true` = cochée (#5814, question 5). */
  selected?: boolean;
  /** VA AVEC `selected` — sans elle, la coche serait un contrôle INERTE
   * (loi 4). Prend l'id plutôt qu'une fermeture par rangée : une référence
   * STABLE (`useCallback` chez l'hôte) est ce qui laisse `memo` faire son
   * travail quand cinquante rangées sont montées. */
  onToggleSelect?: (messageId: string) => void;
  /** L'opinion de CE client sur l'envoi, tant que le transport n'a pas tranché. */
  localDelivery?: LocalDelivery;
  /** Epoch ms du début de la tentative en cours — l'horloge des 200 ms
   * (§5 étape 9 de la spécification #5813), transmise à la fois à la
   * colonne méta ordinaire et à `FocusStamp` (rangée élue). */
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
  /** Saute au message cité (défaut #5566 défaut 10 : le bouton ne faisait rien). */
  /** `pieceId` (#9911) — la pièce que la citation nomme : le saut met sa tuile en évidence. */
  onJumpToMessage: (messageId: string, pieceId?: string) => void;
  /**
   * Ouvre la story citée (#5936) — `undefined` ⇒ la carte se rend quand même
   * (« la citation qui subsiste »), mais AUCUN geste ne s'arme (loi 4,
   * `StoryCitationCard`) : aucune route story n'existe encore côté hôte.
   */
  onOpenStory?: (messageId: string) => void;
  /** Mis en évidence brièvement après un saut de citation. */
  highlighted?: boolean;
  /** Élue par la scène du fil (`reading-mode/scene.ts`) — Focal seul, jamais Script. */
  elected?: boolean;
  /**
   * FORCÉ par l'hôte (`thread.tsx`, état `expiredIds`) quand
   * `EphemeralBadge.onExpired` s'est déclenché pour CE message — jamais un
   * `setInterval` posé ici : une seconde horloge dans cette rangée est le
   * défaut que D-23 interdit (« écrire une seconde horloge de révélation
   * dans une peau »).
   */
  expired?: boolean;
  /**
   * L'ÉCHÉANCE DE CE LECTEUR (#7454) — composée par l'HÔTE
   * (`thread-modes.tsx`, `resolveEphemeralDeadline`) et jamais recalculée ici :
   * la règle est partagée (`@meeshy/shared/utils/ephemeral-deadline`) et la
   * RÉCEPTION locale qui l'alimente est un état du client, hors de cette
   * rangée. OBLIGATOIRE : c'est ce qui rend impossible de monter une peau de
   * message sans décider ce qu'elle fait d'un éphémère.
   */
  ephemeralDeadline: EphemeralDeadline;
  /** Consomme une vue unique (D-10, `lib/api/view-once.ts`) ; `undefined` en environnement sans réseau. */
  onConsumeViewOnce?: ConsumeViewOnceHandler;
  onEphemeralExpired?: (messageId: string) => void;
  /** Horloge injectable — jamais `Date.now()` lu directement (déterminisme des témoins). */
  now?: () => number;
  /**
   * L'ANNEAU DE STORY DE L'EXPÉDITEUR (#7528) — lu par l'HÔTE dans le corpus
   * du plateau. Présent, l'avatar ET le nom ouvrent sa story ; absent, son
   * profil (`identityTarget`).
   */
  senderStoryRing?: AuthorStoryRing;
};

/**
 * LA RANGÉE PLATE DU FIL (Focal / Script) — miroir de `FocalRow.swift`
 * (`apps/ios/Meeshy/Features/Focal/Row/`, §1.5 de la spécification #5566).
 * « Pastille 22, "Pseudo · HH:mm" en tête de groupe, texte 15 pleine largeur
 * au retrait 41, méta discrète, AUCUNE bulle. »
 *
 * DEUX ÉCARTS avec la BULLE (`bubble.tsx`), et c'est le point : cette rangée
 * n'a NI fond, NI rayon, NI alignement gauche/droite — c'est un LOG à colonne
 * unique. Et l'identité vit en TÊTE de groupe (`head`), pas en pied
 * (`tail`) : c'est l'INVERSE de la bulle, la remarque explicite du contrat
 * iOS (« attention : c'est l'inverse de la bulle »).
 *
 * `mode` EST la densité de la rangée (#25144, décision porteur du 2026-12-20 :
 * « Script = lecture dense, Focal = lecture aérée »). `script` et `focal`
 * partagent CETTE disposition, mais pas son RYTHME VERTICAL : la rangée LIT
 * `rowRhythmOf(mode)` (`reading-mode/metrics.ts`, colonne web de la loi
 * `packages/shared/utils/row-rhythm.ts`) pour sa marge haute et basse
 * (`paddingVertical`), pour la respiration que `groupTopPadding` ajoute en TÊTE
 * de suite, pour l'écart entre l'identité et le contenu, et pour l'air que garde
 * la ligne de drapeaux (`flagLineTuck`). L'ancienne note — « input.density n'est
 * PAS lu » — décrivait un fil resserré servi aux deux lectures. La
 * PERSPECTIVE au défilement (`reading-mode/scene.ts`, appliquée par l'hôte en
 * mode `focal` seul, HORS de cette rangée — même partition qu'iOS, où le pass de
 * perspective vit dans `MessageListViewController`, pas `FocalRow`) mesure les
 * boîtes RENDUES des rangées : elle suit donc le rythme sans le lire.
 * `data-reading-mode` reste posé pour que le gate visuel et un lecteur
 * d'écran puissent DIRE dans quel mode ils sont.
 *
 * DEUX COLONNES (#5135, directive porteur 2026-09-04, correction de revue
 * #5566 défauts 6/7) : le contenu à gauche, l'heure et l'accusé de réception
 * dans une colonne MÉTA à droite, alignée sur la DERNIÈRE ligne du contenu —
 * miroir de `FocalRow.swift:165-183` (`HStack(alignment:.bottom)`). Cette
 * colonne se monte sur CHAQUE rangée (jamais seulement la tête de groupe) :
 * une rangée de continuation SANS heure était le défaut mesuré (#5566
 * défaut 6) — la tête de groupe ne porte plus que l'IDENTITÉ.
 *
 * L'ÉLECTION (#5648) — Focal se distingue désormais de Script par l'ÉLECTION
 * d'une rangée au défilement soutenu (carte teintée, chip d'identité
 * agrandi, tampon de date), plus par la courbe continue qu'iOS a retirée
 * (retirée du web avec elle). `elected` est la SEULE donnée que
 * l'hôte fait traverser React à ce sujet (`reading-mode/scene.ts`) : quand
 * elle bascule, l'en-tête d'identité et la colonne méta s'effacent
 * (`FocalRow.swift:182, :269, :317-322`), la ligne basse ordinaire cède la
 * place à `FocusStrip`/`FocusStamp` (`focal-focus-overlays.tsx`) — DEUX
 * rangées re-rendent par changement d'élection (l'ancienne élue, la
 * nouvelle), jamais toutes. `memo` en bas de fichier tient cette promesse :
 * une rangée dont AUCUNE prop ne change ne re-rend jamais, y compris
 * pendant la scène du fil.
 *
 * LA PROTECTION (D-23, #5676) — le dispatch par `kind`
 * (`protectionOf(message, now)`) : `deleted` SEUL rend un TOMBSTONE PLAT
 * (`FocalDeletedRow`, aucune colonne méta, l'identité seulement en TÊTE de
 * suite, #24664 — `FocalRow.swift:66-67 systemBody`) ; `expired` ne rend RIEN
 * (`EmptyView`, `FocalRow.swift:63-73`) ; `veiled` ET `burned` gardent la
 * grille ENTIÈRE (identité et méta restent lisibles,
 * `FocalProtectedContent.swift:18-19`) et enveloppent SEULEMENT
 * citation/pièces-jointes/texte/panneau secondaire dans
 * `<ProtectedContent surface="row">` — jamais la bande de reprise d'un
 * envoi échoué (`FocalRow.swift:224-238` reste HORS voile, un échec se voit
 * même sur un message protégé). `burned` REJOINT `veiled` — et c'est un ÉCART
 * ASSUMÉ avec `FocalRow.swift:66` (qui bascule `systemBody` dès que
 * `kind === .burned`) : le web garde le comportement de la BULLE, « contenu
 * visible pendant la fenêtre, tombstone après » (D-23 §1.4 point 4, question
 * 3 — un défaut suspecté de la CIBLE, à ouvrir en issue iOS). `standard` n'appelle même pas
 * `ProtectedContent` (« plan vide ⇒ vue intacte »).
 */
export const FocalRow = memo(function FocalRow({
  mode,
  place,
  languages,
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
  senderStoryRing,
  highlighted = false,
  elected = false,
  expired = false,
  ephemeralDeadline,
  onConsumeViewOnce,
  onEphemeralExpired,
  now = defaultNow,
  displayLanguage,
  flagMotion,
  myReactions,
  onReact,
  onOpenDetail,
  selected,
  onToggleSelect,
  group = false,
}: FocalRowProps) {
  countRender(`row:${place.message.id}`);
  const { message, head } = place;
  const rhythm = rowRhythmOf(mode);
  const nowMs = now();
  /* LA PRÉSENCE VIVANTE DE L'EXPÉDITEUR (#10571) — avant tout retour anticipé. */
  const senderPresence = usePresence(message.sender, { now });
  const kind = expired ? 'expired' : protectionOf(message, nowMs);
  const isMine = isMineOf(message, viewerId);
  /* Élue, la bande qui la remplace vise UN message : le sien. */
  const ownTranslation = useMessageTranslation({ message, chosen: displayLanguage, languages, isProtected: kind !== 'standard', about: elected ? undefined : place.flagAbout });

  /** LA LOUPE ET SON CADRE (#6586/#6588, #8506) — avant tout retour anticipé
   * (règle des Hooks) : un message expiré/système/supprimé n'est jamais élu,
   * la rangée n'y grandit donc jamais, mais le hook doit tourner sur CHAQUE
   * rendu. */
  const rowRef = useRef<HTMLDivElement>(null);
  useFocusFrame(rowRef, elected);

  // `expired` — EmptyView : rien à rendre, mais l'ANCRE structurelle reste
  // (`data-message`) pour que les gates puissent constater l'absence.
  if (kind === 'expired') {
    return <div data-reading-mode={mode} data-message={message.id} data-protected="expired" />;
  }

  /**
   * LA RANGÉE SYSTÈME (#5936) — testée AVANT la protection (« un message
   * système est système AVANT d'être supprimé »,
   * `BubbleContentBuilder.swift:52`) : `FocalSystemRows.swift`, rangée PLATE
   * centrée SUR LES DEUX COLONNES (`FocalSystemNoticeRow` n'a pas de
   * retrait, contrairement à une parole ordinaire), sans avatar ni identité
   * ni colonne méta.
   */
  const systemRow = systemRowOf(message);
  if (systemRow !== null) {
    return (
      <div
        data-reading-mode={mode}
        data-message={message.id}
        className="grid"
        style={{
          gridTemplateColumns: `${TEXT_INDENT}px 1fr`,
          paddingInline: ROW_PADDING_HORIZONTAL,
          ...rowBlockPaddingOf(mode, head),
        }}
      >
        <div style={{ gridColumn: '1 / -1' }}>
          <SystemNotice row={systemRow} timeString={time(message.createdAt)} surface="row" callTarget={callNoticeTarget(message, viewerId)} languages={languages} />
        </div>
      </div>
    );
  }

  /**
   * `deleted` SEUL prend le TOMBSTONE PLAT (`FocalDeletedRow`, ni colonne
   * méta ni geste, `FocalRow.swift:66-67`) : un message supprimé n'a JAMAIS
   * eu de fenêtre à ouvrir — mais en TÊTE de suite il garde l'identité de
   * la suite (#24664). `burned` N'EST PAS traité ici — et c'est un
   * ÉCART ASSUMÉ avec `FocalRow.swift:66` (qui bascule sur `systemBody` dès
   * que `kind === .burned`, donc dès que la consommation aboutit) : le web
   * garde le comportement de la BULLE (D-23 §1.4 point 4, question 3) —
   * « contenu visible pendant la fenêtre, tombstone après ». Router `burned`
   * ici COUPERAIT la révélation à l'instant même où la consommation serveur
   * répond, avant que les 5 s payées par le lecteur ne s'écoulent. `burned`
   * rejoint donc `veiled` plus bas : `ProtectedContent` sait déjà rendre son
   * tombstone SANS affordance quand il MONTE directement sur un message
   * brûlé à l'arrivée (`viewOnceCount ≥ maxViewOnceCount` avant toute
   * interaction) — la même fonction couvre les deux histoires par sa PHASE
   * locale, jamais par le `kind` du dernier rendu de l'hôte.
   */
  if (kind === 'deleted') {
    return (
      <FocalDeletedRow
        mode={mode}
        message={message}
        head={head}
        tail={place.tail}
        isMine={isMine}
        group={group}
        selecting={selected !== undefined}
        senderStoryRing={senderStoryRing}
        presence={senderPresence}
      />
    );
  }

  /** `displayLanguage` est une INSERTION au rang 0 (#5814, § 5 étape 4) —
   * UN résolveur (`resolvePrismTranslation`, D-14), jamais un second, et
   * depuis la revue #5805 UNE SEULE composition : `prismFor` (`api/prism.ts`). */
  const preferredLanguages = prismFor({ readerLanguages: languages, displayLanguage });
  const rendered = served({
    preferredLanguages,
    originalLanguage: message.originalLanguage,
    translations: message.translations,
    original: message.content,
  });
  /**
   * LA LANGUE ACTIVE DU PIED (revue #5814, défaut majeur 12) — la langue
   * RÉELLEMENT servie par la rangée, jamais un état local, et jamais
   * `rendered.language` seul (revue #5805) : sur un message MÉDIA-SEUL
   * (`content: ''`) cette langue est l'ORIGINALE, alors que la transcription
   * affichée est traduite — la bande retirait alors la mauvaise langue et
   * proposait un drapeau sans effet. `servedRowLanguage` lit le texte quand
   * il existe, la pièce sinon.
   */
  const activeLanguage = servedRowLanguage({
    served: rendered,
    preferredLanguages,
    attachments: message.attachments,
    fallbackLanguage: message.originalLanguage,
  });

  /* LA PASTILLE DE LANGUE SUR L'AVATAR DE 22 PX (#10004) — la langue SERVIE
     est celle que la rangée vient de résoudre, jamais une seconde descente. */
  const languageChip = authorLanguageChip({ originalLanguage: message.originalLanguage, servedLanguage: activeLanguage, isMine });

  /* L'IDENTITÉ DE L'AUTEUR — `focalSenderOf` (`lib/view/focal-sender.ts`), partagée avec la tête supprimée (#24664). */
  const {
    avatarName: senderAvatarName,
    photo: senderPhoto,
    name: senderName,
    handle: senderHandle,
    ring: senderRing,
    opens: identityOpens,
    tintsName,
    nameStyle: senderNameStyle,
    isAnonymous: isAnonymousSender,
  } = focalSenderOf({ message, isMine, group, senderStoryRing });
  /* Les adresses d'un anonyme restent du texte (#10286) — la décision de la bulle. */
  const links = linkRenderingOf(message);
  const reactions = reactionEntries(message.reactionSummary);

  // `kind === 'veiled' | 'burned'` toutes deux passent par `ProtectedContent`
  // (voir le commentaire ci-dessus sur le tombstone plat).
  const sealedEndToEnd = endToEndSealed(message);
  const isProtected = kind !== 'standard' || !revealable || sealedEndToEnd;
  const translation = isProtected ? null : ownTranslation;

  /**
   * LA LIGNE BASSE — miroir de `FocalMetaColumn.mountsBottomLine` (défaut 7) :
   * elle ne monte plus systématiquement, seulement si elle a quelque chose à
   * dire (un jeu de drapeaux SUR LE DERNIER message d'un groupe traduit et
   * non voilé, ou une réaction). `hasTranslation` porte sur CE message —
   * indépendamment de la langue explorée (`displayLanguage`) : la loi ne
   * connaît que la donnée, jamais quelle langue est actuellement servie. `isVeiled`
   * couvre désormais TOUTE protection (D-23), pas seulement `isBlurred`.
   */
  const showsBottomLine = mountsBottomLine({
    hasTranslation: translation !== null,
    isVeiled: isProtected,
    isLastInGroup: carriesGroupFlags(place),
    hasReactions: reactions.length > 0,
  });

  /** `checkStatusOf` et non `deliveryOf` (revue-correction #5813) : `null`
   * sur un envoi ÉCHOUÉ — sa bande dit déjà « Non envoyé », et
   * `deliveredCount: 0` ferait sinon peindre la coche « envoyé » juste à
   * côté. Site unique, partagé avec `Bubble` (`lib/view/message.ts`). */
  const delivery = checkStatusOf(message, localDelivery);
  /** Mon message dont l'envoi n'est pas parti : son accusé reste visible au repos (#25144). */
  const pinsDelivery = isMine && delivery === 'pending';

  // Le tampon n'est calculé QUE quand il est rendu (§5.6 de la spécification
  // #5648) — cette rangée ne re-rend que sur un changement de `elected`
  // (`memo`), donc `new Date()` ici ne tourne pas à chaque frame de la scène.
  const nowMoment = elected ? new Date() : null;


  /**
   * LES BADGES DE TÊTE (#5936) — `badgesOf` porte l'ORDRE complet
   * (épinglé, transféré, modifié) ; `Badges` n'en peint que les deux premiers
   * (« modifié » revient à `EditedMark` — chacun a sa propre place, §
   * doc-comment de `Badges`). L'ÉPHÉMÈRE a quitté cette loi au lot #7454 :
   * voir `message-badges.ts` § « L'ÉPHÉMÈRE A QUITTÉ CETTE LOI ».
   *
   * `isEdited` LIT CETTE SORTIE, jamais `message.isEdited` en direct
   * (revue-correction #5936, défaut majeur 1) — sans quoi la moitié de ce que
   * `badgesOf` calcule n'atteignait aucun pixel.
   */
  const badges = badgesOf(message);
  const isEdited = editedOf(badges);

  /**
   * LE CORPS (#5936) — `textOrEmojiBlock` (`FocalRow.swift:604-615`) :
   * story citée à la place de la citation ordinaire, pièce jointe SAUF
   * sticker (le PNG joint EST le sticker), lieu, puis sticker → emoji seul
   * → texte, dans cet ordre.
   */
  const storyCitation = storyCitationOf(message);
  const moodCitation = moodCitationOf(message);
  const sharedPlace = placeOf(message);
  const body = bodyKindOf(message);

  const contentBlock = (
    <>
      {/* `isMine={false}` DÉLIBÉRÉMENT, et ce n'est pas un oubli : la peau
          « mine » de la citation est écrite pour le fond INDIGO de la bulle
          (nom en blanc, texte en blanc 70 %, filet blanc). La rangée plate
          n'a AUCUN fond — servie « mine », la citation d'un message à soi
          devenait du blanc sur du blanc en schéma clair, donc INVISIBLE
          (mesuré : contraste 1,0:1). Une peau ne se choisit pas sur
          l'expéditeur mais sur la SURFACE qui la porte. */}
      {storyCitation !== null ? (
        <RowQuote railed>
          <StoryCitationCard
            citation={storyCitation}
            accent="var(--accent)"
            language={currentInterfaceLanguage()}
            now={new Date(nowMs)}
            {...(onOpenStory === undefined ? {} : { onOpen: onOpenStory })}
          />
        </RowQuote>
      ) : moodCitation !== null ? (
        <RowQuote>
          <MoodQuote citation={moodCitation} isMine={false} language={currentInterfaceLanguage()} now={new Date(nowMs)} />
        </RowQuote>
      ) : message.replyTo ? (
        <RowQuote>
          <Quote
            quote={message.replyTo}
            isMine={false}
            languages={languages}
            onJump={() => onJumpToMessage(message.replyTo!.id, quotedPieceIdOf(message.replyTo!))}
            citingId={message.id}
            now={new Date(nowMs)}
          />
        </RowQuote>
      ) : null}
      {message.attachments && body.kind !== 'sticker' ? (
        <Attachments
          attachments={message.attachments}
          languages={languages}
          fallbackLanguage={message.originalLanguage}
          carrier={mediaCarrierOf({ message, caption: rendered, senderAvatarUrl: senderPhoto })}
          mediaFrame="tiles"
          isMine={isMine}
          message={message}
          {...(displayLanguage !== undefined ? { displayLanguage } : {})}
        />
      ) : null}
      {sharedPlace !== null ? <LocationCard place={sharedPlace} accent="var(--accent)" language={currentInterfaceLanguage()} /> : null}

      {body.kind === 'sticker' ? (
        <StickerArtwork sticker={body.sticker} picture={body.picture} side={STICKER_SIDE} senderName={message.sender?.displayName} fusion={place.fusion} />
      ) : body.kind === 'emoji-only' ? (
        <EmojiOnly text={body.text} fontSize={body.fontSize} />
      ) : rendered.text ? (
        /* `plainTextHidden` (#7032) DÉPLACE le masque, il ne le retire pas.
           Le texte servi est DÉJÀ dans `aria-label={rowLabel}`
           (`composeMessageLabel`, `thread-modes.tsx`) : sans masque, l'arbre
           AX réel le portait DEUX fois, en frère non `ignored` du libellé de
           l'`article` (revue #5935, défauts majeurs 1/4). Mais `aria-hidden`
           sur le PARAGRAPHE ENTIER rendrait chaque lien de mention focusable
           ET invisible aux technologies d'assistance — la violation ARIA
           `aria-hidden-focus`, c'est-à-dire pire qu'un texte nu. Seuls les
           segments NON interactifs sont donc masqués : la phrase n'est
           toujours lue qu'une fois, et les liens restent atteignables, nommés,
           et au clavier. `lang` reste porté ICI pour l'affichage visuel ET sur
           `[data-row]` (`rowServed.language`) pour le libellé.

           CE MASQUE EST LE SECOND DES DEUX DE #7142, ET SA MOITIÉ VISIBLE.
           Son contrat — « le texte servi est DÉJÀ dans `aria-label` » — est
           VRAI partout SAUF sur une rangée VOILÉE qu'on vient de révéler :
           là, `thread-modes.tsx` compose sans `phase`, le libellé retombe sur
           « Contenu masqué » (`message-a11y-label.ts:233`), et ce même
           libellé est la seule raison pour laquelle on masque le texte ici.
           Mesuré : les deux masques se composent, et le contenu révélé
           n'atteint AUCUNE technologie d'assistance — sur une vue unique il
           est brûlé sans avoir jamais été lisible. Le correctif se décide des
           DEUX côtés à la fois : soit le libellé porte le texte (et ce masque
           reste juste), soit le DOM le rend pour cet état — jamais les deux,
           jamais aucun. */
        <MessageEmbeddedLinkText messageId={message.id} original={message.content} served={rendered.text} trackingLinks={message.trackingLinks} enabled={links !== 'plain'}>
          {(text) => (
            <LongMessageText
              messageId={threadRowKeyOf(message)}
              text={text}
              lang={rendered.language}
              className="text-bubble leading-[1.35] whitespace-pre-wrap"
              style={{ color: 'var(--color-ios-ink)', ...messageTextScaleStyle(message.effectFlags) }}
              mentions={message.validatedMentions}
              trackingLinks={message.trackingLinks}
              links={links}
              linkColor="var(--accent, var(--color-ios-brand))"
              plainTextHidden
            />
          )}
        </MessageEmbeddedLinkText>
      ) : null}
      {links === 'plain' ? null : <MessageLinkCards text={message.content} trackingLinks={message.trackingLinks} messageId={message.id} chosenLanguage={displayLanguage} />}
      {/* Le sondage (#12639) : ses options SOUS la question, qui est le texte du message. */}
      <PollSlot message={message} question={rendered} />
    </>
  );

  return (
    <div
      ref={rowRef}
      data-reading-mode={mode}
      data-elected={elected ? 'true' : undefined}
      data-message={message.id}
      /* PAS d'`aria-selected` ICI (revue #5814) : l'attribut n'est défini que
         sur `option`/`row`/`gridcell`/`tab`/`treeitem`. Sur un `div` sans
         rôle il était invalide — et rendu DEUX fois (l'hôte le posait aussi
         sur `[data-row]`). L'état de sélection est porté par la COCHE, un
         `role="checkbox"` réel avec `aria-checked`, qui est aussi le seul
         chemin CLAVIER vers la bascule. */
      className="grid transition-colors duration-500"
      style={{
        gridTemplateColumns: `${TEXT_INDENT}px 1fr`,
        paddingInline: ROW_PADDING_HORIZONTAL,
        ...rowBlockPaddingOf(mode, head),
        /* MON MESSAGE : la rangée est le repère de son filet (`OwnRowRail`). */
        ...(isMine ? { position: 'relative' as const } : {}),
        borderRadius: 10,
        backgroundColor: highlighted
          ? 'color-mix(in srgb, var(--accent) 22%, transparent)'
          : selected === true
            ? 'color-mix(in srgb, var(--accent) 10%, transparent)'
            : 'transparent',
      }}
    >
      {/* LE FILET DE MES MESSAGES (#25144) — un décor posé HORS de la grille
          (`position: absolute`), donc sans cellule ni effet sur la mise en page ;
          il couvre la rangée et ses marges, et s'arrête avant la respiration de
          tête de suite. Jamais sur un message d'autrui, ni sur un avis système. */}
      {isMine ? <OwnRowRail mode={mode} head={head} tail={place.tail} /> : null}

      {/* LA BANDE DE TÊTE — badges (épinglé, transféré, #5936) puis chrome
          de protection (F11, #7454), AU-DESSUS de l'identité
          (`FocalRow.swift:233`, `:365-376`). Elle s'étend sur les DEUX
          colonnes et part du bord gauche de la pastille (#7929), comme
          `badgesSection` iOS : elle COIFFE le message, avatar compris — ce
          n'est pas du contenu, que #7995 range sur la colonne du nom. Les effets décoratifs
          ne s'y comptent plus : ils s'EXÉCUTENT (#7596). L'horloge du chrome
          est PARTAGÉE (`secondClock`) — cette rangée ne re-rend jamais pour
          elle. */}
      <div data-row-band style={{ gridColumn: '1 / -1', paddingInlineStart: AVATAR_INSET }}>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badges badges={badges} />
        </div>
        <ProtectionChrome
          deadline={ephemeralDeadline}
          {...(onEphemeralExpired === undefined ? {} : { onExpired: () => onEphemeralExpired(message.id) })}
        />
      </div>

      {/* L'AVATAR DE LA TÊTE DE GROUPE — s'EFFACE en focus, comme le nom
          juste à côté : côté iOS l'en-tête d'identité ENTIER (avatar + nom)
          passe à `opacity: 0` (`FocalRow.swift:269`) et `focusIdentityChip`
          le REMPLACE à la même place. Le laisser visible peignait DEUX
          pastilles et DEUX noms sur la même rangée (mesuré sur
          `thread-focal-scene.dark.png`, correction de revue #5648).

          EN MODE SÉLECTION (`selected !== undefined`, #5814) — une COCHE
          REMPLACE l'avatar dans le MÊME gabarit : le mode sélection est actif
          pour TOUT le fil à la fois, jamais une rangée isolée. */}
      <div
        className="flex justify-center pt-0.5"
        /* L'EFFACEMENT EN FOCUS NE VAUT QUE POUR L'AVATAR (revue #5814) :
           effacer la COCHE d'une rangée élue la rendrait invisible ET
           incliquable au milieu d'un mode sélection actif. */
        style={{ opacity: elected && selected === undefined ? 0 : 1 }}
      >
        {selected !== undefined ? (
          <button
            type="button"
            role="checkbox"
            aria-checked={selected}
            onClick={(event) => {
              event.stopPropagation();
              onToggleSelect?.(message.id);
            }}
            className="relative z-[1] grid place-items-center"
            style={{ width: TEXT_INDENT, minHeight: 44 }}
          >
            <span
              aria-hidden
              className="grid place-items-center rounded-full"
              style={{
                width: AVATAR_SIZE,
                height: AVATAR_SIZE,
                border: `1.5px solid ${selected ? 'var(--accent)' : 'var(--color-ios-ink-3)'}`,
                backgroundColor: selected ? 'var(--accent)' : 'transparent',
                color: 'var(--color-ios-on-brand)',
              }}
            >
              {selected ? '✓' : null}
            </span>
            <span className="offscreen">{translate(currentInterfaceLanguage(), 'thread.select.message')}</span>
          </button>
        ) : head ? (
          <span className="relative inline-flex">
          <AuthorAvatar
            {...(isMine ? {} : { authorId: hereKeyOf(message.sender), sender: message.sender, participant: { id: message.senderId, name: senderAvatarName } })}
            initials={initialsOf(senderAvatarName)}
            color="var(--accent)"
            /* Le cercle exige 28 px (`circle.minAvatar`) : la pastille monte
               au seuil dans sa réserve fixe `AVATAR_FRAME` (#24836). */
            size={Math.max(AVATAR_SIZE, 28)}
            isDirect={!group}
            isSelf={isMine}
            isAnonymous={isAnonymousSender}
            {...(senderPhoto === undefined ? {} : { src: senderPhoto })}
            /* `name` VOYAGE AVEC `profileUsername`, jamais seul : il ne sert
               ici qu'à NOMMER le lien (« Voir le profil de … »). Posé
               inconditionnellement, il ferait écrire le nom dans l'`aria-label`
               des initiales — un SECOND libellé que #5935 a précisément retiré
               de cette rangée, et que trois témoins tiennent. */
            {...(identityOpens
              ? {
                  name: senderAvatarName,
                  ...(senderHandle === undefined ? {} : { profileUsername: senderHandle }),
                  ...(senderRing === undefined ? {} : { storyRing: senderRing }),
                }
              : {})}
            presence={senderPresence}
          />
          {languageChip === null ? null : (
            <span aria-hidden data-author-language={languageChip} className={`author-language-chip${tintsName ? ' author-ink' : ''}`} style={tintsName ? senderNameStyle : { color: 'var(--color-ios-ink-2)' }}>
              {languageChip}
            </span>
          )}
          </span>
        ) : null}
      </div>

      {/* `position: relative` sur TOUTE la colonne de contenu — tête de
          groupe COMPRISE — et non sur le seul bloc « deux colonnes »
          (correction de revue, capture `thread-focal-scene.dark.png`) :
          ancrée plus bas, `FocusIdentity` (34 px, overhang -20 px)
          débordait DANS le texte du message plutôt que dans la zone
          RÉSERVÉE par l'en-tête d'identité (désormais invisible,
          `opacity:0`, mais toujours présente dans le flux — donc encore
          « à elle » l'espace que la superposition vient occuper). Depuis
          #8506, la pastille s'y pose ENTIÈRE (plus de débord) ; sur une
          rangée de CONTINUATION (sans tête), elle se pose AU-DESSUS de la
          première ligne et le cadre monte d'autant (`continuation`). */}
      <div className="min-w-0 relative isolate">
        {elected ? <FocusCard continuation={!head} /> : null}
        {elected ? (
          <FocusIdentity
            continuation={!head}
            initials={initialsOf(senderAvatarName)}
            name={senderName}
            accent="var(--accent)"
            {...(senderPhoto === undefined ? {} : { src: senderPhoto })}
            username={senderHandle}
            {...(senderRing === undefined ? {} : { storyRing: senderRing })}
            {...(isMine ? {} : { participantId: message.senderId, authorId: hereKeyOf(message.sender) })}
            presence={senderPresence}
          />
        ) : null}


        {head ? (
          /* TÊTE DE GROUPE : l'IDENTITÉ seule (défaut 6) — « cet en-tête ne
             date plus rien » (iOS, `FocalIdentityHeader.swift:13-18`).
             L'heure vit désormais dans la colonne méta, accolée à CHAQUE
             rangée, tête comme continuation. S'EFFACE en focus (:269) —
             `FocusIdentity` la remplace en overlay. */
          <div
            data-identity
            className="flex items-center gap-1.5"
            /* `minHeight: AVATAR_FRAME` (34) — le CADRE réservé par
               `Focus.avatarSize` (revue #5648, `FocusIdentity` débordait
               dans le texte sans lui) : la ligne d'identité a maintenant
               la MÊME hauteur, pastille de présence posée ou non — la
               présence NE DOIT PAS faire grandir la rangée.
               `paddingBlockEnd` — l'ÉCART ENTRE DEUX BLOCS de la colonne
               (`VStack(spacing: Row.paddingVertical)` côté iOS, #25144) : il
               suit la densité, 2 px en Script, 3 px en Focal. */
            style={{ opacity: elected ? 0 : 1, minHeight: AVATAR_FRAME, paddingBlockEnd: rhythm.paddingVertical }}
            /* `aria-hidden` (revue #5935, défauts majeurs 1/4) —
               `role="article"` + `aria-label` sur `[data-row]`
               (`thread-modes.tsx`) NE réduit PAS le sous-arbre : sans ce
               masque, un lecteur d'écran annonçait le libellé COMPOSÉ puis
               relisait ce nom (arbre AX réel : `[article]` PUIS
               `[StaticText] "Amina Diallo"`, ni l'un ni l'autre `ignored`).
               `composeMessageLabel` porte désormais « Sans compte » lui-même
               (`message-a11y-label.ts`) — masquer ce nœud ne perd donc plus
               rien que `aria-label={rowLabel}` ne dise déjà. Le glyphe garde
               son `role="img"` PROPRE ; il disparaît de l'arbre avec le
               reste, sans perte puisque son nom est désormais DANS le
               libellé de la rangée. */
            aria-hidden
          >
            {isAnonymousSender ? (
              <GlyphSvg
                glyph={THREAD_IDENTITY_GLYPHS.maskHappy}
                /* 94w (#20326) — l'info-bulle du fantôme descend le MÊME
                   `message.anonymous.a11y` que le libellé de la rangée : l'œil
                   (survol) et l'oreille disent le même mot, jamais « Sans
                   compte » en dur pour un lecteur non francophone. */
                title={translate(currentInterfaceLanguage(), 'message.anonymous.a11y')}
                /* `text-title` — LA MÊME taille que le nom, pour que `0.8em`
                   soit bien `nameSize × 0.8` (iOS, `:130-131`). Sans elle,
                   l'`em` se résolvait sur la police HÉRITÉE du conteneur
                   (16 px) et le fantôme mesurait 12,8 px contre les 10,4 px
                   d'iOS — mesuré au navigateur, revue #5935. */
                className="shrink-0 text-title"
                style={{ width: '0.8em', height: '0.8em', color: 'var(--ios-purple-500)' }}
              />
            ) : null}
            {/* `redundant` — cette ligne est `aria-hidden` (voir juste au-dessus) :
                un lien focalisable dans un sous-arbre masqué recevrait le focus
                sans jamais s'annoncer. L'AVATAR, hors du masque, porte le
                chemin annoncé. */}
            <PersonName
              name={senderName}
              username={senderHandle}
              {...(isMine ? {} : { participantId: message.senderId })}
              {...(senderRing === undefined ? {} : { storyRing: senderRing })}
              redundant
              className={`text-title font-extrabold${tintsName ? ' author-ink' : ''}`}
              style={senderNameStyle}
            >
              {senderName}
            </PersonName>
          </div>
        ) : null}

        {/* DEUX COLONNES : le contenu (citation, pièces jointes, texte, ligne
            basse) à gauche ; l'heure et l'accusé à droite, alignés sur la
            DERNIÈRE ligne du bloc — `items-end` fait ce que
            `HStack(alignment:.bottom)` fait côté iOS. */}
        <div data-row-content className="flex items-end gap-2">
          <div data-row-body className="min-w-0 flex-1">
            {/* La bande de reprise reste DANS la rangée du message concerné,
                et HORS voile : un échec d'envoi se voit même sur un message
                protégé (`FocalRow.swift:224-238`, même parti que la bulle). */}
            {localDelivery === 'failed' ? (
              <FailedSendBand
                {...(sendFailureReason === undefined ? {} : { reason: sendFailureReason })}
                {...(onRetry === undefined ? {} : { onRetry })}
                {...(onDiscard === undefined ? {} : { onDiscard })}
                textColor="var(--color-error)"
              />
            ) : null}

            {/* LA LOUPE DE L'ÉLU NE GROSSIT QUE CE BLOC (#8536) — citation, médias,
                texte, protégés ou non ; l'identité, la bande basse et le tampon
                restent à l'échelle 1 (`use-focus-frame.ts`, `thread-scene.css`). */}
            <div data-loupe>
              {isProtected ? (
                <ProtectedContent
                  messageId={message.id}
                  kind={kind}
                  isViewOnce={message.isViewOnce}
                  isBlurred={message.isBlurred === true}
                  contentLength={message.content.length}
                  attachments={message.attachments}
                  surface="row"
                  revealable={revealable}
                  endToEnd={sealedEndToEnd}
                  onConsumeViewOnce={onConsumeViewOnce}
                  media={{
                    frame: 'tiles',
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
              )}
            </div>

            <FocalBottomLine
              mode={mode}
              mounts={showsBottomLine}
              message={message}
              elected={elected}
              translation={translation}
              isCarrier={carriesGroupFlags(place)}
              members={place.flagGroup ?? undefined}
              reactions={reactions}
              {...(myReactions === undefined ? {} : { myReactions })}
              {...(flagMotion === undefined ? {} : { flagMotion })}
              {...(onReact === undefined ? {} : { onReact: (emoji) => onReact(message.id, emoji), reactorsFor: message.id })}
            />
          </div>

          {/* « MODIFIÉ » — HORS DU RÉVÉLÉ, et c'est la loi iOS elle-même
              (revue-correction #5936). `FocalMetaRow.body`
              (`FocalMetaRow.swift:83-99`) compose
              `HStack { Spacer · editedIndicator · stamp · checks }` : SEULS
              le tampon (`FocalRevealedTime`) et les coches
              (`FocalRevealedDetail`) sont gatés par le révélé —
              `editedIndicator` ne l'est PAS, et le doc-comment du fichier le
              dit mot pour mot (« F-083ter — F10, libellé « modifié »
              visible … l'œil le voit désormais aussi »). Monté DANS
              `.focal-meta`, il héritait de `opacity: 0`
              (`thread-scene.css:39-43`) et de l'`opacity: 0 !important` de
              la rangée ÉLUE (`:51-61`) : présent au DOM, mesurable au
              contraste, INVISIBLE à l'œil — la forme la plus fréquente de
              défaut du dépôt. Il vit donc dans SA propre boîte, sœur de la
              colonne méta et posée juste avant elle, comme sur iOS.
              `aria-hidden` : `composeMessageLabel` porte déjà « modifié ». */}
          {isEdited ? (
            <div data-loupe-follow className="flex shrink-0 items-center pb-0.5" aria-hidden>
              <EditedMark onBrandBubble={false} byModerator={editedByModeratorOf(badges)} />
            </div>
          ) : null}

          {/* LA COLONNE MÉTA — heure puis accusé, sur CHAQUE rangée (défaut
              6). `Check` est déjà silencieux (`isMine === false` ⇒ `null`) :
              une rangée reçue ne porte que l'heure.
              `.focal-meta` PILOTE LE RÉVÉLÉ PAR CSS (`app.css`, depuis
              `main[data-revealed]`) — zéro re-rendu au geste, jamais une
              prop : la même feuille que `FocalRevealedDetail` (iOS)
              n'invalide qu'elle-même. `[data-elected='true'] .focal-meta`
              s'efface en plus (`FocusStamp` la remplace en overlay). */}
          <div
            className="focal-meta flex shrink-0 items-center gap-1 pb-0.5"
            /* `aria-hidden` INCONDITIONNEL (revue #5935, défauts majeurs
               1/4 — élargi depuis le seul cas `elected`). L'heure et
               l'accusé sont DÉJÀ dans `rowLabel` (`time(...)` et
               `statusLabel`, `message-a11y-label.ts`) : sur une rangée
               ORDINAIRE, `<time>` n'était pas encore masqué et l'arbre AX
               réel le portait deux fois (`[time] → [StaticText] "11:43"`,
               frère non `ignored` de l'`article`). `Check` ne porte qu'un
               `role="img"` déjà absorbé par le même libellé (`statusLabel`)
               — rien de focalisable ici, seulement du texte redondant. Sur
               la rangée ÉLUE, cela tient l'ancienne garde (`FocusStamp` la
               remplace en clair) sans avoir plus besoin de la condition. */
            aria-hidden
          >
            {carriesExternalOrigin(message) ? (
              <span style={{ color: 'var(--color-ios-ink-2)', opacity: META_TEXT_OPACITY }}>
                <ExternalOriginMark language={currentInterfaceLanguage()} />
              </span>
            ) : null}
            <time
              className="text-time font-medium tabular-nums"
              /* `META_TEXT_OPACITY` et non un `0.55` en dur : la cote est
                 DÉRIVÉE de `FocalMetrics.MetaText` et gardée par
                 `check-curve.mjs`. Écrite deux fois, elle ne serait plus
                 gardée qu'à un seul des deux endroits. */
              style={{ color: 'var(--color-ios-ink-2)', opacity: META_TEXT_OPACITY }}
              dateTime={new Date(message.createdAt).toISOString()}
            >
              {time(message.createdAt)}
            </time>
            {delivery === null || pinsDelivery ? null : (
              <Check status={delivery} isMine={isMine} {...(sendStartedAt === undefined ? {} : { sendStartedAt })} {...(sendProgressKey === undefined ? {} : { progressKey: sendProgressKey })} />
            )}
          </div>

          {/* L'ACCUSÉ « PAS ENCORE PARTI » ÉCHAPPE AU RÉVÉLÉ (#25144) — comme sur
              iOS (`FocalMetaRow.showsDeliveryAtRest` : `.sending`, `.clock`,
              `.slow` restent au repos, les coches d'un message PARTI paraissent
              au geste, comme l'heure). Mon message dont l'envoi attend ou court
              garde son horloge à l'écran ; rien n'indique sinon qu'il n'est pas
              parti, la colonne méta valant `opacity: 0` au repos. Il vit donc
              dans SA boîte, sœur de la colonne méta et posée juste APRÈS elle —
              l'ordre « heure, accusé » du révélé est conservé — comme le
              badge « modifié » juste au-dessus. Le retrait compense l'écart de
              la rangée (`gap-2`) pour garder celui de la colonne méta (`gap-1`).
              `aria-hidden` : `statusLabel` est déjà dans le libellé de la rangée.
              Elle s'efface sur la rangée ÉLUE (`thread-scene.css`) : le tampon
              de l'élue porte déjà l'accusé. */}
          {pinsDelivery && delivery !== null ? (
            <div data-pending-delivery data-loupe-follow className="flex shrink-0 items-center pb-0.5 -ms-1" aria-hidden>
              <Check status={delivery} isMine={isMine} {...(sendStartedAt === undefined ? {} : { sendStartedAt })} {...(sendProgressKey === undefined ? {} : { progressKey: sendProgressKey })} />
            </div>
          ) : null}

          {elected && nowMoment !== null ? (
            <>
              {/* LA BANDE DE FOCUS monte sous la MÊME loi que la ligne basse
                  qu'elle remplace (`mountsBottomLine`) — jamais sous une loi
                  à elle. Sans ce garde-fou, la rangée élue montrait des
                  drapeaux là où la rangée ordinaire n'en montre AUCUN, et
                  surtout elle FRANCHISSAIT la garde nommée de cette loi :
                  « jamais de drapeau en clair sur un message VOILÉ » — la
                  langue d'origine d'un message protégé partait sur la carte
                  de l'élue (correction de revue #5648, doctrine des cycles
                  124/125 du CLAUDE.md : une protection se mesure sur TOUT ce
                  que la surface transporte). */}
              {showsBottomLine ? (
                <FocusStrip
                  message={message}
                  translation={translation}
                  reactions={reactions}
                  {...(myReactions === undefined ? {} : { myReactions })}
                  {...(onReact === undefined ? {} : { onToggleReaction: (emoji) => onReact(message.id, emoji), reactorsFor: message.id })}
                />
              ) : null}
              <FocusStamp
                sentAt={new Date(message.createdAt)}
                now={nowMoment}
                timeString={time(message.createdAt)}
                locale={currentInterfaceLanguage()}
                delivery={delivery}
                isMine={isMine}
                {...(sendStartedAt === undefined ? {} : { sendStartedAt })}
                {...(sendProgressKey === undefined ? {} : { sendProgressKey })}
                {...(onOpenDetail === undefined || selected !== undefined ? {} : { onOpen: () => onOpenDetail(message.id) })}
              />
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}, sameFocalRowProps);

/**
 * Par RÉFÉRENCE, sauf l'échéance éphémère : l'hôte la recalcule à chaque rendu,
 * et comparer son objet re-rendait toutes les rangées montées à chaque image
 * d'un défilement (#5789).
 */
export function sameFocalRowProps(prev: FocalRowProps, next: FocalRowProps): boolean {
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]) as ReadonlySet<keyof FocalRowProps>;
  return [...keys].every((key) => prev[key] === next[key] || (key === 'ephemeralDeadline' && sameDeadline(prev[key], next[key])));
}
