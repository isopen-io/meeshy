import Combine
import Foundation
import MeeshySDK

/// **Une visite du fil, et son offre de tout traduire (#26427)** : ce que la loi laisse à l'hôte. Le compte des suites
/// distinctes traduites d'un geste, la mémoire de la conversation, l'horloge de la confirmation. Chaque geste passe par
/// `ConversationTranslationOffer.step`, et ce qu'elle rend s'applique tel quel.
///
/// L'offre n'est proposée que si une bande est à l'écran pour la montrer : barre repliée, fil en lecture seule ou
/// sélection en cours, l'occasion passe sans être consommée. Miroir de
/// `apps/web/src/lib/translation/conversation-offer-visit.ts`.
@MainActor
final class ConversationTranslationVisit: ObservableObject {
    enum Gesture { case activate, undo, typed, sent, closed }

    /// Ce que la visite lit et écrit hors d'elle.
    struct Port {
        var settings: @MainActor () -> TranslationDisplayStore.Settings
        var wasShown: @MainActor () -> Bool
        var remember: @MainActor () -> Void
        /// `false` : la passerelle a refusé, et le réglage est revenu.
        var write: @MainActor (UserStateMutation) async -> Bool
        var now: @MainActor () -> Date = { Date() }
        var wait: @MainActor (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }
    }

    /// Une barre sans fil derrière elle (commentaire, story) : jamais d'offre.
    static let idle = ConversationTranslationVisit(Port(settings: { .init() }, wasShown: { true }, remember: {}, write: { _ in true }))

    /// Le second toucher d'un double toucher sur « Activer » tombe sur « Annuler », qui vient de prendre sa place.
    static let doubleTapGuard: TimeInterval = 0.4

    nonisolated deinit {}

    @Published private(set) var offer: ConversationTranslationOffer = .none
    /// Ce que VoiceOver dit du résultat d'un geste, une fois (#26430).
    var speech = TranslationSpeech()

    private let port: Port
    private var suites: [String: Int] = [:]
    private var suiteCount = 0
    private var isBandOnScreen = false
    private var isUnannounced = false
    private var activatedAt: Date?
    private var deadline: Task<Void, Never>?
    private var settingsWatch: AnyCancellable?

    init(_ port: Port) {
        self.port = port
        settingsWatch = NotificationCenter.default.publisher(for: TranslationDisplayStore.didChange)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.settingsChanged() }
    }

    // MARK: - Ce que la personne fait

    /// Un geste vient de traduire tout ou partie de cette suite, dite par ses messages.
    func translated(_ suite: [String], engine: TranslationEngineDecision) {
        guard !suite.isEmpty else { return }
        count(suite)
        guard isBandOnScreen else { return }
        let settings = port.settings()
        apply(.suiteTranslated(.init(
            translatedSuites: suiteCount, conversationDisplay: settings.conversation, accountDisplay: settings.account,
            wasShown: port.wasShown(), engine: engine
        )))
    }

    func tell(_ gesture: Gesture) {
        switch gesture {
        case .activate:
            activatedAt = port.now()
            apply(.activate(at: port.now()))
        case .undo:
            if let activatedAt, port.now().timeIntervalSince(activatedAt) < Self.doubleTapGuard { return }
            apply(.undo(at: port.now()))
        case .typed: apply(.typed)
        case .sent: apply(.sent)
        case .closed: apply(.closed)
        }
    }

    /// La visite est finie : la suivante recompte depuis zéro.
    func leave() {
        suites = [:]
        suiteCount = 0
        apply(.left)
    }

    /// Le réglage de la conversation ou du compte a changé, ici ou ailleurs.
    func settingsChanged() {
        let settings = port.settings()
        apply(.settingsChanged(conversationDisplay: settings.conversation, accountDisplay: settings.account))
    }

    // MARK: - Ce que la bande dit

    /// La bande vient de paraître, de se cacher ou de partir.
    func placeIs(onScreen: Bool) {
        isBandOnScreen = onScreen
    }

    /// L'offre, puis sa confirmation, s'annoncent chacune une fois, même si la bande cède sa place entre-temps.
    func takesAnnouncement() -> Bool {
        defer { isUnannounced = false }
        return isUnannounced
    }

    // MARK: - La loi

    private func apply(_ event: ConversationTranslationOffer.Event) {
        let step = offer.step(event)
        if step.state != offer { show(step.state) }
        if step.marksShown { port.remember() }
        if let write = step.write { send(write) }
    }

    private func show(_ next: ConversationTranslationOffer) {
        offer = next
        isUnannounced = next != .none
        deadline?.cancel()
        deadline = nil
        guard case .confirmation(let until) = next else { return }
        let remaining = max(0, until.timeIntervalSince(port.now()))
        deadline = Task { [weak self, wait = port.wait] in
            do { try await wait(remaining) } catch { return }
            self?.apply(.tick(at: until))
        }
    }

    /// Un refus a déjà défait le réglage : la confirmation, devenue fausse, s'en va.
    private func send(_ mutation: UserStateMutation) {
        Task { [weak self, write = port.write] in
            if await !write(mutation) { self?.apply(.closed) }
        }
    }

    /// Une suite s'allonge quand l'historique arrive : c'est la même tant qu'un de ses messages est déjà compté.
    private func count(_ suite: [String]) {
        let known = suite.lazy.compactMap { self.suites[$0] }.first
        if known == nil { suiteCount += 1 }
        let rank = known ?? suiteCount
        for id in suite { suites[id] = rank }
    }
}
