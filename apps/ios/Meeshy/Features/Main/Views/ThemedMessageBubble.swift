// MARK: - Themed Message Bubble — composition orchestrator
//
// A thin orchestrator: it owns the public init API (preserved
// unchanged for every call site), the local @State ledger, and the kind
// dispatch. Every rendering decision lives in a sub-view under
// `Views/Bubble/`.
//
// Kind dispatch (mirrors legacy `body`):
//   - `.deleted`         → `BubbleDeletedView`
//   - `.viewOnceSealed` / `.viewOnceOpened` → `BubbleViewOnceSealedView`
//   - `.ephemeralExpired`→ `EmptyView`
//   - `.standard` + `content.sticker` → `BubbleSticker` (Bubble/BubbleSticker.swift)
//   - `.standard`        → `BubbleStandardLayout` (Bubble/BubbleStandardLayout.swift)
//
// State ownership: this view keeps the @State for sheets, fullscreen
// presentations, share URLs, and the lifecycle controllers (ephemeral timer,
// blur reveal). They are forwarded to `BubbleStandardLayout` as
// `@Binding`/`@ObservedObject` so the orchestrator stays a leaf-friendly
// composition without state ownership chaos. The flag-strip language
// selection is VM-owned (passed as inputs + change callbacks) so it flows
// through the Equatable gate; unwired call sites fall back to a local @State.
//
// Equatable: the wrapper Equatable gates body re-evaluation — when this
// returns true, SwiftUI skips body entirely, and the sub-view Equatables
// never fire. Therefore this comparison must include EVERY input that can
// change the rendered output without bumping `message.updatedAt`. Granular
// sub-view Equatables (BubbleBackground, BubbleQuotedReply,
// BubbleExpandableText, BubbleReactionsOverlay, …)
// provide secondary invalidation only AFTER body re-runs. Inputs that piggy-
// back on `updatedAt` bumps (content, isEdited, pinnedAt, expiresAt, etc.)
// are intentionally NOT compared here — `updatedAt` covers them.

import SwiftUI
import Combine
import MapKit
import MeeshySDK
import MeeshyUI

/// **Le double tap est le geste de la barre de réaction rapide.**
///
/// Écrit comme une fonction PURE de la nature de la bulle plutôt qu'en `if`
/// dans le corps de la vue : c'est ce qui le rend mesurable, et ce qui empêche
/// la seconde surface — les cellules média — d'en écrire une deuxième version.
/// Deux gestes identiques gouvernés par deux conditions distinctes divergent au
/// premier ajustement de l'une, en silence.
///
/// **Le geste ne remplace rien.** Il coexiste avec le simple tap (plein écran
/// d'un média) et l'appui long (menu complet) : il ne fait qu'ajouter un chemin
/// COURT vers ce que la capsule « + » ouvrait déjà, et il passe par le MÊME
/// rappel (`onAddReaction`) — donc par le même ancrage de barre, résolu en
/// UIKit avec le cadre de la cellule.
nonisolated enum QuickReactionGesture {

    /// `true` seulement pour une bulle STANDARD.
    ///
    /// Les quatre autres natures n'ont rien à réagir, et le geste y ouvrirait
    /// une barre dont le serveur refuserait l'effet — un contrôle qui a l'air
    /// de marcher, ce que la loi 4 de la doctrine composer interdit :
    ///
    /// - `.deleted` — le contenu n'existe plus ;
    /// - `.viewOnceOpened` — une vue unique déjà ouverte n'a plus de contenu ;
    /// - `.ephemeralExpired` — le message n'est plus là ;
    /// - `.system` — un avis n'est la parole de personne ;
    /// - `.viewOnceSealed` — le toucher d'une vue unique l'OUVRE :
    ///   un second geste sur la même puce ne doit rien faire d'autre.
    static func acceptsDoubleTap(kind: BubbleContent.Kind) -> Bool {
        switch kind {
        case .standard:
            return true
        case .deleted, .viewOnceOpened, .viewOnceSealed, .ephemeralExpired, .system:
            return false
        }
    }
}

/// Le geste lui-même, en TYPE NOMMÉ plutôt qu'en chaîne posée dans le corps.
///
/// Deux raisons, et la seconde a déjà coûté un crash au dépôt :
///
/// 1. le geste s'applique à DEUX surfaces (la bulle, puis les cellules média) :
///    un type le rend applicable sans le recopier ;
/// 2. chaque modificateur empilé dans une fermeture de `body` enrichit le type
///    générique que SwiftUI doit copier, et la copie de témoin devient récursive
///    assez profondément pour épuiser la pile — le débordement par PROFONDEUR DE
///    TYPE déjà payé sur la zone de description. Un type nommé referme
///    cette profondeur derrière un seul `some View`.
///
/// `isEnabled` plutôt qu'un `if` chez l'appelant : une branche conditionnelle
/// dans un `@ViewBuilder` change l'IDENTITÉ de la vue, ce qui recrée son état à
/// chaque bascule. Ici l'identité est stable et seule la reconnaissance du geste
/// s'éteint.
///
/// Le double toucher d'une pièce ouvre le menu de CETTE pièce (`piece`,
/// #25118, #25301) ; d'une pièce qui n'a pas d'aperçu à elle (seule ou
/// protégée), il passe à la rangée, qui ouvre le menu du message entier. Hors
/// du fil, sans menu à ouvrir, il garde le sélecteur de réaction de la pièce.
struct QuickReactionDoubleTap: ViewModifier {

    let isEnabled: Bool
    var piece: String? = nil
    let onOpen: () -> Void
    @Environment(\.messagePieceLongPress) private var openPiece

    private var pieceMenu: (() -> Void)? {
        guard let piece, let openPiece else { return nil }
        return { MessagePressIntent.openMenu { openPiece(piece) } }
    }

    func body(content: Content) -> some View {
        let menu = pieceMenu
        return content.gesture(
            TapGesture(count: 2).onEnded {
                if let menu { return menu() }
                guard isEnabled else { return }
                onOpen()
            },
            including: QuickReactionDoubleTap.claimsDoubleTap(piece: piece) ? .all : .subviews
        )
        .accessibilityActions {
            if isEnabled {
                Button(String(localized: "a11y.main.bubble.quickReact", bundle: .main)) { onOpen() }
            }
        }
    }

    /// La tuile garde le double toucher seulement pour une pièce qui a son
    /// aperçu : sinon il revient à la rangée et à son menu.
    static func claimsDoubleTap(piece: String?) -> Bool {
        piece != nil
    }
}

struct ThemedMessageBubble: View {
    @Environment(\.announcesCapture) private var announcesCapture // #9617 — la surface annonce-t-elle sa capture ?
    @Environment(\.bubbleSkin) private var skin
    // MARK: - Public init API (preserved unchanged for all call sites)

    let message: Message
    let contactColor: String
    /// Active conversation members EXCLUDING me (the sender) — the denominator
    /// for the WhatsApp-style all-or-nothing delivery indicator. Defaults to `1`
    /// so preview / overlay / onboarding call sites render as a 1:1 (the stored
    /// status is trusted verbatim). The live conversation list passes the real
    /// recipient count so a group's ✓✓ / read only lights up once ALL received.
    var recipientCount: Int = 1
    var isDirect: Bool = false
    var isDark: Bool = ThemeManager.shared.mode.isDark
    var transcription: MessageTranscription? = nil
    var translatedAudios: [MessageTranslatedAudio] = []
    var textTranslations: [MessageTranslation] = []
    var preferredTranslation: MessageTranslation? = nil
    /// Langue audio préférée, résolue par l'hôte (`MessageListViewController`)
    /// une fois par configuration de cellule. `nil` ⇒ résolution locale
    /// (anciens sites d'appel) — mais JAMAIS à chaque body : voir `body`.
    var preferredAudioLangCode: String? = nil
    var showAvatar: Bool = true
    var presenceState: PresenceState? = nil
    /// L'auteur a l'écran de CETTE conversation ouvert — résolu par
    /// l'hôte, jamais lu ici sur `PresenceManager`.
    var senderIsHere: ConversationHere = .absent
    var senderMoodEmoji: String? = nil
    var senderStoryRingState: StoryRingState = .none
    /// Toucher la pastille d'humeur de l'auteur — l'hôte ouvre la bulle
    /// d'humeur (emoji + texte) à l'ancre remise. Hors `==` : une fermeture.
    var onSenderMoodTap: ((CGPoint) -> Void)? = nil
    var onViewStory: (() -> Void)? = nil
    var onAddReaction: ((String) -> Void)? = nil
    var onToggleReaction: ((String) -> Void)? = nil
    var onOpenReactPicker: ((String) -> Void)? = nil
    var onShowInfo: (() -> Void)? = nil
    var onShowReactions: ((String) -> Void)? = nil
    /// Tap sur les coches de livraison -> ouvre le sheet detail sur "Vues".
    var onShowReadStatus: ((String) -> Void)? = nil
    var onRetry: ((String) -> Void)? = nil
    var onReplyTap: ((String) -> Void)? = nil
    var onStoryReplyTap: ((String) -> Void)? = nil
    var onMediaTap: ((MessageAttachment) -> Void)? = nil
    /// LOI DES ZONES — les deux portes de la citation : ZONE 1
    /// (avatar de l'auteur cite -> profil) et ZONE 2 (miniature ou icone de
    /// lecture -> media en plein ecran). Descendues jusqu'a
    /// `BubbleQuotedReply` ; `nil` sur les surfaces sans hote de resolution
    /// (apercus, onboarding), qui gardent la seule zone 3.
    var onQuotedAuthorTap: ((ReplyReference) -> Void)? = nil
    var onQuotedMediaTap: ((ReplyReference) -> Void)? = nil
    var onConsumeViewOnce: ((String, @escaping (Bool) -> Void) -> Void)? = nil
    /// BUG2 A' — réaction par-image (attachmentId, emoji).
    var onReactToAttachment: ((String, String) -> Void)? = nil
    var onShowTranslationDetail: ((String) -> Void)? = nil
    /// Phase 5 wiring (audio playback persistence): forwarded to
    /// `AudioBubbleRouter` so a tap on the play button of an audio bubble
    /// routes through `ConversationViewModel.playAudio(attachmentId:)`,
    /// which builds the queue and asks the shared coordinator to start.
    /// Nil-default keeps preview / overlay call sites unchanged.
    var onPlayAudio: ((String) -> Void)? = nil
    var allAudioItems: [ConversationViewModel.AudioItem] = []
    /// Tranche de `allAudioItems` pour CE message (`ConversationViewModel.audioItemsByMessageId`) : `==` la balaie en O(k) au lieu d'un O(N) sur toute la conversation.
    var messageAudioItems: [ConversationViewModel.AudioItem] = []
    /// Cold-open (F1) : nom de conversation / file "à suivre" — forwardés
    /// jusqu'à `AudioMediaView` (`BubbleStandardLayout` -> `AudioMediaView`/
    /// `AudioStackView`) pour que le plein écran audio ouvert SANS
    /// lecture déjà active porte la même carte Now Playing / avance auto que
    /// `ConversationViewModel.playAudio(attachmentId:)`. `nil`-default garde
    /// les surfaces sans conversation (previews) inchangées.
    var conversationName: String? = nil
    var audioQueueTailProvider: ((String) -> [QueuedAudio])? = nil
    var onScrollToMessage: ((String) -> Void)? = nil
    /// Tap on a call-summary notice → re-initiate (call back) the same media
    /// type with the conversation peer. Routed by the conversation layer to
    /// `CallManager.startCall`.
    var onCallBack: ((CallSummaryMetadata) -> Void)? = nil
    var onLongPressCallDetail: (() -> Void)? = nil
    var activeAudioLanguage: String? = nil
    var isLastInGroup: Bool = true
    /// Vrai uniquement pour le dernier message reçu (non envoyé par moi) — limite l'icône réaction
    var isLastReceivedMessage: Bool = false
    /// Vrai uniquement pour le dernier message envoyé par moi — drives the
    /// `shouldShowIdentityBar` decision symmetrically to received messages.
    var isLastSentMessage: Bool = false
    var mentionDisplayNames: [String: String] = [:]
    var highlightSearchTerm: String? = nil
    /// `true` while the server edit round-trip is in flight. Drives the
    /// "Enregistrement..." badge next to the "modifie" indicator so the
    /// user never wonders whether their edit landed.
    var isEditSaving: Bool = false
    /// `true` when we have a locally-recorded edit history available for
    /// the "View edits" affordance in the detail sheet.
    var hasEditHistory: Bool = false
    var activeVideoURL: String? = nil
    var currentUserId: String = ""
    /// Ce que la personne lit et ce que l'écran a le droit de demander ; `nil` : aucune action de traduction.
    var translationOffer: TranslationOffer? = nil

    // MARK: - Language selection (VM-owned when wired, local @State fallback)
    //
    // The flag-strip selection is not two private `@State`s here — that
    // is precisely what would make the Equatable re-render gate unsafe (`==`
    // can't see another instance's @State; on iOS 18+ the gate then swallows
    // the flag tap). The conversation
    // list passes the selection as plain INPUTS (snapped from
    // `ConversationViewModel.bubbleLanguageSelections[messageId]`) plus
    // change callbacks, so the values flow through `==` and a tap round-trips
    // VM → targeted reconfigure → fresh inputs. Call sites that don't wire
    // the callbacks (overlay copies, onboarding demos, previews) fall back to
    // a local @State so their flag taps keep working.
    var activeDisplayLangCode: String? = nil
    var onSetActiveDisplayLanguage: ((String?) -> Void)? = nil
    /// **Une suite porte UNE marque de traduction** (#26424) : le fil dit si cette bulle est son porteur, le DERNIER
    /// message traduisible (`MessageGroupFlagCarrier`). Hors du fil (menu d'appui long, aperçus), elle porte la sienne.
    var carriesGroupLanguageFlags: Bool = true
    /// La marque de la suite, quand elle dit la demande d'un AUTRE de ses membres (#26433) ; `nil` : elle dit l'action de cette bulle.
    var suiteMark: TranslationSuite.Mark? = nil
    /// Le toucher de la marque dans le fil : la langue vaut pour toute la suite du porteur ; `nil` rend l'original.
    var onSetActiveDisplayLanguageForGroup: ((String?) -> Void)? = nil

    /// Tap on the sender avatar/name → open this user's profile. Replaces the
    /// former `@EnvironmentObject Router` dependency, which made EVERY visible
    /// bubble re-render on EVERY Router publish (navigation, deep links).
    var onOpenProfile: ((ProfileSheetUser) -> Void)? = nil
    /// Appui long sur un avis d'arrivée — ouvre la fiche de l'arrivant par son
    /// `Participant.id`. Distinct de `onOpenProfile`, qui présente un COMPTE :
    /// l'avis mène toujours à la fiche de participation, quelle que soit la
    /// porte empruntée.
    var onOpenParticipantProfile: ((String) -> Void)? = nil
    /// « dis-lui salut » (#16338) — l'id de l'avis d'arrivée touché.
    var onGreetArrivals: ((String) -> Void)? = nil
    var voiceConsentMissing: Bool = false
    var onTapConsentNotice: (() -> Void)? = nil
    /// Rendu « standalone » (aperçu du `.contextMenu` natif) : supprime les
    /// `Spacer` d'alignement de la row pour que la vue épouse la LARGEUR de la
    /// bulle. Le platter système de l'aperçu coïncide alors avec la bulle elle-
    /// même — pas de grand « card » pleine largeur.
    /// Défaut `false` : la cellule live garde son alignement isMe / reçu.
    var standalone: Bool = false

    @State private var localActiveDisplayLangCode: String? = nil

    private var resolvedActiveDisplayLangCode: String? {
        onSetActiveDisplayLanguage != nil ? activeDisplayLangCode : localActiveDisplayLangCode
    }

    /// L'offre que cette bulle montre à son pied : celle du porteur de la suite, aucune pour ses autres membres, qui
    /// suivent son toucher (#26424).
    static func carriedOffer(_ offer: TranslationOffer?, carriesGroupFlags: Bool) -> TranslationOffer? {
        carriesGroupFlags ? offer : nil
    }

    /// La langue à montrer ; `nil` : l'original. Dans le fil, le toucher vaut pour la suite ; ailleurs, pour ce message.
    private func showLanguage(_ language: String?) {
        if let onSetActiveDisplayLanguageForGroup { return onSetActiveDisplayLanguageForGroup(language) }
        if let onSetActiveDisplayLanguage { return onSetActiveDisplayLanguage(language) }
        localActiveDisplayLangCode = language ?? message.originalLanguage
    }

    // MARK: - State (forwarded as bindings to BubbleStandardLayout)

    @State private var selectedProfileUser: ProfileSheetUser?
    @State private var showShareSheet = false
    @State private var shareURL: URL? = nil
    @State private var fullscreenAttachment: MessageAttachment? = nil
    @State private var showCarousel: Bool = false
    @Environment(\.carouselPresentation) private var carouselPresentation
    @State private var carouselIndex: Int = 0
    @State private var revealedAttachmentIds: Set<String> = []
    @State private var fullscreenLocationAttachment: MessageAttachment? = nil

    /// L'aperçu d'appui long montre plusieurs visuels en carrousel, par la
    /// loi qui perce aussi son masque de toucher (#18824).
    private var previewShowsCarousel: Bool {
        carouselPresentation == .preview && MessageOverlayPreviewTouch.presentsCarousel(message)
    }

    // MARK: - Lifecycle controllers (encapsulate timers + animations)

    @StateObject private var blurController = BubbleBlurRevealController()

    // MARK: - Body (kind dispatch + lifecycle modifiers)

    var body: some View {
        // Build BubbleContent once per body re-eval. Sub-views read from this
        // value model rather than re-deriving fields from `Message`. The cost
        // is a single pass through BubbleContentBuilder; the win is that a
        // simple "Salut" message routes to the `if let` branches in
        // BubbleStandardLayout that early-exit without instantiating
        // quoted-reply, attachment, translation-panel, or reactions views.
        let content = BubbleContent(
            message: message,
            translations: textTranslations,
            preferredTranslation: preferredTranslation,
            translatedAudios: translatedAudios,
            translationOffer: Self.carriedOffer(translationOffer, carriesGroupFlags: carriesGroupLanguageFlags), suiteMark: suiteMark,
            activeDisplayLangCode: resolvedActiveDisplayLangCode,
            // Sans version affichée fournie, la même loi que la voix du fil (`AudioTrackLanguageResolver`).
            preferredAudioLangCode: preferredAudioLangCode ?? AudioTrackLanguageResolver.resolve(
                manualOverride: nil,
                originalLanguage: message.originalLanguage,
                preferredLanguages: ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .voice, in: message.conversationId),
                translatedAudios: translatedAudios
            ),
            currentUserId: currentUserId,
            isEditSaving: isEditSaving,
            hasEditHistory: hasEditHistory,
            recipientCount: recipientCount
        )

        // Kind dispatch (mirrors legacy `body`):
        //   - `.deleted`         → `BubbleDeletedView`
        //   - `.viewOnceSealed` / `.viewOnceOpened` → la puce de vue unique
        //   - ephemeral expired  → `EmptyView`
        //   - otherwise (`.standard`) → `BubbleStandardLayout`
        switch content.kind {
        case .system:
            systemNotice(content)
        case .deleted where content.protection.isExpired:
            EmptyView()
        case .deleted:
            BubbleDeletedView(isMe: message.isMe, isDark: isDark)
        case .viewOnceSealed, .viewOnceOpened:
            if content.protection.isExpired {
                EmptyView()
            } else {
                viewOnceLayout(content: content)
            }
        default:
            if content.protection.isExpired {
                EmptyView()
            } else {
                Group {
                    // Un sticker se rend SANS chrome de bulle, comme
                    // un emoji libre : la feuille `BubbleSticker` remplace la
                    // bulle standard. Les gestes (double tap ci-dessous, appui
                    // long du menu — porté par la cellule) et le cycle de vie
                    // ci-dessous restent ceux de toute bulle standard : c'est
                    // pour cela qu'ils sont posés sur le `Group`, pas sur
                    // l'une des deux branches.
                    if let sticker = content.sticker {
                        stickerLayout(content: content, sticker: sticker)
                    } else {
                        standardLayout(content: content).environment(\.bubbleSenderMoodTap, onSenderMoodTap)
                    }
                }
                // Annoncé OU noir : une vue unique, et une
                // flamme hors d'une surface qui annonce, se rendent dans la
                // couche sécurisée. Posé AVANT le cycle de vie : la brûlure et
                // le filigrane enveloppent la bulle protégée.
                .captureShield(content.captureVerdict.shieldsCapture(surfaceAnnounces: announcesCapture))
                // Le double tap n'est pas posé ici : il ouvre le menu SYSTÈME, et vit sur
                // `BubbleSwipeContainer`, le conteneur commun aux trois peaux
                // (`.bubbles`, `.script`, `.focal`) — posé dans la bulle, il n'existerait ni
                // en `.script` ni en `.focal`, rendus par `FocalRow`.
                //
                // `QuickReactionDoubleTap` et `QuickReactionGesture` RESTENT :
                // la grille média s'en sert pour la réaction sur UNE PIÈCE,
                // qui n'est pas le même geste sur le même objet.
                // Pas de `.messageEffects` ici : monté à ce niveau, il
                // s'appliquerait au `HStack` de rangée de `BubbleStandardLayout`
                // — avatar, bulle, réactions et tout l'espace vide jusqu'au
                // bord de l'écran. Le liseré arc-en-ciel encadrerait donc du
                // vide. Les effets sont posés sur la bulle elle-
                // même, dans `BubbleStandardLayout` (et sur le sticker, dans
                // `BubbleSticker`).
                //
                // Conséquence assumée : les chemins `.deleted` et de vue unique,
                // qui ne passent pas par ici, ne portent pas d'effets. Un
                // tombstone « message supprimé » n'a ni arc-en-ciel ni
                // confettis.
                //
                // Pas de minuteur de cellule ici. La disparition d'un
                // éphémère est ordonnancée UNE fois pour tout le fil
                // (`EphemeralExpiryCoordinator`), qui retire le message de
                // `messages` à son échéance ; la branche `isExpired` ci-dessus
                // reste le filet de sécurité d'une passe de rendu qui
                // précéderait ce retrait.
                // La destruction se VOIT. Posé sur le `Group`, donc
                // sur la bulle comme sur le sticker : un éphémère détruit sous
                // les yeux du lecteur se consume, puis l'hôte retire la ligne.
                .ephemeralBurn(isBurning: content.isBurning, side: .init(isMine: content.isMe))
                // La flamme-œil en filigrane, à cheval sur le bord d'attaque de la bulle.
                .afterReadWatermark(content.protection.isAfterRead, gutter: 24, tint: ComposerProtection.ephemeral.tint,
                                    edge: content.isMe ? .trailing : .leading, overhang: 10)
                .viewOnceRetouch(isActive: content.viewOnceRetouchIsActive) { [messageId = content.messageId, onConsumeViewOnce] in
                    onConsumeViewOnce?(messageId) { _ in }
                }
                .onAppear {
                    applyBlurRevealDurationFromPrefs()
                }
                .onDisappear {
                    blurController.cancel()
                }
                .adaptiveOnChange(of: selectedProfileUser) { _, newValue in
                    if let user = newValue {
                        selectedProfileUser = nil
                        onOpenProfile?(user)
                    }
                }
            }
        }
    }

    /// La couleur de la bulle REÇUE — l'accent de l'expéditeur mêlé à
    /// l'indigo de marque. Une seule définition pour la bulle standard et le
    /// strip de réactions d'un sticker, qui doit porter le même accent.
    private var otherBubbleColor: String {
        DynamicColorGenerator.blendTwo(
            message.senderColor ?? contactColor,
            weight1: 0.30,
            MeeshyColors.brandPrimaryHex,
            weight2: 0.70
        )
    }

    // MARK: - Sticker layout

    /// La feuille sticker, à entrées primitives — tout ce qu'elle lit vient de
    /// `content` ou des rappels déjà résolus par l'hôte. `NetworkMonitor` est
    /// lu en direct, pas observé : c'est le parent qui fait bouger
    /// `deliveryStatus` / `updatedAt`, comme pour la bulle standard.
    @ViewBuilder
    private func stickerLayout(content: BubbleContent, sticker: BubbleContent.Sticker) -> some View {
        BubbleSticker(
            sticker: sticker,
            senderName: content.senderName,
            messageId: content.messageId,
            isMe: content.isMe,
            isDark: isDark,
            accentHex: skin.accentHex(isMe: content.isMe, received: otherBubbleColor),
            timeString: content.meta.timeString,
            // Statut RÉSOLU (tout-ou-rien pour un groupe), déjà posé
            // par `BubbleContentBuilder` sur `content.meta` ; le brut
            // `message.deliveryStatus` vaut « lu » dès UN lecteur sur N.
            deliveryStatus: content.meta.deliveryStatus ?? .sent,
            sendStartedAt: message.createdAt,
            isOnline: NetworkMonitor.shared.isOnline,
            effects: message.effects,
            reactions: content.reactions,
            isLastReceivedMessage: isLastReceivedMessage,
            isLastInGroup: isLastInGroup,
            standalone: standalone,
            // La protection ENTRE dans la feuille sticker : sans elle
            // cette branche rendrait un message à vue unique en clair.
            protection: content.protection,
            onConsumeViewOnce: onConsumeViewOnce,
            onRetry: onRetry == nil ? nil : { onRetry?(message.id) },
            onShowReadStatus: onShowReadStatus == nil ? nil : { onShowReadStatus?(message.id) },
            onAddReaction: onAddReaction,
            onToggleReaction: onToggleReaction,
            onOpenReactPicker: onOpenReactPicker,
            onShowReactions: onShowReactions
        )
        .equatable()
        // Ce que la fiche du sticker laisse GARDER (#23113) : le portillon de
        // sortie du message, celui que la bulle standard pose pour ses
        // visionneuses. Sans lui la fiche lit le défaut, fermé.
        .contentExitGate(content.exitGate)
        // Identité par MESSAGE, posée par l'HÔTE : l'état de la feuille
        // (gabarit rasterisé, instant d'apparition) vit sur SON nœud, qu'un
        // `.id` à l'intérieur de son corps ne toucherait pas. Une cellule
        // réutilisée qui reçoit un autre sticker repart ainsi d'un état neuf
        // — un coup unique rejoue pour le message qui vient d'arriver, au
        // lieu d'hériter de l'horloge du précédent.
        .id(content.messageId)
    }

    // MARK: - Standard layout factory (extracted for branch clarity)

    @ViewBuilder
    private func standardLayout(content: BubbleContent) -> some View {
        BubbleStandardLayout(
            content: content,
            message: message,
            contactColor: contactColor,
            otherBubbleColor: otherBubbleColor,
            isDirect: isDirect,
            isDark: isDark,
            transcription: transcription,
            translatedAudios: translatedAudios,
            textTranslations: textTranslations,
            preferredTranslation: preferredTranslation,
            showAvatar: showAvatar,
            presenceState: presenceState,
            senderIsHere: senderIsHere,
            senderMoodEmoji: senderMoodEmoji,
            senderStoryRingState: senderStoryRingState,
            allAudioItems: allAudioItems,
            activeAudioLanguage: activeAudioLanguage,
            isLastInGroup: isLastInGroup,
            isLastReceivedMessage: isLastReceivedMessage,
            isLastSentMessage: isLastSentMessage,
            mentionDisplayNames: mentionDisplayNames,
            highlightSearchTerm: highlightSearchTerm,
            activeVideoURL: activeVideoURL,
            currentUserId: currentUserId,
            onViewStory: onViewStory,
            onAddReaction: onAddReaction,
            onToggleReaction: onToggleReaction,
            onOpenReactPicker: onOpenReactPicker,
            onShowReactions: onShowReactions,
            onShowReadStatus: onShowReadStatus,
            onRetry: onRetry,
            onReplyTap: onReplyTap,
            onStoryReplyTap: onStoryReplyTap,
            onMediaTap: onMediaTap,
            onQuotedAuthorTap: onQuotedAuthorTap,
            onQuotedMediaTap: onQuotedMediaTap,
            onConsumeViewOnce: onConsumeViewOnce,
            onReactToAttachment: onReactToAttachment,
            onShowTranslationDetail: onShowTranslationDetail,
            onPlayAudio: onPlayAudio,
            onChooseAudioLanguage: onSetActiveDisplayLanguage.map { choose in { choose($0) } },
            onScrollToMessage: onScrollToMessage,
            conversationName: conversationName,
            audioQueueTailProvider: audioQueueTailProvider,
            activeDisplayLangCode: Binding(get: { resolvedActiveDisplayLangCode }, set: { showLanguage($0) }),
            selectedProfileUser: $selectedProfileUser,
            showShareSheet: $showShareSheet,
            shareURL: $shareURL,
            fullscreenAttachment: $fullscreenAttachment,
            fullscreenLocationAttachment: $fullscreenLocationAttachment,
            showCarousel: previewShowsCarousel ? .constant(true) : $showCarousel,
            carouselIndex: $carouselIndex,
            revealedAttachmentIds: $revealedAttachmentIds,
            blurController: blurController,
            voiceConsentMissing: voiceConsentMissing,
            onTapConsentNotice: onTapConsentNotice,
            standalone: standalone
        )
        // Ce que les visionneuses ouvertes depuis cette bulle peuvent laisser
        // sortir — enregistrer, partager, copier (`Message.exitGate`).
        .contentExitGate(message.exitGate)
        // Cycle de vie (éphémère, flou, profil) et effets : voir le `Group`
        // du `body`, commun à la bulle standard et au sticker.
    }

    // MARK: - Lifecycle helpers (delegated to controllers)

    private func applyBlurRevealDurationFromPrefs() {
        if case .double(let value) = UserPreferencesManager.shared.message.extras["blurRevealDuration"] {
            blurController.setVisibilityDuration(value)
        }
    }
}

// MARK: - Equatable
//
// The wrapper Equatable gates body re-evaluation — when it returns true,
// SwiftUI skips body entirely and the sub-view Equatables never fire. This
// comparison must therefore include every input that can change the rendered
// output WITHOUT bumping `message.updatedAt`:
//   - sender state pushed live by the gateway (presence, mood, story ring)
//   - group-context flags recomputed by parent on neighbor changes
//   - user-level prefs (language, audio language) flipped from settings
//   - effects flags (one-shot or persistent) and reaction identity
//   - mention display names resolved asynchronously from cache
//   - per-attachment audio enrichment (transcription/translation) for
//     multi-track messages, scoped to this message's own attachments
// Fields whose changes are guaranteed to bump `updatedAt` (content, isEdited,
// pinnedAt, expiresAt, etc.) are intentionally NOT compared here — relying on
// `updatedAt` keeps the comparison tight while still covering them.
extension ThemedMessageBubble: @MainActor Equatable {
    /// Full-fidelity key for one owned audio attachment's enrichment state —
    /// compares the actual `MessageTranscription`/`MessageTranslatedAudio`
    /// values (both already `Equatable`), not a lossy string projection, so
    /// an in-place update that changes segments/url/quality/cloned without
    /// touching text or count still invalidates the gate.
    private struct AudioEnrichmentKey: Equatable {
        let id: String
        let transcription: MessageTranscription?
        let translatedAudios: [MessageTranslatedAudio]
    }

    /// Signature of the `allAudioItems` entries owned by THIS message's audio
    /// attachments.
    ///
    /// `allAudioItems` is conversation-wide (every audio attachment across
    /// every loaded message), so comparing the raw arrays would invalidate
    /// every audio bubble whenever ANY track anywhere gets enriched. Filtering
    /// to the ids that belong to `message.attachments` keeps the comparison
    /// scoped to what this bubble actually renders (see
    /// `BubbleStandardLayout`'s multi-track carousel, which keys per-page
    /// transcription/translatedAudios off exactly this same id set — the
    /// per-message `transcription`/`translatedAudios` slots compared above
    /// only ever hold the LAST track's data).
    ///
    /// Most messages own zero audio attachments (text/system/deleted bubbles)
    /// — this is the hot no-op comparison path (last operand of the `&&`
    /// chain below), so bail out before touching the conversation-wide
    /// `allAudioItems` array at all when there's nothing of ours to find in it.
    private static func audioEnrichmentSignature(_ bubble: ThemedMessageBubble) -> [AudioEnrichmentKey] {
        let ownedIds = Set(bubble.message.attachments.filter { $0.type == .audio }.map(\.id))
        guard !ownedIds.isEmpty else { return [] }
        return bubble.messageAudioItems
            .filter { ownedIds.contains($0.id) }
            .sorted { $0.id < $1.id }
            .map { AudioEnrichmentKey(id: $0.id, transcription: $0.transcription, translatedAudios: $0.translatedAudios) }
    }

    /// La puce d'une vue unique et son pied (#16130) : le statut de MON envoi, le renvoi
    /// d'un échec, et les détails de lecture, dont le menu ne dit rien du contenu
    /// (`MessageActionResolver.viewOnceSections`).
    private func viewOnceLayout(content: BubbleContent) -> some View {
        BubbleViewOnceSealedView(
            state: content.viewOnceChipState ?? .sealed,
            isMe: message.isMe,
            isDark: isDark,
            protection: content.protection,
            footer: BubbleViewOnceSealedView.footerModel(for: content, isOnline: NetworkMonitor.shared.isOnline),
            footerActions: BubbleFooterActions(
                onRetry: onRetry == nil ? nil : { onRetry?(message.id) },
                onShowReadStatus: content.isMe && onShowReadStatus != nil ? { onShowReadStatus?(message.id) } : nil
            ),
            hint: content.protectedTap().accessibilityHint,
            onOpen: { [messageId = content.messageId, onConsumeViewOnce] in
                onConsumeViewOnce?(messageId) { _ in }
            }
        )
        .ephemeralBurn(isBurning: content.isBurning, side: .init(isMine: content.isMe))
    }

    static func == (lhs: ThemedMessageBubble, rhs: ThemedMessageBubble) -> Bool {
        // Message identity & server-bumped lifecycle
        lhs.message.id == rhs.message.id &&
        lhs.message.updatedAt == rhs.message.updatedAt &&
        lhs.message.deliveryStatus == rhs.message.deliveryStatus &&
        // Per-recipient counts + denominator drive the all-or-nothing delivery
        // indicator (DeliveryStatusResolver). A group's ✓✓ / read can change
        // without `deliveryStatus` or `updatedAt` moving (the raw status was
        // already promoted at cold-start while counts catch up), so they MUST be
        // part of the equality gate or the checkmark would never refresh.
        lhs.message.deliveredCount == rhs.message.deliveredCount &&
        lhs.message.readCount == rhs.message.readCount &&
        lhs.message.deliveredToAllAt == rhs.message.deliveredToAllAt &&
        lhs.message.readByAllAt == rhs.message.readByAllAt &&
        lhs.recipientCount == rhs.recipientCount &&
        lhs.message.attachments.count == rhs.message.attachments.count &&
        lhs.message.reactions.count == rhs.message.reactions.count &&
        lhs.message.viewOnceCount == rhs.message.viewOnceCount &&
        // Ouvrir une vue unique ne bouge ni `updatedAt` ni un compteur :
        // sans ces deux champs, la puce touchée ne se changerait pas en texte.
        lhs.message.isViewOnceRevealed == rhs.message.isViewOnceRevealed &&
        lhs.message.viewOnceOpenedAt == rhs.message.viewOnceOpenedAt &&
        // Effects (flags can flip without updatedAt for some appearance changes)
        lhs.message.effects.flags.rawValue == rhs.message.effects.flags.rawValue &&
        // Reaction identity, not just count (emoji swap with same count)
        Set(lhs.message.reactions.map { "\($0.emoji)|\($0.participantId ?? "")" })
            == Set(rhs.message.reactions.map { "\($0.emoji)|\($0.participantId ?? "")" }) &&
        // Display context
        lhs.contactColor == rhs.contactColor &&
        lhs.isDark == rhs.isDark &&
        lhs.isDirect == rhs.isDirect &&
        // Translations / transcription
        lhs.preferredTranslation?.translatedContent == rhs.preferredTranslation?.translatedContent &&
        lhs.textTranslations.count == rhs.textTranslations.count &&
        lhs.transcription?.text == rhs.transcription?.text &&
        lhs.translatedAudios.count == rhs.translatedAudios.count &&
        // Edit overlay
        lhs.isLastReceivedMessage == rhs.isLastReceivedMessage &&
        lhs.isLastSentMessage == rhs.isLastSentMessage &&
        lhs.isEditSaving == rhs.isEditSaving &&
        lhs.hasEditHistory == rhs.hasEditHistory &&
        lhs.highlightSearchTerm == rhs.highlightSearchTerm &&
        // Sender state — pushed by the server without bumping message.updatedAt
        lhs.presenceState == rhs.presenceState &&
        lhs.senderIsHere == rhs.senderIsHere &&
        lhs.senderMoodEmoji == rhs.senderMoodEmoji &&
        lhs.senderStoryRingState == rhs.senderStoryRingState &&
        // Group state — recomputed by parent on neighbor changes
        lhs.isLastInGroup == rhs.isLastInGroup &&
        lhs.carriesGroupLanguageFlags == rhs.carriesGroupLanguageFlags &&
        lhs.suiteMark == rhs.suiteMark &&
        lhs.showAvatar == rhs.showAvatar &&
        // User-level prefs — flipped from settings without touching the message
        lhs.translationOffer == rhs.translationOffer &&
        lhs.activeAudioLanguage == rhs.activeAudioLanguage &&
        // Flag-strip selection — VM-owned inputs (lifted out of @State so the
        // Equatable gate SEES them: a flag tap changes these and must re-render)
        lhs.activeDisplayLangCode == rhs.activeDisplayLangCode &&
        lhs.voiceConsentMissing == rhs.voiceConsentMissing &&
        lhs.standalone == rhs.standalone &&
        // Mentions — `mentionDisplayNames` populates lazily as the mentioned
        // user's profile lands in cache; a raw `@username` token must resolve
        // to the display name WITHOUT any `message.updatedAt` bump.
        lhs.mentionDisplayNames == rhs.mentionDisplayNames &&
        // Multi-track audio enrichment (see `audioEnrichmentSignature` above).
        Self.audioEnrichmentSignature(lhs) == Self.audioEnrichmentSignature(rhs)
    }
}

// MARK: - Equatable re-render gate (collection cells)
//
// Stateless Equatable wrapper applied at the cell-config site via
// `.equatable()`. The gate must NOT be put on `ThemedMessageBubble` itself:
// the bubble owns @State (sheets, fullscreen, carousel, local language
// fallback) and on iOS 18+ an EquatableView re-consults `==` even on @State
// invalidation of its *content* — since `==` can't see @State, the
// interaction writes state but never re-renders. This wrapper carries ZERO state of its own, so the only
// invalidations that consult `==` are parent-driven reconfigurations — the
// exact storm it exists to short-circuit. The bubble's own @State lives on a
// CHILD node and invalidates it directly, bypassing the gate (same topology
// as the Feed's proven `FeedPostCard().equatable()`).
struct EquatableMessageBubble: View {
    let bubble: ThemedMessageBubble

    var body: some View { bubble }
}

extension EquatableMessageBubble: @MainActor Equatable {
    static func == (lhs: EquatableMessageBubble, rhs: EquatableMessageBubble) -> Bool {
        lhs.bubble == rhs.bubble
    }
}
