import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

/// Le parcours à l'écran : la pastille de points, « Passer tout », la barre de
/// progression, puis la carte courante.
///
/// **Un calque, pas une présentation modale.** La révélation de succès
/// (`EngagementRevealHost`), le composeur de story et la feuille système de
/// notifications sont des présentations plein écran ; posées PAR-DESSUS ce
/// calque, elles jouent sans qu'il faille le refermer. Présenté en
/// `fullScreenCover`, l'onboarding aurait empêché la racine de présenter quoi
/// que ce soit — y compris la célébration du premier message, le pic du
/// parcours.
struct OnboardingOverlay: View {
    @ObservedObject var model: OnboardingViewModel
    let onOpenStory: () -> Void
    var onRetryStory: () -> Void = {}
    let onExplore: () -> Void
    var onGame: (() -> Void)?

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var systemReduce
    @Environment(\.meeshyForceReduceMotion) private var userForced

    @State private var flight: OnboardingReward?
    @State private var flightArrived = false
    @State private var pillBump = false
    @State private var delays = DelayedActions()

    private var isDark: Bool { colorScheme == .dark }
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduce, userForced: userForced) }

    var body: some View {
        ZStack {
            OnboardingBackdrop(isDark: isDark)
            VStack(spacing: MeeshySpacing.md) {
                topBar
                    .padding(.horizontal, MeeshySpacing.xl)
                    .padding(.top, MeeshySpacing.sm)
                    .zIndex(1)
                OnboardingCardView(model: model, isDark: isDark, onOpenStory: onOpenStory,
                                   onRetryStory: onRetryStory, onExplore: onExplore, onGame: onGame)
                    .id(model.card)
                    .transition(reduceMotion
                                ? .opacity
                                : .asymmetric(insertion: .move(edge: .trailing).combined(with: .opacity),
                                              removal: .move(edge: .leading).combined(with: .opacity)))
            }
        }
        .meeshyMotion(.travel, value: model.card)
        .adaptiveOnChange(of: model.lastReward) { _, reward in
            guard let reward else { return }
            celebrate(reward)
        }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .accessibilityIdentifier("onboarding.overlay")
        .onDisappear { delays.cancelAll() }
    }

    // MARK: - La barre du haut

    private var topBar: some View {
        VStack(spacing: MeeshySpacing.md) {
            HStack {
                // Au récapitulatif, ce sont les chiffres RELUS du serveur qui
                // parlent : la pastille de session les contredirait.
                if model.card != .recap {
                    OnboardingPointsPill(points: model.sessionPoints, bump: pillBump)
                        .overlay { rewardFlight }
                        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
                }
                Spacer(minLength: MeeshySpacing.md)
                if model.card != .recap {
                    Button {
                        Task { await model.skipAll() }
                    } label: {
                        Text(String(localized: "onboarding.skipAll", bundle: .main))
                            .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold, design: .rounded))
                            .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
                            .padding(.horizontal, MeeshySpacing.sm)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("onboarding.skipAll")
                }
            }
            if case .step = model.card, model.stepCount > 0 {
                OnboardingProgressBar(position: model.stepPosition, count: model.stepCount, isDark: isDark)
            }
        }
    }

    /// Le « +N » qui MONTE vers la pastille : posé en calque de la pastille
    /// elle-même, il n'a aucune coordonnée à calculer — et suit donc la
    /// pastille à droite en arabe, sans une ligne de plus.
    @ViewBuilder
    private var rewardFlight: some View {
        if let flight {
            Text(verbatim: "+" + OnboardingGreeting.localizedNumber(flight.points))
                .font(MeeshyFont.relative(MeeshyFont.largeTitleSize, weight: .heavy, design: .rounded))
                .foregroundStyle(MeeshyColors.brandGradient)
                .shadow(color: MeeshyColors.indigo500.opacity(0.5), radius: 12, y: 4)
                .fixedSize()
                .offset(y: reduceMotion ? 44 : (flightArrived ? 0 : 280))
                .scaleEffect(reduceMotion ? 1 : (flightArrived ? 0.4 : 1.6))
                .opacity(flightArrived ? 0 : 1)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }

    private func celebrate(_ reward: OnboardingReward) {
        UIAccessibility.post(
            notification: .announcement,
            argument: String.localizedStringWithFormat(String(localized: "onboarding.reward.announce", bundle: .main), reward.points)
        )
        HapticFeedback.success()
        flightArrived = false
        flight = reward
        let timing = OnboardingRewardFlightTiming(reduce: reduceMotion)
        meeshyWithAnimation(timing.flightAnimation, reduced: timing.flightAnimation,
                            reduceMotion: reduceMotion) { flightArrived = true }
        delays.run(after: .milliseconds(timing.settleMilliseconds)) {
            if !reduceMotion {
                withAnimation(MeeshyMotion.animation(.morph, reduce: false)) { pillBump = true }
                withAnimation(MeeshyMotion.animation(.morph, reduce: false)?
                    .delay(MeeshyMotion.followUpDelay(reduce: false))) { pillBump = false }
            }
            if self.flight == reward { self.flight = nil }
        }
    }
}

// MARK: - L'hôte, posé en une ligne sur chaque racine

/// Monte l'onboarding sur une racine connectée : lecture de l'état au premier
/// utilisateur connu, présentation en calque, et les trois portes qui sortent
/// du calque — le composeur de story, Meeshy Global, et la fin.
///
/// Écrit UNE fois et posé des deux côtés (`RootView`, `iPadRootView`) : un hôte
/// écrit deux fois diverge, et la divergence ne rougit nulle part.
struct OnboardingHost: ViewModifier {
    let storyViewModel: StoryViewModel
    let router: Router
    /// iPad (#7780) : une conversation ou un panneau est ouvert dans la racine — état que `Router.path` ne porte pas.
    var tabletDestinationIsOpen: Bool = false

    @StateObject private var model = OnboardingViewModel()
    @State private var startedForUserId: String?

    func body(content: Content) -> some View {
        content
            // Sous le calque, la racine sort de l'arbre VoiceOver : le trait
            // `isModal` posé sur un conteneur n'isole rien à lui seul.
            .accessibilityHidden(model.isPresented)
            .overlay {
                if model.isPresented {
                    OnboardingOverlay(model: model, onOpenStory: openStoryComposer,
                                      onRetryStory: retryStory, onExplore: exploreGlobal, onGame: openGame)
                        .transition(.opacity)
                }
            }
            .meeshyMotion(.rise, value: model.isPresented)
            // Un deep link ou un push qui a mené ailleurs que la racine passe
            // d'abord : lu AVANT l'état serveur, publié dès l'abonnement.
            .onReceive(Publishers.CombineLatest(router.$path, router.$deepLinkProfileUser)
                .map { path, profile in !path.isEmpty || profile != nil }
                .removeDuplicates()
                .receive(on: DispatchQueue.main)) { isElsewhere in
                model.routingChanged(isElsewhere: isElsewhere)
            }
            .adaptiveOnChange(of: tabletDestinationIsOpen, initial: true) { _, isOpen in
                model.tabletDestinationChanged(isOpen: isOpen)
            }
            // La célébration de l'arrivée (#8089) passe AVANT la première
            // carte : lue, comme le routage, avant l'état serveur.
            .onReceive(ArrivalCelebrationController.shared.$isShowing.removeDuplicates()) { showing in
                model.celebrationChanged(isShowing: showing)
            }
            .onReceive(AuthManager.shared.$currentUser.receive(on: DispatchQueue.main)) { user in
                guard let user, startedForUserId != user.id else { return }
                startedForUserId = user.id
                Task { await model.start(user: user) }
            }
            // Le composeur fermé dit qu'une publication est PARTIE, jamais
            // qu'elle a abouti. La file est relue après le saut de boucle :
            // `publishStoryInBackground` y ajoute l'upload AVANT de fermer.
            .onReceive(storyViewModel.$showStoryComposer.dropFirst().receive(on: DispatchQueue.main)) { showing in
                guard !showing else { return }
                model.storyComposerClosed(uploads: Self.snapshot(storyViewModel.activeUploads))
            }
            // Synchrones, et dans cet ordre côté `StoryViewModel` : le succès
            // est annoncé AVANT que la ligne quitte la file. Un saut de boucle
            // ici pourrait faire lire ce retrait comme une annulation.
            .onReceive(storyViewModel.$activeUploads) { uploads in
                model.storyUploadsChanged(Self.snapshot(uploads))
            }
            .onReceive(storyViewModel.storyUploadSucceeded) { id in
                model.storyUploadSucceeded(id: id)
            }
            // Un refus définitif (#7907) est annoncé AVANT le retrait de la
            // ligne — même ordre que le succès.
            .onReceive(storyViewModel.storyUploadRejected) { rejection in
                model.storyUploadRejected(rejection)
            }
            // Le lien de vérification se touche dans l'app Mail : au retour,
            // l'état se relit et la carte en attente avance d'elle-même.
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.willEnterForegroundNotification)) { _ in
                Task {
                    await model.refreshVerification()
                    await model.refreshContactsAccess()
                }
            }
            // Les célébrations plein écran attendent que le calque parte
            // (#7914) : elles lisent ce signal, jamais le modèle.
            .adaptiveOnChange(of: model.isPresented, initial: true) { _, presented in
                OnboardingPresenceSignal.shared.update(isPresented: presented)
            }
    }

    private static func snapshot(_ uploads: [StoryViewModel.StoryUploadState]) -> [OnboardingStoryUpload] {
        uploads.map { upload in
            if case .failed = upload.phase { return OnboardingStoryUpload(id: upload.id, failed: true) }
            return OnboardingStoryUpload(id: upload.id, failed: false)
        }
    }

    /// La visibilité par défaut de la première story suit le régime serveur :
    /// « amis » pour un mineur OU un âge inconnu. On ne l'écrit que dans ce
    /// sens — imposer « public » écraserait l'audience qu'un adulte aurait déjà
    /// choisie ; le défaut du composeur est de toute façon public.
    private func openStoryComposer() {
        if model.storyDefaultVisibility == .friends {
            StoryVisibilityPreferenceStore().remember(PostVisibility.friends.rawValue)
        }
        model.storyComposerOpened(uploadIds: storyViewModel.activeUploads.map(\.id))
        storyViewModel.showStoryComposer = true
    }

    /// « Réessayer » relance l'upload SUIVI — la story composée n'est pas
    /// perdue, et aucun composeur ne se rouvre.
    private func retryStory() {
        guard let id = model.trackedStoryUploadId else { return }
        storyViewModel.retryUpload(id: id)
    }

    /// « Découvrir le jeu avec Mee et Meo » (#9379) : le calque se ferme comme à « Terminer »,
    /// puis Progression s'ouvre — où Mee dit la première des sept cartes de l'intégration.
    private func openGame() {
        Task {
            await model.finish()
            router.push(.progression)
        }
    }

    private func exploreGlobal() {
        let conversationId = model.globalConversationId
        Task {
            await model.finish()
            guard let conversationId, let url = URL(string: "meeshy://conversation/\(conversationId)") else { return }
            router.handleDeepLink(url)
        }
    }
}

extension View {
    /// Pose l'onboarding post-inscription sur une racine. UNE ligne, des deux côtés.
    func onboardingHost(storyViewModel: StoryViewModel, router: Router, tabletDestinationIsOpen: Bool = false) -> some View {
        modifier(OnboardingHost(storyViewModel: storyViewModel, router: router,
                                tabletDestinationIsOpen: tabletDestinationIsOpen))
    }
}

/// L'horaire de l'envol du « +N » vers la pastille des points (#25800), DÉRIVÉ
/// du jeton `travel` de K26 : la pastille bosse quand l'envol ARRIVE, jamais
/// sur un délai recopié. Sous « Réduire les animations », le « +N » ne vole
/// pas : il reste lisible `reducedHoldMilliseconds`, puis s'efface du fondu
/// court du même jeton — le fondu seul (160 ms) ne laisserait pas le lire.
nonisolated struct OnboardingRewardFlightTiming: Equatable, Sendable {
    static let reducedHoldMilliseconds = 1_600

    let startDelayMilliseconds: Int
    let motionMilliseconds: Int
    let isReduced: Bool

    init(reduce: Bool) {
        let recipe = MeeshyMotionRecipe.resolve(token: .travel, reduce: reduce)
        isReduced = reduce
        startDelayMilliseconds = reduce ? Self.reducedHoldMilliseconds : MeeshyMotion.delayMilliseconds(index: 2)
        motionMilliseconds = recipe.effectiveDurationMilliseconds
    }

    /// L'instant où l'envol est posé : la pastille bosse, le « +N » part.
    var settleMilliseconds: Int { startDelayMilliseconds + motionMilliseconds }

    var flightAnimation: Animation? {
        MeeshyMotion.animation(.travel, reduce: isReduced)?.delay(Double(startDelayMilliseconds) / 1000)
    }
}
