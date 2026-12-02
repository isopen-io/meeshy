import Foundation
import Contacts
import MeeshySDK
import os

/// L'onboarding post-inscription (#7729) : cinq cartes COURTES, passables,
/// chacune finie par un geste RÉEL qui rapporte déjà des points.
///
/// **Le serveur déclare, ce modèle affiche.** L'éligibilité, les étapes déjà
/// vues, celles que l'engagement pré-coche, le régime protégé et les profils
/// suggérés viennent de `GET /me/onboarding` ; chaque carte vue repart en
/// `PATCH`, idempotent. Ce qui est décidé ICI, et seulement ici, c'est l'ordre
/// d'affichage et le moment de la carte notifications.
///
/// **Aucun gain inventé.** Un « +N » ne s'affiche qu'après l'accusé du serveur
/// (message envoyé, story dont l'upload a ABOUTI — jamais au simple départ) ; la demande d'ami n'affiche
/// rien, parce que rien n'est crédité avant l'acceptation. Le récapitulatif
/// relit la progression serveur — et, s'il ne le peut pas, n'affiche que ce que
/// la session a vraiment gagné.
///
/// **Jamais de message de perte, jamais de compte à rebours** : « Passer tout »
/// et « Plus tard » ferment sans rien retirer, et le récapitulatif propose
/// toujours de s'arrêter.
final class OnboardingViewModel: ObservableObject {
    nonisolated deinit {}

    private static let logger = MeeshyLog.logger(.onboarding)

    @Published private(set) var isPresented = false
    @Published private(set) var card: OnboardingCard?
    @Published private(set) var sessionPoints = 0
    @Published private(set) var lastReward: OnboardingReward?
    @Published var greetingDraft = ""
    @Published private(set) var greetingState: OnboardingSendState = .idle
    /// « Réessayer » renvoie le salut COMPOSÉ, sous sa clé (#6915).
    private let greetingComposition = ComposedMessageSubmitter()
    @Published private(set) var storyState: OnboardingStoryState = .idle
    @Published private(set) var requestedProfileIds: Set<String> = []
    @Published private(set) var failedProfileId: String?
    @Published private(set) var primaryLanguage = "fr"
    @Published private(set) var secondaryLanguage: String?
    @Published private(set) var suggestions: [APIOnboardingSuggestion] = []
    @Published private(set) var recap: OnboardingRecap?
    @Published private(set) var plannedSteps: [OnboardingStepId] = []
    /// La carte Story ne peut pas publier : adresse non vérifiée et exception
    /// « première story » consommée (servi par `canPublishStory`), ou refus
    /// `EMAIL_NOT_VERIFIED` reçu à l'upload (#7907).
    @Published private(set) var storyNeedsEmailVerification = false
    @Published private(set) var verificationLinkState: OnboardingSendState = .idle
    /// Ce que le serveur a VRAIMENT crédité pour le salut et la story (#7908).
    @Published private(set) var greetingReward: Int?
    @Published private(set) var storyReward: Int?
    /// La proposition « retrouver tes amis » de la carte 4 (#8105).
    @Published private(set) var contactsPhase: OnboardingContactsPhase = .unavailable
    /// La carte « âge » (#9929) : la date affichée par la roue, si elle a été
    /// CHOISIE (la confirmation l'attend), et l'état de la déclaration.
    @Published private(set) var ageBirthDate = OnboardingAgeRules.initialBirthDate(now: Date())
    @Published private(set) var ageDatePicked = false
    @Published private(set) var ageState: OnboardingAgeState = .idle

    /// La carte « Montre-toi » (#17236) : avatar et bannière, envoyés par le
    /// chemin de l'écran Profil.
    let profile: OnboardingProfileModel

    private(set) var storyDefaultVisibility: OnboardingStoryVisibility = .friends
    private(set) var globalConversationId: String?
    /// L'upload de story que la carte 3 suit : celui qu'elle a vu naître à la
    /// fermeture du composeur. `nil` quand rien n'est en vol.
    private(set) var trackedStoryUploadId: String?

    private let service: any OnboardingServiceProviding
    private let messages: any MessageServiceProviding
    private let friends: any FriendServiceProviding
    private let users: any UserServiceProviding
    private let progress: any EngagementProgressProviding
    private let permission: any OnboardingNotificationPermitting
    private let pickTemplate: (Int) -> Int
    private let applyUser: (MeeshyUser) -> Void
    private let settled: any OnboardingSettledStoring
    private let auth: any AuthServiceProviding
    private let pause: @MainActor (Duration) async -> Void
    private let contacts: any ContactSyncProviding
    private let directory: any ContactDirectoryServiceProviding
    private let birthDates: any BirthDateServiceProviding
    private let signOut: @MainActor () async -> Void

    private var queue: [OnboardingStepId] = []
    private var producedSomething = false
    private var notificationsPending = false
    private var user: MeeshyUser?
    private var composedGreeting = ""
    private var initialLanguages: (primary: String, secondary: String?) = ("fr", nil)
    private var rewardSequence = 0
    private var storyUploadIdsAtOpen: Set<String>?
    private var isRoutingElsewhere = false
    /// La célébration de l'arrivée (#8089) est à l'écran : elle passe d'abord.
    private var isArrivalCelebrated = false
    /// Sur iPad, une conversation ou un panneau ouvert (par un push, un deep link) vit dans l'état de la racine,
    /// jamais dans `Router.path` (#7780) : il passe d'abord, comme un routage.
    private var isTabletDestinationOpen = false
    private var awaitsRoute = false
    /// Le score serveur relu en dernier : un gain affiché est une DIFFÉRENCE
    /// entre deux lectures, jamais un barème recopié (#7908).
    private var knownScore: Int?
    private var servedElanFactor = 1
    /// Ce que la passerelle annonce pour chaque geste à l'élan courant (#7908).
    private var servedStepRewards: APIOnboardingStepRewards?

    /// Le crédit d'un geste peut n'être visible qu'un instant après l'accusé :
    /// on relit quelques fois avant de retomber sur l'estimation.
    static let creditReadAttempts = 3
    static let creditReadDelay: Duration = .milliseconds(600)
    static let emailNotVerifiedCode = "EMAIL_NOT_VERIFIED"

    init(
        service: any OnboardingServiceProviding = OnboardingService.shared,
        messages: any MessageServiceProviding = MessageService.shared,
        friends: any FriendServiceProviding = FriendService.shared,
        users: any UserServiceProviding = UserService.shared,
        progress: any EngagementProgressProviding = EngagementProgressService.shared,
        permission: (any OnboardingNotificationPermitting)? = nil,
        pickTemplate: ((Int) -> Int)? = nil,
        applyUser: ((MeeshyUser) -> Void)? = nil,
        settled: any OnboardingSettledStoring = UserDefaultsOnboardingSettledStore(),
        auth: any AuthServiceProviding = AuthService.shared,
        pause: (@MainActor (Duration) async -> Void)? = nil,
        contacts: any ContactSyncProviding = ContactSyncService.shared,
        directory: any ContactDirectoryServiceProviding = ContactDirectoryService.shared,
        birthDates: any BirthDateServiceProviding = BirthDateService.shared,
        signOut: (@MainActor () async -> Void)? = nil,
        profileImages: any ProfileImageUploading = ProfileImageUploader(),
        currentUser: (() -> MeeshyUser?)? = nil
    ) {
        self.service = service
        self.messages = messages
        self.friends = friends
        self.users = users
        self.progress = progress
        self.permission = permission ?? SystemOnboardingNotificationPermission()
        self.pickTemplate = pickTemplate ?? { Int.random(in: 0..<$0) }
        let apply = applyUser ?? { AuthManager.shared.currentUser = $0 }
        self.applyUser = apply
        self.settled = settled
        self.auth = auth
        self.pause = pause ?? { _ = await cancellableSleep(for: $0) }
        self.contacts = contacts
        self.directory = directory
        self.birthDates = birthDates
        self.signOut = signOut ?? { await AuthManager.shared.logout() }
        self.profile = OnboardingProfileModel(
            uploader: profileImages,
            currentUser: currentUser,
            applyUser: apply
        )
    }

    // MARK: - Lecture

    /// La position de la carte courante parmi les étapes prévues, à partir de 1.
    var stepPosition: Int {
        guard case .step(let step) = card, let index = plannedSteps.firstIndex(of: step) else {
            return plannedSteps.count
        }
        return index + 1
    }

    var stepCount: Int { plannedSteps.count }

    var storyPublished: Bool { storyState == .published }

    /// Le prénom affiché (anneau de story) — celui du profil lu au démarrage.
    var userDisplayName: String {
        user.map { $0.displayName ?? $0.username } ?? ""
    }

    /// La photo déjà posée sur le compte : l'aperçu « Montre-toi » la montre
    /// tant qu'aucune nouvelle image n'est choisie (#17236).
    var userAvatarURL: String? {
        guard let avatar = user?.avatar, !avatar.isEmpty else { return nil }
        return avatar
    }

    /// Le pseudo affiché sous le nom dans l'aperçu « Montre-toi » (#17236).
    var userHandle: String? {
        guard let username = user?.username, !username.isEmpty else { return nil }
        return username
    }

    /// L'adresse à laquelle le lien de vérification part — celle du compte.
    var accountEmail: String? {
        guard let email = user?.email, !email.isEmpty else { return nil }
        return email
    }

    var greetingLanguageNames: [String] {
        [primaryLanguage, secondaryLanguage].compactMap { $0 }.map(OnboardingGreeting.languageName(for:))
    }

    // MARK: - Démarrage

    /// Un parcours RÉGLÉ — fini, passé, ou déclaré non éligible par le serveur —
    /// ne se redemande plus : aucun `GET` à chaque lancement, pour toujours.
    /// Une panne réseau ne règle rien : la lecture sera retentée.
    func start(user: MeeshyUser) async {
        guard !settled.isSettled(userId: user.id) else { return }
        prepare(for: user)

        let state: APIOnboardingState
        do {
            state = try await service.fetchState()
        } catch {
            Self.logger.info("onboarding state unavailable: \(error.localizedDescription, privacy: .public)")
            return
        }
        guard state.eligible, state.completedAt == nil else {
            settled.markSettled(userId: user.id)
            return
        }
        await present(state)
    }

    /// Un deep link ou un push a mené AILLEURS que la racine : le calque attend
    /// le retour, au lieu de recouvrir la destination. Une fois montré, il ne
    /// se retire jamais pour une navigation.
    func routingChanged(isElsewhere: Bool) {
        isRoutingElsewhere = isElsewhere
        presentIfNoLongerHeld()
    }

    /// La célébration de l'arrivée (#8089) précède la première carte : le
    /// calque attend qu'elle parte, puis s'ouvre sur SA première étape.
    func celebrationChanged(isShowing: Bool) {
        isArrivalCelebrated = isShowing
        presentIfNoLongerHeld()
    }

    /// iPad (#7780) : la destination qu'un push ou un deep link a ouverte se referme — le calque attend ce retour
    /// à la liste, comme il attend le retour du routeur à la racine.
    func tabletDestinationChanged(isOpen: Bool) {
        isTabletDestinationOpen = isOpen
        presentIfNoLongerHeld()
    }

    private var isHeld: Bool { isRoutingElsewhere || isArrivalCelebrated || isTabletDestinationOpen }

    private func presentIfNoLongerHeld() {
        guard !isHeld, awaitsRoute else { return }
        awaitsRoute = false
        isPresented = true
    }

    #if DEBUG
    /// Aperçu DEBUG : présente un état fictif, en sautant à la carte demandée.
    func presentPreview(state: APIOnboardingState, user: MeeshyUser, jumpTo target: OnboardingCard?) async {
        prepare(for: user)
        await present(state)
        guard let target else { return }
        if case .step(let step) = target { queue.removeAll { $0 == step } }
        card = target
        if target == .recap { await loadRecap() }
        if target == .step(.notifications) { notificationsPending = false }
    }

    /// Aperçu DEBUG : la carte 3 pendant l'upload, ou après son échec.
    func debugSetStoryState(_ state: OnboardingStoryState) {
        storyState = state
    }

    /// Aperçu DEBUG : la carte courante APRÈS son geste, « +N » compris.
    func debugApplyDoneVariant() {
        switch card {
        case .step(.global):
            greetingState = .sent
            greetingReward = OnboardingRewards.greeting
            reward(OnboardingRewards.greeting)
        case .step(.story):
            sessionPoints = OnboardingRewards.greeting
            storyState = .published
            storyReward = OnboardingRewards.story
            reward(OnboardingRewards.story)
        case .step(.friends):
            sessionPoints = OnboardingRewards.greeting + OnboardingRewards.story
            requestedProfileIds = Set(suggestions.prefix(2).map(\.id))
        default:
            break
        }
    }
    #endif

    private func present(_ state: APIOnboardingState) async {
        storyDefaultVisibility = state.storyDefaultVisibility
        globalConversationId = state.globalConversationId
        suggestions = state.suggestions
        storyNeedsEmailVerification = state.canPublishStory == false
        servedStepRewards = state.stepRewards
        let contactsStatus = contacts.authorizationStatus()
        contactsPhase = OnboardingContacts.initialPhase(for: contactsStatus)
        queue = OnboardingFlow.pendingGestureSteps(
            for: state,
            contactsOfferable: OnboardingContacts.isOfferable(contactsStatus),
            profileComplete: Self.hasProfileImages(user)
        )
        producedSomething = OnboardingFlow.alreadyProduced(state)
        let notificationsUnseen = !state.seenSteps.contains(.notifications)
        notificationsPending = notificationsUnseen ? await permission.currentStatus() == .notDetermined : false
        plannedSteps = queue + (notificationsPending ? [.notifications] : [])
        if isHeld {
            awaitsRoute = true
        } else {
            isPresented = true
        }
        await showNext()
        await readScoreBaseline()
    }

    /// Les défauts justes, posés AVANT la lecture réseau : la langue du profil
    /// (ou de l'appareil, 4e rang du Prisme promu ici en défaut) et un salut
    /// déjà personnel.
    private func prepare(for user: MeeshyUser) {
        self.user = user
        primaryLanguage = Self.initialPrimaryLanguage(for: user)
        secondaryLanguage = user.regionalLanguage.flatMap { $0 == primaryLanguage ? nil : $0 }
        // Un profil SANS langue enregistrée n'a rien d'« inchangé » : la langue
        // pré-remplie depuis l'appareil doit partir au serveur à la confirmation.
        initialLanguages = (user.systemLanguage ?? "", secondaryLanguage)
        composedGreeting = OnboardingGreeting.compose(
            templateIndex: pickTemplate(OnboardingGreeting.templateCount),
            name: user.displayName ?? user.username,
            languageNames: greetingLanguageNames
        )
        greetingDraft = composedGreeting
    }

    /// Avatar ET bannière déjà posés : la carte « Montre-toi » n'a rien à
    /// proposer, même face à une passerelle qui ne la pré-coche pas.
    private static func hasProfileImages(_ user: MeeshyUser?) -> Bool {
        guard let user else { return false }
        return !(user.avatar ?? "").isEmpty && !(user.banner ?? "").isEmpty
    }

    private static func initialPrimaryLanguage(for user: MeeshyUser) -> String {
        if let configured = user.systemLanguage, !configured.isEmpty { return configured }
        return Locale.current.language.languageCode?.identifier ?? "fr"
    }

    // MARK: - Navigation

    /// « Continuer » après un geste déjà enregistré.
    func advance() async {
        await showNext()
    }

    /// « Plus tard » : la carte est vue, passée, et rien n'est perdu.
    func later() async {
        guard case .step(let step) = card else { return }
        await showNext()
        await record(step, .skipped)
    }

    /// « Continuer » de la carte « Montre-toi » (#17236) : `done` dès qu'une
    /// image est posée ou en vol, `skipped` sinon. Un refus de la passerelle
    /// (ancienne, qui ne connaît pas l'étape) n'arrête rien.
    func continueFromProfile() async {
        guard card == .step(.profile) else { return }
        let outcome: OnboardingStepOutcome = profile.hasChosenImage ? .done : .skipped
        await showNext()
        await record(.profile, outcome)
    }

    /// « Passer tout » : visible dès la première carte, ferme sans condition.
    func skipAll() async {
        await close()
    }

    /// « C'est bon pour aujourd'hui » — et « Continuer à explorer », dont l'hôte
    /// ouvre ensuite Meeshy Global.
    func finish() async {
        await close()
    }

    private func close() async {
        isPresented = false
        awaitsRoute = false
        card = nil
        if let userId = user?.id { settled.markSettled(userId: userId) }
        do {
            _ = try await service.finish()
        } catch {
            Self.logger.error("onboarding finish failed: \(error.localizedDescription, privacy: .public)")
        }
    }

    private func showNext() async {
        if !queue.isEmpty {
            card = .step(queue.removeFirst())
            return
        }
        if notificationsPending && producedSomething {
            notificationsPending = false
            card = .step(.notifications)
            return
        }
        if notificationsPending {
            plannedSteps.removeAll { $0 == .notifications }
            notificationsPending = false
        }
        card = .recap
        await loadRecap()
    }

    private func record(_ step: OnboardingStepId, _ outcome: OnboardingStepOutcome) async {
        do {
            _ = try await service.record(step: step, outcome: outcome)
        } catch {
            Self.logger.error("onboarding record \(step.rawValue, privacy: .public) failed: \(error.localizedDescription, privacy: .public)")
        }
    }

    private func reward(_ points: Int) {
        sessionPoints += points
        rewardSequence += 1
        lastReward = OnboardingReward(id: rewardSequence, points: points)
    }

    // MARK: - Carte 1 — langues

    func selectPrimaryLanguage(_ code: String) {
        primaryLanguage = code
        if secondaryLanguage == code { secondaryLanguage = nil }
        refreshUntouchedGreeting()
    }

    func toggleSecondaryLanguage(_ code: String) {
        guard code != primaryLanguage else { return }
        secondaryLanguage = secondaryLanguage == code ? nil : code
        refreshUntouchedGreeting()
    }

    /// Le salut suit les langues choisies tant que personne ne l'a réécrit.
    private func refreshUntouchedGreeting() {
        guard let user, greetingDraft == composedGreeting else { return }
        composedGreeting = OnboardingGreeting.compose(
            templateIndex: pickTemplate(OnboardingGreeting.templateCount),
            name: user.displayName ?? user.username,
            languageNames: greetingLanguageNames
        )
        greetingDraft = composedGreeting
    }

    func confirmLanguages() async {
        guard card == .step(.languages) else { return }
        await showNext()
        let changed = primaryLanguage != initialLanguages.primary || secondaryLanguage != initialLanguages.secondary
        if changed {
            do {
                let updated = try await users.updateProfile(UpdateProfileRequest(
                    systemLanguage: primaryLanguage,
                    regionalLanguage: secondaryLanguage
                ))
                user = updated
                initialLanguages = (primaryLanguage, secondaryLanguage)
                applyUser(updated)
            } catch {
                Self.logger.error("onboarding languages update failed: \(error.localizedDescription, privacy: .public)")
                FeedbackToastManager.shared.showError(String(localized: "onboarding.languages.failed", bundle: .main))
            }
        }
        await record(.languages, .done)
    }

    // MARK: - Carte « valide ton adresse » (#7907)

    /// « Renvoyer le lien » — la route existante, vers l'adresse du compte.
    func resendVerificationLink() async {
        guard verificationLinkState != .sending else { return }
        guard let email = user?.email, !email.isEmpty else {
            verificationLinkState = .failed
            return
        }
        verificationLinkState = .sending
        do {
            try await auth.resendVerificationEmail(email: email)
            verificationLinkState = .sent
        } catch {
            Self.logger.error("onboarding resend verification failed: \(error.localizedDescription, privacy: .public)")
            verificationLinkState = .failed
        }
    }

    /// Relit l'état serveur — au retour au premier plan, et tant qu'une carte
    /// attend la vérification. Une adresse vérifiée ailleurs (le lien touché
    /// dans le courriel) règle la carte email et rend la story publiable.
    func refreshVerification() async {
        guard isPresented || awaitsRoute, let state = try? await service.fetchState() else { return }
        storyNeedsEmailVerification = state.canPublishStory == false
        guard state.emailVerified == true else { return }
        if card == .step(.email) {
            await showNext()
            await record(.email, .done)
            return
        }
        guard queue.contains(.email) else { return }
        queue.removeAll { $0 == .email }
        plannedSteps.removeAll { $0 == .email }
    }

    // MARK: - Carte « âge » (#9929)

    /// La roue a tourné : la date est CHOISIE, la confirmation s'ouvre.
    func pickBirthDate(_ date: Date) {
        ageBirthDate = date
        ageDatePicked = true
        if ageState == .invalid || ageState == .failed { ageState = .idle }
    }

    /// « Confirmer » : la passerelle écrit la date UNE fois et dit ce qu'elle
    /// ferme. Un 13-17 ans perd la carte du salut dans Global, qu'il lira sans
    /// pouvoir y écrire.
    func declareBirthDate() async {
        guard card == .step(.age), ageDatePicked, ageState != .sending, ageState != .refused else { return }
        ageState = .sending
        do {
            let declaration = try await birthDates.setBirthDate(ageBirthDate)
            ageState = .idle
            if declaration.viewerWriteRestrictionGlobal { closeGlobalGreeting() }
            await showNext()
            await record(.age, .done)
        } catch {
            await ageDeclarationFailed(error as? BirthDateDeclarationError ?? .unavailable)
        }
    }

    private func ageDeclarationFailed(_ failure: BirthDateDeclarationError) async {
        Self.logger.info("onboarding birth date refused: \(String(describing: failure), privacy: .public)")
        switch failure {
        case .belowMinimumAge:
            ageState = .refused
        case .alreadySet:
            // La date est déjà connue (autre appareil) : l'étape est faite, et
            // l'état relu dit si Global reste ouverte en écriture.
            ageState = .idle
            if let state = try? await service.fetchState(), state.viewerWriteRestriction?.closesComposer == true {
                closeGlobalGreeting()
            }
            await showNext()
            await record(.age, .done)
        case .unsupported:
            ageState = .idle
            await showNext()
        case .invalidDate:
            ageState = .invalid
        case .unavailable:
            ageState = .failed
        }
    }

    private func closeGlobalGreeting() {
        queue.removeAll { $0 == .global }
        plannedSteps.removeAll { $0 == .global }
    }

    /// « J'ai compris » sous l'écran de refus : Meeshy n'est pas ouvert sous
    /// 13 ans, la session se ferme. Le parcours n'est pas RÉGLÉ — rien n'a été
    /// écrit, et la passerelle refusera de nouveau.
    func acknowledgeAgeRefusal() async {
        guard ageState == .refused else { return }
        isPresented = false
        awaitsRoute = false
        card = nil
        await signOut()
    }

    // MARK: - Carte 2 — salut dans Meeshy Global

    func sendGreeting() async {
        guard greetingState != .sending, greetingState != .sent, let conversationId = globalConversationId else { return }
        let text = greetingDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        greetingState = .sending
        // La langue d'origine n'est DÉCLARÉE que pour le gabarit intact : un
        // texte réécrit peut être dans n'importe quelle langue, et c'est alors
        // la détection du pipeline qui la trouve.
        let declaredLanguage = greetingDraft == composedGreeting ? OnboardingGreeting.contentLanguage : nil
        do {
            let delivered = try await greetingComposition.submit(text) { clientMessageId in
                _ = try await messages.send(
                    conversationId: conversationId,
                    request: SendMessageRequest(content: text, originalLanguage: declaredLanguage, clientMessageId: clientMessageId)
                )
            }
            guard delivered != nil else { return }
            greetingState = .sent
            producedSomething = true
            let points = await creditedPoints(weight: OnboardingRewards.greeting, served: servedStepRewards?.global)
            greetingReward = points
            reward(points)
            await record(.global, .done)
        } catch {
            Self.logger.error("onboarding greeting failed: \(error.localizedDescription, privacy: .public)")
            // Un compte de 13 à 17 ans lit Global sans y écrire (#9929) : la
            // carte s'efface au lieu de proposer un « réessayer » sans issue.
            guard ConversationWriteRestriction(refusal: error)?.closesComposer == true else {
                greetingState = .failed
                return
            }
            greetingState = .idle
            await showNext()
            await record(.global, .skipped)
        }
    }

    // MARK: - Carte 3 — première story

    /// L'hôte ouvre le composeur : on note les uploads DÉJÀ en file, pour
    /// reconnaître à la fermeture celui que ce composeur a lancé.
    func storyComposerOpened(uploadIds: [String]) {
        storyUploadIdsAtOpen = Set(uploadIds)
    }

    /// Le composeur se referme. Un upload NOUVEAU dans la file veut dire qu'une
    /// publication est PARTIE — pas qu'elle a abouti : la carte affiche « ta
    /// story part… », sans « +N » ni étape écrite.
    func storyComposerClosed(uploads: [OnboardingStoryUpload]) {
        guard let before = storyUploadIdsAtOpen else { return }
        storyUploadIdsAtOpen = nil
        guard !storyPublished, let started = uploads.first(where: { !before.contains($0.id) }) else { return }
        trackedStoryUploadId = started.id
        storyState = started.failed ? .failed : .publishing
    }

    /// La file d'uploads a changé. L'upload suivi qui échoue laisse la carte
    /// en « réessayer » ; relancé, il repart en « part… ». S'il QUITTE la file
    /// sans succès annoncé (annulé, abandonné par la file), la carte revient à
    /// son geste initial — rien n'a été gagné, rien n'est retiré.
    func storyUploadsChanged(_ uploads: [OnboardingStoryUpload]) {
        guard let tracked = trackedStoryUploadId else { return }
        guard let upload = uploads.first(where: { $0.id == tracked }) else {
            trackedStoryUploadId = nil
            storyState = .idle
            return
        }
        storyState = upload.failed ? .failed : .publishing
    }

    /// L'upload suivi a ABOUTI côté serveur : c'est le SEUL moment où la story
    /// rapporte ses points et où l'étape s'écrit `done`. L'état change
    /// SYNCHRONEMENT — `StoryViewModel` annonce le succès juste avant de
    /// retirer l'upload de sa file, et ce retrait ne doit pas le défaire.
    @discardableResult
    func storyUploadSucceeded(id: String) -> Task<Void, Never>? {
        guard id == trackedStoryUploadId, !storyPublished else { return nil }
        trackedStoryUploadId = nil
        storyState = .published
        producedSomething = true
        return Task {
            let points = await creditedPoints(weight: OnboardingRewards.story, served: servedStepRewards?.story)
            storyReward = points
            reward(points)
            await record(.story, .done)
        }
    }

    /// L'upload suivi est REFUSÉ pour de bon par la passerelle (#7907) : il ne
    /// se réessaie plus. Un refus faute d'adresse vérifiée ramène la carte à
    /// l'invitation « vérifie ton courriel » ; tout autre refus s'affiche comme
    /// un échec définitif. Rien n'est crédité, aucune étape n'est écrite.
    func storyUploadRejected(_ rejection: StoryUploadRejection) {
        guard rejection.id == trackedStoryUploadId, !storyPublished else { return }
        trackedStoryUploadId = nil
        if rejection.code == Self.emailNotVerifiedCode {
            storyNeedsEmailVerification = true
            storyState = .idle
        } else {
            storyState = .rejected
        }
    }

    // MARK: - Carte 4 — trouve ta bande

    func addFriend(id: String) async {
        guard !requestedProfileIds.contains(id) else { return }
        requestedProfileIds.insert(id)
        failedProfileId = nil
        do {
            _ = try await friends.sendFriendRequest(receiverId: id, message: nil)
            producedSomething = true
        } catch {
            Self.logger.error("onboarding friend request failed: \(error.localizedDescription, privacy: .public)")
            requestedProfileIds.remove(id)
            failedProfileId = id
        }
    }

    /// La carte 4 est à l'écran. Un accès aux contacts DÉJÀ accordé lance la
    /// recherche sans rien demander : la permission a été consentie ailleurs,
    /// et proposer un bouton pour un geste déjà acquis serait un détour.
    func friendsCardAppeared() async {
        guard card == .step(.friends), contactsPhase == .offer,
              OnboardingContacts.searchesOnArrival(contacts.authorizationStatus()) else { return }
        await findFriendsInContacts()
    }

    /// « Retrouver mes amis » : la fenêtre système si elle n'a jamais servi,
    /// puis la synchronisation du Répertoire (le chemin de l'onglet Contacts)
    /// et la lecture des contacts qui ont un compte.
    func findFriendsInContacts() async {
        guard card == .step(.friends) else { return }
        switch contactsPhase {
        case .offer, .failed: break
        default: return
        }
        contactsPhase = .searching
        guard await contacts.requestAccess() else {
            await contactsDeclined()
            return
        }
        do {
            _ = try await contacts.syncDirectory(mode: .replace)
            let listed = try await directory.listAll(filter: .meeshy, query: nil)
            contactsPhase = .found(OnboardingContacts.friends(from: listed, excluding: user?.id))
            // « On te prévient dès qu'un ami arrive » : la promesse appelle la
            // carte notifications, comme tout geste qui peut appeler une réponse.
            producedSomething = true
        } catch {
            Self.logger.error("onboarding contacts sync failed: \(error.localizedDescription, privacy: .public)")
            contactsPhase = .failed
        }
    }

    /// « Plus tard » sur la proposition : les suggestions, inchangées — ou,
    /// s'il n'y en a aucune, la carte suivante.
    func declineContacts() async {
        guard card == .step(.friends), contactsPhase == .offer else { return }
        await contactsDeclined()
    }

    private func contactsDeclined() async {
        contactsPhase = .declined
        guard suggestions.isEmpty else { return }
        await continueFromFriends()
    }

    /// Retour de Réglages : un accès rendu relance la recherche.
    func refreshContactsAccess() async {
        guard card == .step(.friends), contactsPhase == .deniedBySystem else { return }
        let status = contacts.authorizationStatus()
        guard OnboardingContacts.searchesOnArrival(status) else { return }
        contactsPhase = .offer
        await findFriendsInContacts()
    }

    /// Les rangées de la carte 4 : amis du carnet d'abord, suggestions ensuite.
    var friendRows: [APIOnboardingSuggestion] {
        guard case .found(let found) = contactsPhase else { return suggestions }
        return OnboardingContacts.rows(found: found, suggestions: suggestions)
    }

    func continueFromFriends() async {
        guard card == .step(.friends) else { return }
        let outcome: OnboardingStepOutcome = requestedProfileIds.isEmpty ? .skipped : .done
        await showNext()
        await record(.friends, outcome)
    }

    // MARK: - Carte 5 — notifications

    /// « Oui » : la SEULE voie qui ouvre la fenêtre système.
    func acceptNotifications() async {
        guard card == .step(.notifications) else { return }
        _ = await permission.request()
        await showNext()
        await record(.notifications, .done)
    }

    // MARK: - Le crédit réel (#7908)

    private func readScoreBaseline() async {
        guard let current = try? await progress.fetchProgress() else { return }
        knownScore = current.level.engagementScore
        servedElanFactor = Self.factor(current.elan)
    }

    /// Ce que le serveur a crédité pour un geste : l'écart entre deux lectures
    /// de la progression, élan compris. Tant que le crédit n'est pas visible,
    /// l'annonce retombe sur ce que `/me/onboarding` a SERVI pour ce geste
    /// (`stepRewards`), sinon sur le barème multiplié par l'élan servi — jamais
    /// le barème nu.
    private func creditedPoints(weight: Int, served: Int?) async -> Int {
        let estimate = served ?? weight * servedElanFactor
        guard let before = knownScore else { return estimate }
        for attempt in 0..<Self.creditReadAttempts {
            if attempt > 0 { await pause(Self.creditReadDelay) }
            guard let current = try? await progress.fetchProgress() else { continue }
            let score = current.level.engagementScore
            guard score > before else { continue }
            knownScore = score
            servedElanFactor = Self.factor(current.elan)
            return score - before
        }
        knownScore = before + estimate
        return estimate
    }

    private static func factor(_ elan: APIEngagementProgress.Elan?) -> Int {
        max(1, Int((elan?.factor ?? 1).rounded()))
    }

    // MARK: - Récapitulatif

    private func loadRecap() async {
        do {
            let current = try await progress.fetchProgress()
            let score = current.level.engagementScore
            recap = OnboardingRecap(
                points: score,
                level: OnboardingRewards.level(for: score),
                streakDays: current.streak.currentStreakDays,
                badges: current.milestones.filter { $0.milestoneType == .badge }.count
            )
        } catch {
            Self.logger.info("onboarding recap without server progress: \(error.localizedDescription, privacy: .public)")
            recap = OnboardingRecap(
                points: sessionPoints,
                level: OnboardingRewards.level(for: sessionPoints),
                streakDays: nil,
                badges: nil
            )
        }
    }
}
