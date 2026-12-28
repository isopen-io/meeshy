import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useStore } from 'zustand/react';

import '@/routes/thread-styles';

import { Composer } from '@/components/composer';
import { MessageEditDock } from '@/components/message-edit-composer';
import { SelectionToolbar } from '@/components/selection-toolbar';
import { ConversationBackdrop } from '@/components/conversation-backdrop';
import { ThreadHeader } from '@/components/thread-header';
import { ActAdvanceOnSend } from '@/components/act-advance-pill-lazy';
import { ConversationDetailsContext } from '@/components/avatar-menu';
import { ConversationDetailsPortal } from '@/components/conversation-details-sheet-lazy';
import { WorldParticipantCardHost } from '@/components/world-participant-card-host';
import { publicWebOrigin } from '@/lib/links/public-origin';
import { DayPill, NoticePill, OlderLoadIndicator } from '@/components/thread-chrome';
import { ThreadReturnToBottom } from '@/components/thread-return-to-bottom';
import { ThreadWriteLock } from '@/components/thread-write-lock';
import { ThreadComposerChrome } from '@/components/thread-composer-chrome';
import { ThreadError, ThreadRefused, ThreadSkeleton } from '@/components/thread-states';
import { apiConfig } from '@/lib/api/config';
import { useSuggestedRepliesEnabledFromCache } from '@/lib/api/app-preferences-live';
import { appearanceReadingModeOf } from '@/lib/reading-mode/appearance-reading-mode';
import { apiDeps } from '@/lib/api/deps';
import { useConversationsSnapshot, useSealedThread, useThreadData } from '@/lib/api/query';
import { noteConversationEngaged } from '@/lib/api/peek-engagement';
import { markCaughtUp } from '@/lib/api/receipts';
import { clearConversationBanners } from '@/lib/notifications/conversation-banners';
import { consumeViewOnceOptimistic, type ConsumeViewOnceHandler } from '@/lib/api/view-once';
import { sessionStore } from '@/lib/api/session';
import { requestDeparture } from '@/lib/conversation-departure';
import { useComposerAccess } from '@/lib/send/use-composer-access';
import { resolveViewer } from '@/lib/api/viewer';
import { useAuthorStoryRings } from '@/lib/view/use-author-story-rings';
import { AuthorContexts } from '@/components/author-contexts';
import { topActiveMembers } from '@/lib/view/top-active-members';
import { accentOf, personalBubbleVars, withAccent } from '@/lib/accent';
import { useColorScheme } from '@/lib/use-color-scheme';
import { conversationStore } from '@/lib/conversation-store';
import { isGroup, titleOf, unreadOf } from '@/lib/view/conversation';
import { useOptionalRoute } from '@/lib/router';
import { mergeTimeline } from '@/lib/grouping';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useThreadDisplayLanguages } from '@/lib/view/use-conversation-display-languages';
import { MessageTranslationContext } from '@/lib/view/message-translation';
import { useThreadTranslation } from '@/lib/view/use-thread-translation';
import { useReaderLanguages } from '@/lib/view/use-reader';
import { useDeviceTranslation } from '@/lib/device-translation/use-device-translation';
import { useSharedTranslations } from '@/lib/device-translation/use-shared-translations';
import { useTypistAvatar } from '@/lib/view/use-typist-avatar';
import { useSend } from '@/lib/view/use-send';
import { useHeaderMemory } from '@/lib/view/use-header-memory';
import { useMessageMenu } from '@/lib/view/use-message-menu';
import { webRepliesToMessage } from '@/lib/view/message-action-scope';
import { useActionScope } from '@/lib/view/use-action-scope';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';
import { useOnline } from '@/lib/net/online';
import { useThreadTyping } from '@/lib/view/use-thread-typing';
import {
  ActivePeersContext,
  FocusedPeersContext,
  HerePeersContext,
  useActiveIn,
  useConversationActivity,
  useFocusedIn,
  useHereIn,
} from '@/lib/view/use-conversation-viewing';
import { useThreadPresence } from '@/lib/view/use-conversation-peeking';
import { useEphemeralDestruction } from '@/lib/view/ephemeral-destruction';
import { useLivingMessages } from '@/lib/view/ephemeral-gone';
import { isMineOf } from '@/lib/view/message';
import type { Message } from '@/lib/api/types';
import { useThreadReadingMode } from '@/lib/reading-mode/use-thread-reading-mode';
import { readingModeStore } from '@/lib/reading-mode/store';
import { readingModeScopeOf } from '@/lib/reading-mode/scope';
import { draftStore } from '@/lib/send/draft-store';
import { useThreadCompose } from '@/lib/view/use-thread-compose';
import { useThreadScene } from '@/lib/reading-mode/scene';
import { chromeStyleVars, sceneStyleVars } from '@/lib/reading-mode/metrics';
import { backdropStyleVars } from '@/lib/view/thread-backdrop';
import { useThreadChromeSignals } from '@/lib/view/use-thread-chrome-signals';
import { useThreadInsets } from '@/lib/view/use-thread-insets';
import { threadRowEstimateOf, useHeadAnchor, useOlderMessages } from '@/lib/view/use-older-messages';
import { threadRowKeyOf } from '@/lib/view/use-arrival-motion';
import { useNewerMessages } from '@/lib/view/use-newer-messages';
import { useReadTracking } from '@/lib/view/use-read-tracking';
import { AfterReadSeenContext, useAfterReadConsumption } from '@/lib/view/use-after-read-consumption';
import { useViewOnceQueue } from '@/lib/view/use-view-once-queue';
import { servedEngagementOf } from '@/lib/api/conversation-engagement';
import { useEngagementRevalidation } from '@/lib/view/use-conversation-engagement';
import { selfSenderOf, viewerParticipationOf } from '@/lib/view/self-sender';
import { hasNothingToSummarize } from '@/lib/summary/window';
import { resumeThreadTarget, useUnreadBoundary } from '@/lib/view/unread-boundary';
import { useThreadOpenScroll } from '@/lib/view/use-thread-open-scroll';
import { threadAnchorOf } from '@/lib/view/thread-anchor';
import { useThreadJump } from '@/lib/view/use-thread-jump';
import { summaryExits } from '@/lib/view/summary-exits';
import { ThreadMediaContext, useThreadMediaValue } from '@/lib/view/thread-media-context';
import { useThreadStickerDuos } from '@/lib/stickers/use-sticker-duos';
import { ThreadMessageSheets } from './thread-sheets';
import { ThreadModes } from './thread-modes';

/**
 * LE FIL.
 *
 * L'en-tete FLOTTE au-dessus des messages (il n'y a aucune barre de navigation
 * systeme dans l'app iOS) et se REPLIE : au repos il ne montre que le retour,
 * la grappe d'actions et l'avatar ; taper l'avatar DEPLIE le titre et les
 * etiquettes. La bande depliee ne porte AUCUNE action — c'est un arbitrage
 * iOS explicite, et il tient : deux etats, deux roles.
 *
 * Le bouton de retour porte le compte de non-lus des AUTRES conversations.
 *
 * Depuis #5695, `<main>` rend soit la rangée plate/bulle (Focal/Script/
 * Bulles), soit le Résumé Vivant (`mode === 'summary'`) — le montage des
 * modes est extrait dans `ThreadModes` (`src/routes/thread-modes.tsx`,
 * #5878) : ce fichier reste sous le budget de taille pour la prochaine
 * surface (Rivière, D-21), qui s'ajoute LÀ, pas ici.
 *
 * DÉCOUPAGE #7429 (sans changer un pixel) — l'orchestration du mode de
 * lecture (`useThreadReadingMode`), la composition du composeur
 * (`useThreadCompose`), le saut de citation (`useThreadJump`), les trois
 * sorties du Résumé (`summaryExits`) et les feuilles du message
 * (`ThreadMessageSheets`) vivent désormais chacun dans leur propre fichier —
 * même doctrine qu'iOS (`ConversationView.swift`, découpé en quatorze
 * extensions PAR SURFACE) : cet écran ne fait plus que CÂBLER ce que chacun
 * lui rend. La prochaine surface s'ajoute dans SA pièce (la fenêtre `?around=`
 * de #7420 vit dans `useThreadData` et `useThreadJump`), jamais ici : `thread-size-budget.test.ts`
 * rougit dès que cet hôte ou l'une de ses pièces franchit 1000 lignes.
 *
 * EN APERÇU (#8821, `preview`) — le MÊME fil, posé par la feuille tirée
 * depuis la bannière (`conversation-preview-host.tsx`) : la conversation vient
 * de l'aperçu et non de l'adresse, la racine remplit la feuille au lieu du
 * viewport, et l'en-tête se montre COMPLET, sans chevron retour.
 *
 * EN FOCUS (#10100, `focus`) — le fil de l'invité sur `/world` : la
 * conversation vient de sa session, pas de l'adresse ; le reste est le fil.
 */
type ThreadScreenProps = { readonly preview?: { readonly conversationId: string }; readonly focus?: { readonly conversationId: string } };

export default function ThreadScreen({ preview, focus }: ThreadScreenProps = {}) {
  const route = useOptionalRoute();
  const id = preview?.conversationId ?? focus?.conversationId ?? route?.params['conversation'] ?? '';

  /**
   * LA SOURCE (#5650, F2/F5/§5 étape 10) — `useThreadData(id)` compose
   * `useConversation`/`useMessages` (`lib/api/query.ts`) : `conversation`
   * peut être `undefined` (chargement, refus) — plus AUCUN repli sur une
   * autre conversation (F8, `thread.test.tsx` § id inconnu).
   */
  const threadData = useSealedThread(useThreadData(id));
  const conversation = threadData.conversation;

  /** LA PHOTO D'UN FRAPPEUR (#6985) — `useTypistAvatar` la résout depuis les participants déjà en cache. */
  const typistAvatarOf = useTypistAvatar(conversation?.participants);
  /**
   * `conversationId` (revue-correction #5793, défaut MAJEUR 3) — LA clé de
   * cache et de socket, jamais le paramètre de route brut : voir le
   * doc-comment de `useThreadData` (`lib/api/query.ts`). Tout ce qui doit
   * retrouver le MÊME fil qu'un `message:new`/`conversation:updated`/
   * `message:translation` (dédoublonnage, envoi, réaction, frappe) s'accroche
   * ICI — jamais à `id`, qui ne sert plus qu'à charger la case du fil.
   */
  const conversationId = threadData.conversationId;
  const queryClient = useQueryClient();
  /**
   * LES DÉTAILS DE LA CONVERSATION (#7829) — une feuille de CE fil : le titre
   * de l'en-tête et le menu de chaque avatar d'auteur (#7828) l'ouvrent par la
   * même porte. Stable, pour que le contexte ne re-rende aucune rangée.
   */
  const [detailsOpen, setDetailsOpen] = useState(false);
  const openDetails = useCallback(() => setDetailsOpen(true), []);
  const online = useOnline();

  /**
   * QUI LIT (#5695, étape 9) — `resolveViewer` (`lib/api/viewer.ts`) remplace
   * les deux `isAnonymous: false` en dur qui précédaient : en source
   * `fixtures`, `viewer.id` égale l'identifiant du POC par construction
   * (inchangé, observable nulle part) ; en `gateway`, la session RÉELLE tranche.
   */
  const session = useStore(sessionStore, (s) => s.session);
  useColorScheme(); /* l'accent personnel dépend du schéma peint (#10663) */
  const viewer = useMemo(() => resolveViewer({ source: apiDeps.source, session }), [session]);
  /* QUITTER / SUPPRIMER depuis les détails (#7837, #7285) : un compte, comme la passerelle l'exige. */
  const signedIn = session.status === 'authenticated' || apiDeps.source === 'fixtures';
  const storyRingOf = useAuthorStoryRings(viewer);

  /**
   * LE `Participant` DU LECTEUR (#5813, étape 8) — AVANT les retours anticipés,
   * par la LOI des deux colonnes (`viewerParticipationOf`, #20264 : un `find`
   * sur `userId` seul ne trouve JAMAIS la ligne d'un visiteur de lien, et le
   * tiroir du composeur lisait cette absence « tout est autorisé »). Ce fil en
   * prend les DROITS ; `selfSenderOf` en prend l'auteur d'un envoi en vol.
   * `undefined` pendant `pending`/`refused`/`error` (F8), sans conséquence.
   */
  const viewerParticipant = useMemo(() => viewerParticipationOf({ participants: conversation?.participants, viewer }), [conversation, viewer]);
  /** L'auteur d'un envoi en vol : un invité y porte le nom qu'il a donné (#10120). */
  const selfSender = useMemo(() => selfSenderOf({ participants: conversation?.participants, viewer }), [conversation, viewer]);
  const composerAccess = useComposerAccess({ session, conversationId, conversation, viewerId: viewer.id, rights: viewerParticipant?.permissions });

  /**
   * LA FENÊTRE COUVRE-T-ELLE TOUT LE NON-LU ? — `threadData.hasOlder` mime
   * `cursorPagination.hasMore` : c'est ce qui rend « Sur les N derniers
   * messages » (Résumé Vivant) atteignable sans mentir.
   */
  const windowCoversUnread = !threadData.hasOlder;

  /**
   * LA PROTECTION (D-23, #5676).
   *
   * `expiredIds` — l'état qui FORCE le re-rendu d'UNE rangée quand son
   * minuteur éphémère s'éteint : `EphemeralBadge` tient son propre
   * intervalle (`memo`), il ne remonte que l'INSTANT d'expiration, jamais un
   * `setInterval` porté par la rangée elle-même.
   *
   * `consume` (#5650, §5 étape 10 ; #7224) — DÉLÈGUE : la loi entière vit
   * dans `consumeViewOnceOptimistic` (`lib/api/view-once.ts`), qui écrit la
   * consommation au CACHE de requêtes avant tout réseau, la DIT au serveur
   * (`POST …/messages/:messageId/consume`) et la défait sur un refus
   * permanent ; une panne la met en file (`useViewOnceQueue`, #8015), et la
   * garde HORS LIGNE (D-16) y vit aussi : l'écran ne passe que `online`.
   */
  /**
   * LA DESTRUCTION D'UN ÉPHÉMÈRE, EN TROIS PHASES (#7468) — le crochet tient
   * les deux ensembles et la minuterie qui fait passer de l'un à l'autre, et
   * s'inscrit au canal d'annonce pour que `message:expired` emprunte le MÊME
   * chemin que l'échéance atteinte sous les yeux du lecteur. L'écran ne fait
   * plus que le consommer — il tenait `expiredIds` à la main jusqu'ici.
   */
  const { destroyingIds, expiredIds, noteExpired: onEphemeralExpired } = useEphemeralDestruction();
  const viewOnceQueue = useViewOnceQueue({ conversationId, messages: threadData.messages, viewerId: viewer.id ?? undefined, queryClient });
  const consume = useCallback<ConsumeViewOnceHandler>(
    async (messageId, moment) =>
      consumeViewOnceOptimistic({ conversationId, messageId, moment, online, deps: { ...apiDeps, queryClient, viewOnceQueue } }),
    [online, queryClient, conversationId, viewOnceQueue],
  );

  /**
   * `otherUnread` (#5650, §5 étape 10 ; revue-correction #5793, défaut
   * majeur) — le cache PARTAGÉ de la liste, OBSERVÉ (`useConversationsSnapshot`,
   * `enabled: false` — jamais une requête de plus) plutôt que lu une fois : la
   * liste et le fil partagent le MÊME `QueryClient` (`appQueryClient`,
   * `main.tsx`), donc le compteur suit ce qui s'y écrit. Un `getQueryData()`
   * au premier rendu restait à ZÉRO pour toujours sur un lien direct vers
   * `/c/:id`, où le cache est encore vide.
   *
   * Filtré sur `conversationId` (`threadData.conversationId`), PAS sur `id`
   * (le paramètre de route brut) : les lignes de la liste portent des
   * ObjectIds, jamais un identifiant lisible — sur un lien `/c/<identifiant>`,
   * filtrer par `id` ne retire JAMAIS la conversation ouverte de son propre
   * compte de « non-lu ailleurs ». `conversationId` replie déjà sur `id` tant
   * que la conversation n'est pas résolue (`useThreadData`), donc ce
   * changement est inoffensif pendant le chargement et correct après.
   */
  const listSnapshot = useConversationsSnapshot();
  const otherUnread = useMemo(
    () => (listSnapshot ?? []).filter((c) => c.id !== conversationId).reduce((total, c) => total + unreadOf(c), 0),
    [listSnapshot, conversationId],
  );
  /**
   * `place()` rend des objets NEUFS à chaque appel : sans ce `useMemo`,
   * CHAQUE rendu de l'écran — dont ceux que la scène du fil provoque à
   * chaque changement d'élu — donnait une nouvelle identité à `place` sur
   * les cinquante rangées montées, et le `memo` de `FocalRow` ne
   * court-circuitait JAMAIS (#5648). `messages` est un état, donc son
   * identité ne bouge qu'à l'arrivée d'un message.
   */
  /**
   * `conversationType`/`memberCount` — accesseurs SÛRS, `conversation`
   * pouvant être `undefined` pendant `pending`/`refused`/`error` (F8) : les
   * hooks ci-dessous s'exécutent à CHAQUE rendu (règle des Hooks), y compris
   * ceux-là — leur résultat est sans conséquence tant que le rendu final
   * (plus bas) ne montre pas encore le fil réel. `conversationId` est
   * calculé PLUS HAUT (`threadData.conversationId`, revue-correction #5793) —
   * une seule résolution, jamais recopiée.
   */
  const { languages: readerLanguages, locale: readerLocale } = useReaderLanguages();
  const displayLanguages = useThreadDisplayLanguages(conversation);
  const scope = useMemo(() => readingModeScopeOf(viewer), [viewer.id]);
  /** L'EN-TÊTE DÉPLIÉ ET LA FLAMME MASQUÉE, retenus par conversation (#9031). */
  const header = useHeaderMemory({ scope, conversationId, preview: preview !== undefined });
  const expanded = header.expanded;
  /** Chaque message parti rejoue la flamme du jour sous l'avatar (#9031). */
  const [flameReplay, setFlameReplay] = useState(0);

  /**
   * LA RÉGION LIVE UNIQUE DE L'ÉCRAN (revue #5814, défaut majeur 9) — UN
   * seul possesseur d'état, partagé par `useSend` (« Message envoyé » /
   * « Message non envoyé ») ET `useMessageMenu` (« Message copié », refus de
   * réaction, « Message protégé »…). Avant ce hook, les deux sources
   * portaient chacune son propre état, combinées par `announcement ||
   * messageMenu.actionNotice` : `announcement` n'était jamais remis à `''`,
   * masquant TOUT `actionNotice` pour le reste de la session dès le premier
   * envoi confirmé (mesuré, `recette6.mjs`). Voir `use-live-announcer.ts`.
   */
  const announcer = useLiveAnnouncer();

  /**
   * L'ENVOI (#5813) — `send/perform-send.ts` porte la RÈGLE (débounce,
   * accusé, reprise, upsert idempotent) ; ce hook n'est qu'un abonnement à
   * l'outbox (§ 4.10 de la spécification). La LANGUE d'origine n'est plus
   * figée ici : `send()` la reçoit PAR MESSAGE, décidée par `Composer`
   * (`useComposeLanguage`, #5828) — jamais le rang 1 du Prisme du LECTEUR
   * (`readerLocale`), qui décrit qui LIT, pas qui ÉCRIT.
   */
  const { pending, deliveryOf, startedAtOf, reasonOf, permanentOf, send, retry, discard } = useSend({
    conversationId, conversation,
    viewerId: viewer.id ?? '',
    ...(selfSender === undefined ? {} : { sender: selfSender }),
    announce: announcer.announce,
  });
  /**
   * `messages` COMPOSE le domaine CONFIRMÉ (`threadData.messages`, le cache
   * TanStack) avec les locaux de CETTE session (`pending`, l'outbox) — le
   * même geste qu'avant #5813, `pending` remplaçant `pendingSends`. FUSIONNÉ
   * PUIS TRIÉ par `mergeTimeline` (`lib/grouping.ts`), jamais concaténé —
   * revue-correction #5813, défaut majeur 5 (voir le doc-comment de
   * `mergeTimeline` pour le scénario qu'une concaténation inverse).
   */
  const timeline = useMemo(
    () => mergeTimeline(threadData.messages, pending),
    [threadData.messages, pending],
  );
  /* UN ÉPHÉMÈRE PARTI QUITTE LE FIL (#8900) — pas seulement sa peau : sa
     rangée, son `aria-label`, sa hauteur virtualisée, et le Résumé qui lit
     ce même `messages`. La rangée qui brûle reste le temps de l'effet. */
  const isMine = useCallback((message: Message) => isMineOf(message, viewer.id ?? ''), [viewer.id]);
  const messages = useLivingMessages({ messages: timeline, isMine, destroyingIds, expiredIds });
  const conversationEncryptionMode = conversation?.encryptionMode ?? null;
  useDeviceTranslation({ messages: threadData.messages, readerLanguages: displayLanguages, viewerId: viewer.id ?? '', conversationEncryptionMode });
  useSharedTranslations({ conversationId, messages: threadData.messages, readerLanguages, viewerId: viewer.id ?? '', conversationEncryptionMode });
  const interfaceLanguage = currentInterfaceLanguage();
  const translation = useThreadTranslation({ conversationId, conversation, messages, viewerId: viewer.id ?? '', hasAccount: signedIn });
  const suggestedRepliesEnabled = useSuggestedRepliesEnabledFromCache();
  const { placed, stickerReplyTarget } = useThreadStickerDuos({ messages, translationOf: translation.translationOf, interfaceLanguage, readerLanguage: readerLanguages[0], viewerId: viewer.id ?? '' });
  const group = conversation !== undefined && isGroup(conversation);
  /** LES TROIS QUI PARLENT LE PLUS dans ce qui est chargé (#7830) — groupe seulement. */
  const activeMembers = useMemo(() => (group ? topActiveMembers(messages, viewer.id ?? '') : []), [group, messages, viewer.id]);

  /**
   * LE MODE DE LECTURE (#5566, #7429) — l'ORCHESTRATION ENTIÈRE (instant
   * d'ouverture, préférence collante, décision, capacités, lignes de menu,
   * ligne courante) vit désormais dans `useThreadReadingMode`
   * (`lib/reading-mode/use-thread-reading-mode.ts`) — même doctrine qu'iOS
   * (`Focal/Core/ReadingModeOrchestrator.swift` : « la loi vit ailleurs,
   * l'écran ne fait que la consommer »). `conversation` ENTIÈRE, jamais
   * `conversationId` (qui replie sur le paramètre de route) : voir le
   * doc-comment du hook.
   */
  const reading = useThreadReadingMode({
    store: readingModeStore,
    scope,
    conversation,
    isAnonymous: viewer.isAnonymous,
    nothingToSummarize: useMemo(() => hasNothingToSummarize(messages), [messages]),
  });

  /**
   * LA VIRTUALISATION DU FIL — la seule chose qui tienne un fil de cinq cents
   * messages sur une WebView Android d'entrée de gamme (#5446).
   *
   * Sans elle, cinq cents bulles sont cinq cents sous-arbres montés, mesurés et
   * repeints à chaque défilement. Le symptôme n'est pas une erreur : c'est un
   * fil qui met deux secondes à s'ouvrir puis saccade — exactement la lenteur
   * que la charte du dépôt classe comme un BUG, pas comme une dette.
   *
   * `measureElement` plutôt qu'une hauteur fixe : les bulles n'ont PAS de
   * hauteur commune (un mot contre un paragraphe, une image, un vocal, un
   * séparateur de jour porté par la cellule). Une estimation fixe ferait sauter
   * la barre de défilement à chaque mesure réelle — le défaut le plus visible
   * d'une virtualisation naïve, et celui qu'un banc de bulles identiques ne
   * révèle jamais.
   *
   * Le positionnement est un `translateY`, jamais un `top` : la même discipline
   * que la Lentille — seuls `transform` et `opacity` bougent.
   */
  const scroller = useRef<HTMLElement | null>(null);
  /* L'ANCRE D'UNE PAGE PRÉFIXÉE est tenue par le virtualiseur lui-même, au
     rendu qui l'insère (#9216, #9219) — doc-comment de `useOlderMessages`. */
  const anchorTo = useHeadAnchor(placed[0]?.message.id);
  const virtualizer = useVirtualizer({
    count: placed.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => threadRowEstimateOf({ mode: reading.readingDecision.mode, head: placed[index]?.head ?? false }),
    overscan: 6,
    getItemKey: (index) => (placed[index] === undefined ? index : threadRowKeyOf(placed[index].message)),
    anchorTo,
  });

  /**
   * LA SCÈNE DU FIL (#5648) — l'ÉLECTION d'une rangée au défilement soutenu
   * (Focal seul), plus par la courbe continue qu'iOS a retirée (et le web
   * avec elle) ; le RÉVÉLÉ (heure, coches) vit
   * en Focal ET en Script — `useThreadScene` le monte donc dès que le mode
   * n'est PAS `bubbles` (« densité uniforme, zéro perspective » ne parle
   * que de l'ÉLECTION, jamais du révélé).
   */
  /**
   * `ready` — le cadre `<main ref={scroller}>` n'existe qu'une fois le fil
   * RÉSOLU (les états transitoires plus bas rendent d'autres arbres) et il
   * n'y a de rangée à élire que si le fil en porte : `placed.length > 0`
   * dit les deux à la fois, et RE-DÉCLENCHE la scène au commit où le cadre
   * apparaît — exactement comme l'ancrage bas (`count`, plus bas) le fait
   * déjà pour la même raison.
   */
  const scene = useThreadScene(scroller, { mode: reading.readingDecision.mode, ready: placed.length > 0 });

  /**
   * LE CHROME DU FIL (#5774, travail 3/3) — `host` est l'HÔTE COMMUN de
   * l'en-tête, du fil et du composeur (le conteneur d'écran, tout en bas de
   * ce composant) : c'est LUI qui porte `data-chrome-header`/
   * `data-chrome-composer` (`use-thread-chrome.ts`, hors React), les
   * variables CSS de `chromeStyleVars()`/`backdropStyleVars()`, la pilule
   * de jour collante et le bouton « revenir en bas » — composés par
   * `useThreadChromeSignals` (extrait, budget de taille CLAUDE.md § Code
   * Style : ce fichier l'avait déjà payé une fois, `thread-header.tsx`
   * §revue #5814, `thread-modes.tsx` §#5878).
   */
  const chrome = useThreadChromeSignals({
    scroller,
    mode: reading.readingDecision.mode,
    placed,
    virtualizer,
    messages,
    viewerId: viewer.id ?? '',
    group,
    readerLanguages: displayLanguages,
    noteProgrammaticScroll: scene.noteProgrammaticScroll,
    detached: threadData.detached,
    onReturnToPresent: threadData.returnToPresent,
    conversationId,
  });
  /* Les réserves du défileur s'écrivent sur CET hôte, sans rendu (#22414). */
  const { bottomEdgeRef } = useThreadInsets(chrome.host);
  /* « EST DANS LA CONVERSATION » (#8892) — le fil ouvert s'annonce aux pairs ;
     en aperçu, il ÉPIE et rien n'y est marqué lu avant une réponse (#26258). */
  const peeking = useThreadPresence({ conversationId, preview: preview !== undefined });
  /* … et chaque avatar d'auteur du fil dit qui l'a ouvert — et qui y regarde,
     écoute ou agit en ce moment (#9061), ou regarde en plein écran (#9065). */
  const herePeers = useHereIn(conversationId);
  const activePeers = useActiveIn(conversationId);
  const focusedPeers = useFocusedIn(conversationId);
  useConversationActivity(conversationId, chrome.host);

  /**
   * QUI ÉCRIT — LE ROSTER ENTIER (#6171, § 5 étape 0/2 de la spécification) —
   * extrait dans `lib/view/use-thread-typing.ts` : le magasin de frappe, le
   * port d'émission ET l'ancrage à l'APPARITION (G8, jamais au changement de
   * meneur) y vivent désormais, doc-comment complet là-bas. `thread-modes.tsx`
   * reçoit `typing.typists` (le tableau ENTIER, jamais `typists[0]`, G1) et
   * compose lui-même le libellé (`typingAnnouncement`) et le meneur
   * (`typingLead`).
   */
  const typing = useThreadTyping({
    conversationId,
    viewerId: viewer.id ?? '',
    scroller,
    nearBottom: chrome.nearBottom,
    noteProgrammaticScroll: scene.noteProgrammaticScroll,
  });

  /**
   * LE SAUT DE CITATION ET SA MISE EN ÉVIDENCE (#5566, défaut 10 ; #5695,
   * #7429) — extrait dans `useThreadJump` (`lib/view/use-thread-jump.ts`) :
   * le bouton de citation promettait une navigation par son nom accessible
   * et ne faisait rien ; le SAUT DIFFÉRÉ y vit aussi (les trois sorties du
   * Résumé Vivant appellent `jump.requestJump` avant que `<ol>` soit monté).
   */
  const jump = useThreadJump({
    placed,
    virtualizer,
    noteProgrammaticScroll: scene.noteProgrammaticScroll,
    mode: reading.readingDecision.mode,
    around: threadData.around,
  });

  /**
   * LA COMPOSITION DU FIL — BROUILLON, CITATION, ENVOI (#5695, #6175, #7429)
   * — `useThreadCompose`, un seul hook appelé ICI sans condition (Rules of
   * Hooks). `setReplyTarget` reste exposé au menu et à `summaryExits` ; la
   * citation, d'où qu'elle vienne, ne monte que si la loi du menu l'admet
   * (`webRepliesToMessage`, #11372 : le même lecteur, la même conversation).
   */
  const actionScope = useActionScope({ conversationId, viewer, conversation });
  const sendFailed = (id: string) => deliveryOf(id) === 'failed' && !permanentOf(id);
  const compose = useThreadCompose({
    store: draftStore,
    scope,
    conversation,
    messages,
    readerLanguages: displayLanguages,
    send,
    announce: announcer.announce,
    replyable: (m) => webRepliesToMessage(m, actionScope, { now: Date.now(), failed: sendFailed(m.id) }),
    stickerReplyTarget,
  });
  const composeSend = compose.onSend;
  const returnToPresent = threadData.returnToPresent;
  const sendAndReplayFlame = useCallback(
    (input: Parameters<typeof composeSend>[0]) => {
      /* Un envoi depuis une fenêtre ancrée revient au présent, où il paraît (#7420). */
      returnToPresent();
      composeSend(input);
      noteConversationEngaged(conversationId);
      setFlameReplay((count) => count + 1);
    },
    [composeSend, returnToPresent, conversationId],
  );

  /**
   * LE MENU DU MESSAGE (#5814) — appui long / clic droit / `ContextMenu` sur
   * une rangée ouvrent le rail de réactions et la liste Sélectionner ·
   * Traduire · Copier · Composer · Plus… ; toute la RÈGLE (état, effets)
   * vit dans `useMessageMenu` (`lib/view/use-message-menu.ts`) — cet écran
   * ne fait plus que CÂBLER le JSX sur ce qu'il rend (§5 étape 0 : le budget
   * de taille interdit d'ajouter une seconde machine ici).
   */
  const messageMenu = useMessageMenu({
    conversationId,
    messages,
    readerLanguages,
    displayLanguages,
    readerLocale,
    viewer: actionScope.viewer,
    conversation: actionScope.conversation,
    canTranslate: translation.host.canRequest,
    send: { retry, discard, failed: (id) => deliveryOf(id) === 'failed', permanent: permanentOf },
    reply: compose,
    announce: announcer.announce,
  });
  /**
   * LA VISIONNEUSE DU FIL (#6303) — une tuile touchée dans le fil ouvre la
   * visionneuse de TOUTE la conversation, et « Répondre » y arme la citation de
   * la PIÈCE quand les verdicts du menu l'admettent (#11372) ; valeur STABLE,
   * lue par chaque grille de médias (`Attachments`).
   */
  const threadMedia = useThreadMediaValue({ viewerId: viewer.id ?? '', onReplyToMedia: compose.setReplyToMedia, conversation, actionScope: messageMenu.scope, imaging: { messages, menuContextOf: messageMenu.menuContextOf, setExportFor: messageMenu.setExportFor } });

  /**
   * LES TROIS SORTIES DU RÉSUMÉ VIVANT (#5695, #7429) — miroir
   * `ConversationView.swift:1527-1547` : visage → script + saut sur la
   * PREMIÈRE preuve + pré-adressage ; épisode → script + saut sur son
   * PREMIER message ; « Reprendre le fil » → script + saut sur le PREMIER
   * message d'un AUTRE (jamais du lecteur). Aucun retour automatique. La
   * fabrique elle-même (`summaryExits`, `lib/view/summary-exits.ts`) est une
   * fonction PURE, sans hook — ce qui varie d'un rendu à l'autre lui arrive
   * en PARAMÈTRE (`resumeTarget`, un thunk qui lit `unreadBoundary`/
   * `messages` AU MOMENT du geste, jamais à la construction).
   */
  const exits = summaryExits({
    selectMode: reading.selectReadingMode,
    requestJump: jump.requestJump,
    setReplyTarget: compose.setReplyTarget,
    replyable: messageMenu.replyableOf,
    resumeTarget: () => resumeThreadTarget({ unreadBoundary, messages, viewerId: viewer.id ?? '' }),
  });

  /**
   * **L'HISTORIQUE, À L'APPROCHE DU HAUT** (#6972) — la sentinelle haute, son
   * ancrage et le rejeu d'un refus vivent dans `useOlderMessages`
   * (`lib/view/use-older-messages.ts`, doc-comment complet là-bas : un seul
   * déclencheur, la distance au BAS du contenu comme repère, la TÊTE du fil
   * comme clé d'effet). Cet écran ne fait que CÂBLER ce que le port lui rend
   * — même motif que `useThreadChromeSignals` et `useThreadTyping`.
   */
  const older = useOlderMessages({
    scroller,
    state: threadData.olderState,
    rowCount: placed.length,
    firstMessageId: placed[0]?.message.id,
    fetchOlder: threadData.fetchOlder,
    noteProgrammaticScroll: scene.noteProgrammaticScroll,
  });
  /** … et le PRÉSENT, au pied d'une fenêtre ancrée loin de lui (#7420). */
  const newer = useNewerMessages({ scroller, state: threadData.newerState, rowCount: placed.length, fetchNewer: threadData.fetchNewer });

  /**
   * LE MARQUAGE-LU SANS GESTE (#7201, W1) — ouvrir ce fil, le faire défiler
   * jusqu'au bout et revenir au premier plan avancent la frontière de
   * lecture. `useReadTracking` (`lib/view/use-read-tracking.ts`) pose
   * l'IntersectionObserver et les écouteurs `visibilitychange`/`focus` ; cet
   * écran ne fait que CÂBLER `onMark` vers `markCaughtUp`
   * (`lib/api/receipts.ts`), qui porte la discipline optimiste (override
   * avant réseau, rollback sur refus) — même séparation que `fetchOlder`
   * ci-dessus.
   *
   * La frontière est le dernier message CONFIRMÉ (`threadData.messages`,
   * JAMAIS `messages`/`placed`, qui portent aussi les envois optimistes
   * encore locaux — un id que le serveur ne connaît pas).
   */
  const lastConfirmedMessageId = threadData.messages[threadData.messages.length - 1]?.id;
  /* LA FLAMME-ŒIL (#8304) — la MÊME frontière de lecture dit ce qui a été
     VU ; la sortie du fil retire et consomme (`useAfterReadConsumption`). */
  const afterRead = useAfterReadConsumption({
    conversationId,
    messages: threadData.messages,
    viewerId: viewer.id ?? undefined,
    queryClient,
  });
  const noteAfterReadSeen = afterRead.noteSeenUpTo;
  /* « N (M) 🔥 » (#8906) — l'état serveur relu à l'ouverture du fil. */
  useEngagementRevalidation({ conversationId: conversation?.id, registered: !viewer.isAnonymous, served: conversation !== undefined && servedEngagementOf(conversation) !== undefined });
  const onMarkCaughtUp = useCallback((markedConversationId: string, caughtUpToMessageId: string) => {
    noteAfterReadSeen(caughtUpToMessageId);
    void markCaughtUp({
      conversationId: markedConversationId,
      caughtUpToMessageId,
      deps: { ...apiDeps, store: conversationStore, queryClient },
    });
    /* Le fil lu quitte la barre de notifications, comme sur iOS (#8781). */
    void clearConversationBanners(markedConversationId);
  }, [queryClient, noteAfterReadSeen]);
  /* (W14 #7372) Le suivi de lecture se suspend de lui-même sous une couche
     modale — visionneuse plein écran comprise, que cet écran ne monte pas :
     le registre `lib/view/modal-layers.ts` le sait, l'écran n'a rien à
     recalculer. */
  const readTracking = useReadTracking({
    scroller,
    conversationId,
    /* Une fenêtre détachée du présent n'accuse rien (#7420, `windowIsAtTip` iOS). */
    lastMessageId: threadData.detached ? undefined : lastConfirmedMessageId,
    enabled: placed.length > 0,
    /* Le Résumé ne monte aucune sentinelle : il accuse en partant (#10812). */
    summaryShown: reading.readingDecision.mode === 'summary',
    peeking, layersBeneath: preview === undefined ? 0 : 1,
    onMark: onMarkCaughtUp,
  });

  /**
   * LE PREMIER NON-LU, GELÉ POUR LA SESSION (#7202, S1/D-L2/D-L3) — la loi
   * (gel + calcul) vit dans `lib/view/unread-boundary.ts`, ce hook n'en est
   * que la GLUE ; `threadData.status === 'success'` (jamais
   * `messages.length > 0`) évite de figer `null` à tort si `conversation`
   * résout avant `messages` (doc-comment complet là-bas).
   */
  const unreadBoundary = useUnreadBoundary({
    conversationId,
    ready: threadData.status === 'success',
    conversation,
    confirmedMessages: threadData.messages,
    viewerId: viewer.id ?? '',
  });

  /**
   * UN FIL S'OUVRE EN BAS — SAUF sur le séparateur de non-lus, TOUJOURS, à
   * l'ouverture (D-L2). La loi (décision pure + ancrage DOM/virtualiseur)
   * vit dans `lib/view/use-thread-open-scroll.ts` (#6972, étendu #7202) :
   * extraite d'ici pour le budget de taille de ce fichier (CLAUDE.md § Code
   * Style) et pour que la loi du séparateur ait son propre fichier, comme
   * demandé par le cadrage de W3.
   */
  useThreadOpenScroll({
    scroller,
    conversationId,
    placed,
    unreadBoundary,
    ready: threadData.status === 'success',
    virtualizer,
    onProgrammaticScroll: scene.noteProgrammaticScroll,
    /* #9294 — l'adresse qui nomme un message (`?message=`) ouvre le fil sur lui, par le saut de la citation. */
    anchorMessageId: preview === undefined ? threadAnchorOf(route?.search) : null,
    onAnchor: jump.requestJump,
    followTail: threadData.around.target === null, nearBottom: chrome.nearBottom, viewerId: viewer.id ?? '',
  });

  /**
   * LES TROIS ÉTATS AVANT LE RENDU RÉEL (#5650, F5/F8/§5 étape 10) — TOUS les
   * HOOKS ci-dessus se sont déjà exécutés (règle des Hooks : jamais un hook
   * après un retour anticipé) ; tout ce qui suit est du calcul SIMPLE, en
   * sécurité derrière ce garde. `refused` prime sur `error` (un id 403/404
   * reste un refus, jamais une panne réseau à réessayer) ; `pending` couvre
   * aussi le cas défensif `conversation === undefined` — la narrowing
   * TypeScript qui suit rend `conversation` NON-optionnel pour le reste de
   * la fonction.
   */
  const inPreview = preview !== undefined;
  if (threadData.status === 'refused') return <ThreadRefused preview={inPreview} />;
  if (threadData.status === 'error') return <ThreadError onRetry={threadData.refetch} isPending={threadData.refetching} preview={inPreview} />;
  if (threadData.status === 'pending' || conversation === undefined) return <ThreadSkeleton preview={inPreview} />;

  const title = titleOf(conversation, viewer.id ?? '');
  const accent = accentOf(conversation);
  /** Le `Participant` du lecteur DANS cette conversation — distinct de
   * `viewer` (l'identité résolue par `resolveViewer`, ci-dessus) : celui-ci
   * porte la charge que `sender` exige (avatar, présence…), jamais confondu
   * avec « qui lit ». Calculé plus haut (`viewerParticipant`, avant les
   * retours anticipés) : `useSend` (#5813) en a besoin AVANT que `conversation`
   * ne soit narrowée non-optionnelle ici. */

  return (
    /* `h-app` (`100dvh` moins le clavier qui recouvre, #10005) +
       `overflow-hidden`, et NON `min-h-dvh` : c'est ce qui fait la
       difference entre une PAGE (le document entier defile, le composeur suit)
       et une APPLICATION (seule la zone des messages defile, l'en-tete et le
       composeur sont des bords fixes). Avec `min-h-dvh` le composeur recouvrait
       les derniers messages — le defaut le plus visible du premier rendu.

       PLUS DE COLONNE FLEX, ET PLUS DE `pt-safe` ICI (#6213). Les trois pièces
       étaient des FRÈRES DE FLUX — en-tête, défileur, composeur — donc le
       défileur était BORNÉ par ses voisins et leurs arêtes TRANCHAIENT le
       contenu (capture porteur du 2026-09-12). iOS pose l'inverse : la liste
       court de bord PHYSIQUE à bord physique (`.ignoresSafeArea(.container,
       edges: [.top, .bottom])`, `ConversationView.swift:1873`), le chrome
       FLOTTE au-dessus, et les réserves sont des marges INTÉRIEURES du
       défileur (`topInset`/`bottomInset`, :1552-1556) — c'est ce que
       `lib/view/thread-insets.ts` calcule et que `useThreadInsets` pose ici.

       L'encoche haute descend donc avec elles : elle est portée par le
       défileur (`--thread-pad-top`) ET par la bande flottante (`pt-safe`,
       `components/thread-header.tsx` — son dernier bord fixe en haut), jamais
       par cette racine, qui doit rester exactement haute de `100dvh` pour que
       le contenu puisse transiter sous la bande. */
    <ThreadMediaContext.Provider value={threadMedia}>
    <HerePeersContext.Provider value={herePeers}>
    <ActivePeersContext.Provider value={activePeers}>
    <FocusedPeersContext.Provider value={focusedPeers}>
    <AuthorContexts viewer={viewer} participants={conversation?.participants}>
    <div
      ref={chrome.host}
      className={`thread-root relative ${preview === undefined ? 'h-app' : 'h-full'} overflow-hidden`}
      style={{ ...withAccent(accent), ...personalBubbleVars(conversation), ...chromeStyleVars(), ...backdropStyleVars() } as CSSProperties}
    >
      <ConversationBackdrop conversation={conversation} accent={accent} />
      <ThreadHeader
        title={title}
        accent={accent}
        conversation={conversation}
        viewerId={viewer.id ?? ''}
        group={group}
        storyRingOf={storyRingOf}
        activeMembers={activeMembers}
        otherUnread={otherUnread}
        expanded={expanded}
        onToggleExpanded={header.toggleExpanded}
        flameDismissed={header.flameDismissed}
        onDismissFlame={header.dismissFlame}
        flameReplay={flameReplay}
        onOpenDetails={openDetails}
        readingMenuRows={reading.readingMenuRows}
        onSelectReadingMode={reading.selectReadingMode}
        preview={preview !== undefined}
        onJumpToMessage={jump.requestJump}
        composing={chrome.composerEngaged}
      />
      {/*
        L'ANNONCE LECTEUR D'ÉCRAN (#5813, § 6.3 ; #5814, § 5 étape 5 ;
        revue #5814, défauts majeurs 9/10) — UN SEUL texte
        (`announcer.text`, `use-live-announcer.ts`), DEUX rendus : ce nœud
        visuellement masqué pour VoiceOver/NVDA, et la pilule VISIBLE
        au-dessus du composeur plus bas. Avant l'unification, `announcement
        || messageMenu.actionNotice` masquait tout `actionNotice` après le
        premier envoi confirmé — voir `use-live-announcer.ts`.
      */}
      <div role="status" aria-live="polite" className="offscreen">
        {announcer.text}
      </div>

      {/*
        L'ENVELOPPE DU DÉFILEUR (#5774, travail 3/3) — `position: relative`
        entre le header et le composeur : la pilule de jour et le bouton
        « revenir en bas » sont des FRÈRES ABSOLUS de `<main>`, jamais des
        DESCENDANTS — un enfant `position: absolute` d'un conteneur qui
        défile DÉFILE AVEC LUI (il reste dans le flux de rendu de son
        ancêtre positionné) ; posés ICI, ils restent ancrés au VIEWPORT du
        défileur, borné par le header au-dessus et le composeur en dessous
        (« la géométrie fait le travail », §1.5 de la spécification).
      */}
      <DayPill label={chrome.dayPillLabel} headerExpanded={expanded || preview !== undefined} />
      {preview === undefined ? <ActAdvanceOnSend sent={flameReplay} /> : null}
      <main
          id={preview === undefined ? 'contenu' : undefined}
          ref={scroller}
        /* `tabIndex={-1}` — focalisable PROGRAMMATIQUEMENT (jamais dans
           l'ordre de tabulation naturel) : c'est ce qui permet à `PageUp` /
           `PageDown` de défiler CE conteneur au clavier — l'intention que
           `reading-mode/scene.ts` écoute (`keydown`, D-15) — sans ajouter un
           arrêt de tabulation superflu au parcours normal (#5648 §4.5). */
        tabIndex={-1}
        /*
          PAS de `justify-end` ici, et c'est mesuré : avec
          `justify-content: flex-end`, un enfant plus haut que le conteneur
          déborde par le HAUT — et ce débordement-là n'est PAS atteignable au
          défilement. Relevé : un `<ol>` de 46 175 px dans un `<main>` dont
          `scrollHeight` valait 708, exactement sa hauteur visible. Le fil
          entier était injoignable, sans la moindre erreur.
          L'ancrage en bas se fait donc par `margin-block-start: auto` sur la
          liste : même effet quand le contenu est court, et un débordement
          normal quand il est long.
        */
        /*
          `absolute inset-0` — LE DÉFILEUR EST L'ÉCRAN (#6213), et les deux
          bandes de chrome flottent au-dessus de lui. Ses réserves sont des
          marges INTÉRIEURES (`--thread-pad-top`/`--thread-pad-bottom`,
          `lib/view/thread-insets.ts`), miroir exact des `contentInset` d'iOS :
          le contenu TRANSITE sous la bande au lieu de s'arrêter à son arête,
          et l'escamotage du chrome (#5774) découvre enfin du contenu au lieu
          de libérer du vide.

          `pt-2`/`pb-2` ont disparu avec la borne : la respiration basse est
          désormais le `+16` d'iOS, porté par la loi (`LIST_BOTTOM_BREATH`),
          et la haute est l'encoche.
        */
        className="thread-column scrollbar-none absolute inset-0 flex flex-col overflow-y-auto px-3.5"
        /*
          LES COTES DE LA SCÈNE DU FIL (#5648) — la SEULE porte par laquelle
          `reading-mode/metrics.ts::sceneStyleVars()` atteint le CSS,
          héritées par chaque rangée `[data-row]` en dessous
          (`focal-focus-overlays.tsx`, `app.css`). `--accent` hérite déjà de
          la racine (`withAccent`, sur le conteneur d'écran) — inutile de la
          reposer ici, une variable CSS traverse les nœuds intermédiaires
          sans qu'ils la déclarent.
        */
        style={{ ...sceneStyleVars(), paddingTop: 'var(--thread-pad-top)', paddingBottom: 'var(--thread-pad-bottom)' }}
      >
        {/*
          `flexShrink: 0` n'est PAS une précaution : `<main>` est un conteneur
          flex, et un enfant de hauteur explicite y est COMPRIMÉ dès que la
          somme dépasse la place. Mesuré sans lui : 2 137 px de contenu pour
          cinq cents messages — la liste tenait dans un écran, le fil ne
          pouvait plus s'ancrer en bas, et rien n'avait l'air cassé puisque les
          cellules se rendaient. C'est le MÊME défaut que la Lentille avait
          payé sur ses rangées ; il est venu deux fois parce qu'il ne se voit
          ni au type-check ni à l'œil, seulement à la mesure.
        */}
        <ConversationDetailsContext.Provider value={openDetails}>
          <AfterReadSeenContext.Provider value={peeking ? null : afterRead.noteSeen}>
          <WorldParticipantCardHost conversationIdentifier={conversation?.identifier}>
          <MessageTranslationContext.Provider value={translation.host}>
          <ThreadModes
            mode={reading.readingDecision.mode}
            viewer={viewer}
            summary={{
              conversation, messages, windowCoversUnread,
              onReplyToPerson: exits.onReplyToPerson,
              onOpenEpisode: exits.onOpenEpisode,
              onResumeThread: exits.onResumeThread,
              entryMenu: exits.entryMenu,
            }}
            placed={placed}
            virtualizer={virtualizer}
            scene={scene}
            readerLanguages={displayLanguages}
            group={group}
            storyRingOf={storyRingOf}
            highlightedId={jump.highlightedId}
            highlightedPieceId={jump.highlightedPieceId}
            expiredIds={expiredIds}
            destroyingIds={destroyingIds}
            jumpToMessage={jump.jumpToMessage}
            consume={consume}
            onEphemeralExpired={onEphemeralExpired}
            deliveryOf={deliveryOf}
            startedAtOf={startedAtOf}
            reasonOf={reasonOf}
            permanentOf={permanentOf}
            retry={retry} retryableOf={messageMenu.retryableOf} discard={messageMenu.discard} discardableOf={messageMenu.discardableOf}
            displayLanguageOf={messageMenu.displayLanguageOf}
            myReactionsOf={messageMenu.myReactionsOf}
            selection={messageMenu.selection}
            onRowTap={messageMenu.onRowTap}
            longPress={messageMenu.longPress}
            swipeActionsOf={messageMenu.swipeActionsOf}
            onSwipeAction={messageMenu.onMenuAction}
            onReact={messageMenu.onMenuReact} reactableOf={messageMenu.reactableOf} onExpandReactions={messageMenu.setReactionSheetFor}
            onOpenDetail={messageMenu.setDetailFor}
            typists={typing.typists}
            typistAvatarOf={typistAvatarOf}
            accent={accent}
            older={{ state: older.state, sentinelRef: older.sentinelRef }}
            newer={newer}
            readTrackingSentinelRef={readTracking.sentinelRef}
            unreadSeparatorMessageId={unreadBoundary?.firstUnreadId ?? null}
            unreadCount={unreadBoundary?.unreadCount ?? 0}
          />
          </MessageTranslationContext.Provider>
          </WorldParticipantCardHost>
          </AfterReadSeenContext.Provider>
        </ConversationDetailsContext.Provider>
      </main>
      <OlderLoadIndicator state={older.state} onRetry={older.retry} />

      <ThreadReturnToBottom chrome={chrome} windowLoading={threadData.windowLoading} newerState={threadData.newerState} typists={typing.typists} typistAvatarOf={typistAvatarOf} />

      <NoticePill text={announcer.text} />

      {/*
        LE COMPOSEUR NE SE MONTE JAMAIS EN RÉSUMÉ (revue-correction #5813,
        défaut BLOQUANT 4) — miroir du recouvrement iOS : `LivingSummaryHost`
        est posé à `zIndex(80)`, AU-DESSUS du composeur (`zIndex(60)`,
        `ConversationView.swift:1409-1418, 1516, 1967`), donc rien n'y est
        jamais tapé ni envoyé. L'écran Résumé ne rend AUCUNE rangée de
        message (`readingDecision.mode === 'summary'`, plus haut) : un
        composeur monté ici enverrait un message RÉEL — la passerelle
        confirmerait, `aria-live` dirait « Message envoyé » — sans qu'aucune
        bulle ne l'affiche nulle part avant le prochain chargement complet du
        fil. Le Résumé porte déjà son geste de sortie, « Reprendre le fil »
        (`onResumeThread`) : composer d'abord.
      */}
      {/*
        LE BORD BAS, ET LA SEULE PIÈCE MESURÉE DE L'ÉCRAN (#6213) — cette
        enveloppe existe TOUJOURS, même vide (Résumé Vivant) : c'est elle que
        `useThreadInsets` observe, et un nœud qui se démonte emporterait son
        `ResizeObserver` avec lui. Sa hauteur devient la réserve basse du
        défileur, exactement comme `updateComposerHeight` alimente
        `bottomInset` côté iOS (`ConversationView.swift:2013-2019`).

        `absolute bottom-0` : le composeur FLOTTE au-dessus du fil (iOS
        `zIndex(50)`), il ne le borne plus. C'est ce qui permet à la dernière
        bulle de sortir de l'écran par le bord pendant le geste au lieu de
        s'arrêter net sur la pilule de langue — le défaut de la capture.
      */}
      <div ref={bottomEdgeRef} className="absolute inset-x-0 bottom-0 z-20">
      {reading.readingDecision.mode === 'summary' ? null : messageMenu.selection !== null ? (
        /* LE MODE SÉLECTION REMPLACE LE COMPOSEUR (#5814, question 5) —
           miroir `ConversationView.swift:1986` : jamais les deux à la fois. */
        <SelectionToolbar
          count={messageMenu.selection.ids.length}
          onEnd={messageMenu.onEndSelection}
          onCopy={messageMenu.selectionOffers.copy ? () => messageMenu.onCopySelection(placed) : null}
          /* `placed` porte l'ordre du FIL — c'est lui qui ordonne les N
             transferts, jamais l'ordre des coches (#5866). */
          onForward={messageMenu.selectionOffers.forward ? () => messageMenu.onForwardSelection(placed) : null}
          onDelete={messageMenu.selectionOffers.delete ? () => messageMenu.onDeleteSelection(placed) : null}
        />
      ) : (
        /*
          LE COMPOSEUR ENGAGÉ (#5774, travail 3/3) — équivalent structurel
          des exceptions iOS `isEmojiPanelOpen`/`hasMentionSuggestions`
          (`ConversationView.swift:2124-2141`, « on ne retire pas l'outil en
          main ») : le focus sur l'ENVELOPPE, lu par bulle native
          (`onFocus`/`onBlur`), en est le signal. `relatedTarget` : un focus qui reste À L'INTÉRIEUR de
          l'enveloppe (bascule micro → champ, ouverture du tiroir de pièces
          jointes) ne désengage rien.
        */
        /* La barre est transparente ; sa plaque de verre ne paraît que sous une bande ou un panneau (#25712,
           `ThreadComposerChrome`). Jamais un dégradé de masquage (#6537). */
        <ThreadWriteLock conversationId={conversationId} conversation={conversation} messages={threadData.messages} viewerId={viewer.id ?? ''} title={title}>
        <ThreadComposerChrome onFocus={chrome.onComposerFocus} onBlur={chrome.onComposerBlur} fold={{ conversationId }} suggestions={{ conversation, messages, viewer, readerLanguage: readerLanguages[0], displayLanguages, chosenOf: messageMenu.displayLanguageOf, anchorShown: chrome.nearBottom, encryptionMode: conversationEncryptionMode, enabled: suggestedRepliesEnabled }}>
          <MessageEditDock edit={compose.edit}>
          <Composer
            onSend={sendAndReplayFlame}
            onTextChange={typing.onTextChange}
            draft={compose.initialDraft}
            stickyProtection={compose.stickyProtection}
            /* `replyToId` COMPOSÉ PAR `useThreadCompose` (#6175, #7429) — `Composer` ne connaît que la citation PRÉ-ADRESSÉE. */
            onDraftChange={compose.reportComposerDraft}
            {...compose.ports}
            translationOffer={translation.conversationOffer}
            {...composerAccess}
            {...(compose.replyTo
              ? { replyTo: compose.replyTo, onCancelReply: compose.onCancelReply, imposedProtection: compose.imposedProtection }
              : {})}
          />
          </MessageEditDock>
        </ThreadComposerChrome>
        </ThreadWriteLock>
      )}
      </div>

      <ConversationDetailsPortal
        open={detailsOpen}
        conversation={conversation}
        title={title}
        accent={accent}
        viewerId={viewer.id ?? ''}
        storyRingOf={storyRingOf}
        deps={apiDeps}
        origin={publicWebOrigin(window.location.origin)}
        onClose={() => setDetailsOpen(false)}
        onJumpToMessage={(messageId) => {
          setDetailsOpen(false);
          jump.requestJump(messageId);
        }}
        onRequestDeparture={
          signedIn ? (kind) => requestDeparture({ conversationId: conversation.id, kind, returnToList: true }) : undefined
        }
        readingMode={appearanceReadingModeOf(reading, apiConfig.readingModesEnabled)}
      />

      <ThreadMessageSheets
        messageMenu={messageMenu}
        messages={messages}
        translation={translation.host}
        encryptionMode={conversationEncryptionMode}
        conversationId={conversationId}
        viewerId={viewer.id ?? ''}
        viewerName={viewer.displayName}
        viewerHandle={viewer.handle}
        conversationTitle={title}
        announce={announcer.announce}
      />
    </div>
    </AuthorContexts>
    </FocusedPeersContext.Provider>
    </ActivePeersContext.Provider>
    </HerePeersContext.Provider>
    </ThreadMediaContext.Provider>
  );
}
