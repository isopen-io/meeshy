import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

/// Découple la présentation d'appel (fenêtre plein écran #8725 + pastille flottante +
/// fenêtre du point de retour #8739 + bannière call-waiting) du corps de `RootView` / `iPadRootView`.
///
/// EXTRAIT de `RootView.swift` le 2026-09-14 (#6579). `RootView.swift` dépassait
/// le plafond dur de 1200 lignes : y ajouter le montage de la bande du haut était
/// interdit. L'extraction est donc la CONDITION du correctif, pas un à-côté — et
/// elle place ce conteneur là où on le cherche, à côté des deux couches de racine
/// qui le montent.
///
/// AVANT : ces 4 modifiers lisaient `CallManager.shared` directement dans
/// `RootView.body`, donc chaque `objectWillChange` de CallManager — tick
/// `callDuration` 1 Hz **plus** chaque stat qualité WebRTC / ajustement bitrate —
/// invalidait TOUT le body, y compris en arrière-plan pendant un appel. Résultat :
/// tempête de re-layout CoreText → watchdog scene-update `0x8BADF00D`
/// (`ProcessVisibility: Background`, budget 10 s dépassé). Prouvé par la sonde
/// `🩺RENDER` (`RootView: _callManager changed` en rafale, `phase=BG`) + MetricKit.
///
/// APRÈS : l'unique `@ObservedObject callManager` vit ici. SwiftUI ne ré-évalue
/// que `body(content:)` (les overlays d'appel, légers) et ne reconstruit JAMAIS
/// le `content` sous-jacent (liste de conversations, NavigationStack, tabs) —
/// celui-ci est un placeholder opaque que le framework diffe sans re-layout.
///
/// #7955 — ce conteneur observe `CallManagerHost`, jamais `CallManager.shared`
/// : le lire construisait toute la pile d'appel (CallKit, WebRTC, PiP AVKit,
/// Vision + Metal) sur le fil principal pendant la première image du démarrage
/// à froid, hors de tout appel. L'hôte relaie les changements de la pile dès
/// qu'elle existe ; avant, il n'y a pas d'appel à présenter. La STRUCTURE du
/// corps ne dépend pas de sa présence (chaque montage d'appel est un `if let`
/// à sa place) : réveiller la pile ne recrée jamais le `content`.
struct CallPresentationLayer: ViewModifier {
    @ObservedObject private var calls: CallManagerHost

    init(
        miniPlayerOnTapBody: @escaping () -> Void,
        miniPlayerCurrentConversationId: @escaping () -> String?,
        miniPlayerCoordinator: ConversationAudioCoordinator? = nil,
        playerBannerHosted: Bool = false,
        onPlayerBannerTap: @escaping (GamePlayerBanner.Piece) -> Void = { _ in },
        storyViewerOpen: Bool = false,
        storyComposerOpening: AnyPublisher<Bool, Never> = Just(false).eraseToAnyPublisher(),
        onPhotoInvitationSettings: @escaping () -> Void = {},
        calls: CallManagerHost = .shared,
        incomingCallGate: IncomingCallWakeGate = .shared
    ) {
        self.miniPlayerOnTapBody = miniPlayerOnTapBody
        self.miniPlayerCurrentConversationId = miniPlayerCurrentConversationId
        self.miniPlayerCoordinator = miniPlayerCoordinator
        self.playerBannerHosted = playerBannerHosted
        self.onPlayerBannerTap = onPlayerBannerTap
        self.storyViewerOpen = storyViewerOpen
        self.storyComposerOpening = storyComposerOpening
        self.onPhotoInvitationSettings = onPhotoInvitationSettings
        self._calls = ObservedObject(wrappedValue: calls)
        self.incomingCallGate = incomingCallGate
    }

    private let incomingCallGate: IncomingCallWakeGate

    // Mini-lecteur audio hoisté ICI. Injecté en
    // closures, pas en défaut `= { nil }`/`.shared`, car `CallPresentationLayer`
    // n'a lui-même aucun accès au `router` (iPhone) / `activeConversation`
    // (iPad) — seuls `RootView`/`iPadRootView`, qui possèdent ces états, le
    // peuvent. Mêmes raisons que l'injection explicite de `callManager`
    // ci-dessus (pas d'`@EnvironmentObject`, cf. commentaire sur
    // `FloatingCallPillView`).
    let miniPlayerOnTapBody: () -> Void
    let miniPlayerCurrentConversationId: () -> String?

    /// L'écran courant porte la BANNIÈRE DU JOUEUR (#9494) — un écran principal, ni un fil ni une visionneuse
    /// (`PlayerBannerPlacement`). Une PRIMITIVE injectée par la racine, qui observe son routeur : ce conteneur
    /// n'a lui-même aucun accès au routeur, et ne doit pas en observer un (voir plus haut le churn d'appel).
    let playerBannerHosted: Bool
    /// Un toucher sur la bannière ouvre Progression.
    let onPlayerBannerTap: (GamePlayerBanner.Piece) -> Void
    /// Une story ou le composer couvre l'écran : l'invitation à immortaliser attend (#20818). La racine, qui seule
    /// tient ces présentations, les remet : une primitive pour la story, la valeur publiée pour le composer.
    let storyViewerOpen: Bool
    let storyComposerOpening: AnyPublisher<Bool, Never>
    /// « Ne plus me proposer » ouvre les réglages du jeu.
    let onPhotoInvitationSettings: () -> Void

    /// L'aplat de la bannière À L'ÉCRAN, remonté par son emplacement : la bande de la barre d'état le reprend.
    @State private var bannerSurface: Color?

    /// `nil` en production ⇒ `MiniAudioPlayerBar` prend `.shared`.
    ///
    /// Existe pour que le TÉMOIN DE RENDU puisse monter cet écran — celui que le
    /// porteur a photographié — avec une écoute en cours, et LIRE LES PIXELS de
    /// la bande. Sans cette couture, le seul moyen d'exercer le chemin complet
    /// (barre → `onDisplayedContextChange` → `audioBarContext` → bande) serait de
    /// muter le singleton du processus, ce qui fuit d'un témoin à l'autre.
    var miniPlayerCoordinator: ConversationAudioCoordinator?

    /// Ce que le mini-lecteur AFFICHE — pas ce que le coordinateur joue (#6579).
    ///
    /// La bande du haut doit se peindre exactement quand une barre occupe le
    /// sommet, jamais « quand un audio est en cours » : le mini-lecteur se MASQUE
    /// à l'intérieur de la conversation qui joue, et se maintient 5 s de grâce
    /// après la fin de la file. Seule la barre connaît ces deux règles — elle les
    /// REMONTE donc, au lieu de les voir réécrites ici.
    ///
    /// Remontée par callback et non par `@ObservedObject` sur
    /// `ConversationAudioCoordinator` : celui-ci publie `progress` / `currentTime`
    /// à ~20 Hz, et ce conteneur existe précisément pour tenir ce genre de churn
    /// hors du corps de la racine. Le callback ne tire qu'aux changements de la
    /// valeur AFFICHÉE — quelques fois par lecture.
    @State private var audioBarContext: ActiveAudioContext?

    /// L'encart haut que les barres franchissent en sortant par le haut (#9048).
    @State private var topInset: CGFloat = 0

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// #18457 — l'écran visible est la conversation de l'appel : sa puce
    /// d'en-tête suffit, le bandeau se tait et la bande avec lui.
    private func isInCallConversation(of callManager: CallManager?) -> Bool {
        callManager.map {
            CallReducedPresence.isInCallConversation(
                visibleConversationId: miniPlayerCurrentConversationId(),
                callConversationId: $0.conversationId
            )
        } ?? false
    }

    private func pillShowing(of callManager: CallManager?, isInCallConversation: Bool) -> Bool {
        callManager.map {
            FloatingCallPillView.isShowingPill(
                displayMode: $0.displayMode,
                callState: $0.callState,
                isSystemPiPActive: $0.isSystemPiPActive,
                isInCallConversation: isInCallConversation,
                isVideo: $0.isVideoEnabled || $0.isRemoteVideoEnabled
            )
        } ?? false
    }

    func body(content: Content) -> some View {
        // Compression de frame, PAS augmentation de safe area : la bannière
        // d'appel est le premier élément d'un VStack au-dessus du contenu,
        // donc TOUTE l'app (NavigationStack comprise) voit sa frame commencer
        // sous la bannière — comportement WhatsApp. L'ancien montage
        // `.safeAreaInset(edge: .top)` ne traversait pas la frontière UIKit
        // de la NavigationStack : les headers des navigationDestination
        // (ConversationView, ConversationListView) restaient épinglés au
        // sommet physique, cachés et inaccessibles derrière la bannière.
        // Réduire la frame préserve aussi toutes les géométries internes des
        // écrans (clearances, gradients, overlays) — seul le viewport bouge.
        //
        // Le mini-lecteur audio partage ce même mécanisme, juste SOUS la
        // bannière d'appel : quand un appel est actif, `FloatingCallPillView`
        // occupe le haut et le mini-lecteur (s'il joue quelque chose) se pose
        // juste en dessous — l'appel prime toujours visuellement sur la
        // lecture audio, jamais l'inverse. Quand ils n'ont rien à montrer, la
        // pilule a un corps vide et le mini-lecteur une ancre de hauteur nulle :
        // aucune empreinte fantôme dans le VStack.
        //
        // `callIsActive` vient du prédicat de la pilule elle-même, jamais de
        // `callState.isActive` : la pilule se masque aussi en plein écran et
        // pendant le PiP système, et une bande sans sa barre serait un ruban
        // indigo posé sur rien.
        let callManager = calls.manager
        let isInCallConversation = isInCallConversation(of: callManager)
        let pillShowing = pillShowing(of: callManager, isInCallConversation: isInCallConversation)
        VStack(spacing: 0) {
            // La BANDE DU HAUT (#6579) — le site UNIQUE qui peint la zone
            // status-bar au-dessus de la barre active. Montée ICI parce que ce
            // conteneur est le seul endroit que les DEUX racines partagent
            // (`RootViewLayers` iPhone, `iPadRootViewLayers` iPad) : posée dans
            // l'une, elle aurait manqué l'autre. Les deux barres ne peignent plus
            // leur propre débord — une peinture portée par chaque barre est
            // présente chez l'une et absente chez l'autre, ce qui ÉTAIT le défaut.
            //
            // Sur une rangée de tête de hauteur nulle (#9048), et plus sur la pile
            // entière : son RANG la place au-dessus du contenu mais sous la barre
            // qui sort par le haut, dont elle masquerait sinon le contenu à la
            // traversée de l'encart (`TopChromeBarMotion`).
            Color.clear.frame(height: 0)
                .modifier(TopChromeBand(callIsActive: pillShowing, audio: audioBarContext, banner: bannerSurface))
                .zIndex(TopChromeBarMotion.bandLayer)
            if let callManager {
                FloatingCallPillView(callManager: callManager, isLastBar: audioBarContext == nil, topInset: topInset,
                                     isInCallConversation: isInCallConversation)
            }
            MiniAudioPlayerBar(
                coordinatorForTesting: miniPlayerCoordinator,
                onTapBody: miniPlayerOnTapBody,
                currentConversationId: miniPlayerCurrentConversationId,
                onDisplayedContextChange: { audioBarContext = $0 },
                isLastBar: !pillShowing,
                topInset: topInset
            )
            gameBands(pillShowing: pillShowing, callLive: callManager.map { $0.callState != .idle } ?? false)
            content.environment(\.activeCallIdentity, ActiveCallIdentity(of: callManager))
        }
            // L'encart haut, MESURÉ : le haut de la pile en coordonnées de la
            // fenêtre. Le lire sur la fenêtre pendant le rendu (`DeviceLayout`)
            // provoque un cycle AttributeGraph qui fige la barre (#8772, #9048).
            .background {
                GeometryReader { geo in
                    Color.clear.preference(key: TopChromeInsetKey.self, value: geo.frame(in: .global).minY)
                }
            }
            .onPreferenceChange(TopChromeInsetKey.self) { topInset = $0 }
            // #9048 — la pilule entre et sort au gré de l'état de l'APPEL, qu'aucun
            // `withAnimation` n'enveloppe : son ressort se pose donc ici, sur la pile
            // ENTIÈRE — bande comprise — pour que la bande et le contenu de l'app la
            // suivent au lieu de sauter. Une bascule faite sous `disablesAnimations` —
            // l'aller-retour du plein écran, qui joue son propre morph — reste
            // instantanée.
            .animation(TopChromeBarMotion.animation(reduceMotion: reduceMotion), value: pillShowing)
            .onAppear {
                incomingCallGate.arm()
                // #8725 — la vue d'appel plein écran vit dans sa propre
                // fenêtre, au-dessus de toute présentation (story, réels,
                // visionneuses, composer, feuilles).
                CallWindowPresenter.shared.bind()
                // #8739 — la bulle d'un appel réduit vit dans une fenêtre
                // passe-plat au-dessus de toute présentation : un viewer de
                // story ou une visionneuse ne la recouvre plus.
                CallReturnPointPresenter.shared.bind()
                // #18457 — la bulle sait quelle conversation l'écran montre : la
                // racine, seule à connaître son routeur, le lui remet.
                CallReturnPointPresenter.shared.visibleConversationProvider = miniPlayerCurrentConversationId
                CallPlaybackInterruptionBinding.shared.bind()
                #if DEBUG
                CallDebugIncomingTrigger.arm()
                #endif
            }
            // C1 — ancre du PiP système pour les modes RÉDUITS. L'unique ancre
            // vivait dans `CallView`, donc dans la présentation plein écran : réduire
            // l'appel la démonte, `pipConfiguredSource` est `weak` et passe
            // à nil, et plus rien ne reconfigure. Un appel réduit ne pouvait donc
            // PLUS ouvrir de PiP — alors que le réduire est exactement le geste
            // qui devrait le préparer.
            //
            // Deux gardes, chacune pour une raison distincte :
            // • `displayMode != .fullScreen` — en plein écran, `CallView` (dans
            //   sa fenêtre dédiée, #8725) porte sa propre ancre : deux ancres
            //   vivantes se disputeraient la source AVKit à chaque rendu.
            // • PAS de garde sur `isSystemPiPActive` — contrairement à la pilule
            //   et à la bulle, qui se masquent pendant le PiP. L'ancre doit
            //   SURVIVRE à la fenêtre flottante : c'est la vue d'où AVKit fait
            //   émerger puis retourner l'animation.
            .overlay(alignment: .top) {
                if let callManager, callManager.callState.isActive, callManager.displayMode != .fullScreen {
                    // #8435 — entrer en PiP ferme le plein écran : cette ancre
                    // devient la source de la fenêtre. Remontée à chaque
                    // fermeture (`pipAnchorGeneration`), elle reconfigure le
                    // PiP suivant sur une vue vivante.
                    PiPSourceAnchor()
                        .id(callManager.pipAnchorGeneration)
                        .frame(height: 64)
                        .padding(.top, MeeshySpacing.sm)
                        .allowsHitTesting(false)
                }
            }
            // #24226 — la demande d'enregistrement arrive aussi quand l'appel n'est pas en grand.
            .background {
                if let callManager, callManager.callState.isActive {
                    CallRecordingConsentAwayHost(recording: callManager.recording, displayMode: callManager.displayMode, participantName: callManager.participantName(for:))
                }
            }
            // §7.6 — call-waiting : un 2e appel entrant pendant un appel actif.
            // Reject termine le nouvel appel ; "end & answer" raccroche l'appel
            // courant et accepte le nouveau. L'`.id(pending.callId)` force un
            // remount (fresh onAppear/timer 15 s) à chaque supersession — sinon
            // un 3e appelant réutilise l'identité du 2e et se fait auto-rejeter
            // 5-10 s trop tôt (Audit Vague 27).
            .overlay(alignment: .top) {
                ZStack { callWaitingBanner(callManager) }
                    .meeshyAnimation(MeeshyAnimation.springDefault, reduced: MeeshyMotion.reducedFade, value: callManager?.showCallWaitingBanner == true)
            }
            .modifier(CallFeedbackLayer(callManager: callManager))
    }

    /// La BANNIÈRE DU JOUEUR (#9494, conception XIII.1) : le bandeau du haut, quand ni l'appel ni l'audio ne
    /// l'occupent. L'appel prime, puis l'audio ; elle s'efface quand l'un arrive et revient, à la même place, quand
    /// ils partent. Sous elle, l'INVITATION À IMMORTALISER (#20818), sur les mêmes écrans principaux, jamais en appel.
    @ViewBuilder
    private func gameBands(pillShowing: Bool, callLive: Bool) -> some View {
        PlayerBannerSlot(
            isHosted: playerBannerHosted,
            isFree: !pillShowing && audioBarContext == nil,
            topInset: topInset,
            onSelect: onPlayerBannerTap,
            onSurfaceChange: { bannerSurface = $0 }
        )
        GamePhotoInvitationSlot(
            hosted: playerBannerHosted,
            callLive: callLive,
            storyOpen: storyViewerOpen,
            composerOpening: storyComposerOpening,
            onOpenSettings: onPhotoInvitationSettings
        )
    }

    @ViewBuilder
    private func callWaitingBanner(_ callManager: CallManager?) -> some View {
        if let callManager, callManager.showCallWaitingBanner {
            CallWaitingBannerView(
                callerName: callManager.pendingIncomingCall?.fromUsername
                    ?? String(localized: "call.unknown", defaultValue: "Inconnu", bundle: .main),
                isVisible: Binding(
                    get: { callManager.showCallWaitingBanner },
                    set: { callManager.showCallWaitingBanner = $0 }
                ),
                onReject: { callManager.incomingRing.rejectPendingCall() },
                onEndAndAnswer: { callManager.incomingRing.endCurrentAndAnswerPending() }
            )
            .id(callManager.pendingIncomingCall?.callId)
            .padding(.top, MeeshySpacing.sm)
        }
    }
}
