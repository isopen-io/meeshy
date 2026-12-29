import Combine
import Foundation
import MeeshySDK

/// **Le fil d'une conversation, relu pour les réponses suggérées à chaque changement de ce que l'écran sert (#22908).**
///
/// Il écoute ce qui change le texte servi ou le témoin de la visite — messages, traductions, langue choisie sur
/// une bulle, vue unique ouverte, clair posé sur l'appareil, flou levé, régime de la conversation —, regroupe
/// les rafales en une relecture, et remet l'entrée de la loi au coordinateur. La frappe et le défilement passent
/// sans attendre : la liste se cache au premier caractère, pas après lui.
///
/// Il suit aussi le réglage de la personne (#22911) : coupé, la liste part à l'instant et le fil ne se relit plus ;
/// rallumé, la relecture suivante la rend.
///
/// Tout vit en mémoire et meurt au départ de l'écran (`detach`) : rien ne s'écrit, rien ne se journalise.
@MainActor
final class ConversationSuggestionFeed: ObservableObject {
    nonisolated deinit {}

    /// Le temps de laisser une rafale de publications se poser avant de relire le fil.
    static let settle: Duration = .milliseconds(120)

    let coordinator: SuggestedRepliesCoordinator

    private let blurWitness: BlurRevealWitness
    private let setting: any SuggestedRepliesSettingProviding
    private let clock: () -> Date
    private weak var viewModel: ConversationViewModel?
    private var composerEmpty = true
    private var anchorDisplayed = false
    private var suggestedRepliesEnabled = true
    private var displayedFlames: Set<String> = []
    private var subscriptions: Set<AnyCancellable> = []
    private var pendingRefresh: Task<Void, Never>?

    init(
        coordinator: SuggestedRepliesCoordinator = SuggestedRepliesCoordinator(),
        blurWitness: BlurRevealWitness = .shared,
        setting: any SuggestedRepliesSettingProviding = UserPreferencesManager.shared,
        clock: @escaping () -> Date = Date.init
    ) {
        self.coordinator = coordinator
        self.blurWitness = blurWitness
        self.setting = setting
        self.clock = clock
    }

    func attach(to viewModel: ConversationViewModel, composer: ConversationComposerTextModel, anchorDisplayed: Bool) {
        detach()
        self.viewModel = viewModel
        self.anchorDisplayed = anchorDisplayed
        composerEmpty = Self.isEmpty(composer.text)
        suggestedRepliesEnabled = setting.isSuggestedRepliesEnabled
        setting.suggestedRepliesEnabledChanges
            .sink { [weak self] enabled in self?.settingDidChange(enabled: enabled) }
            .store(in: &subscriptions)
        changes(of: viewModel)
            .sink { [weak self] in self?.scheduleRefresh() }
            .store(in: &subscriptions)
        composer.$text
            .map(Self.isEmpty)
            .removeDuplicates()
            .dropFirst()
            .sink { [weak self] empty in self?.composerDidChange(empty: empty) }
            .store(in: &subscriptions)
        refresh()
    }

    func setAnchorDisplayed(_ displayed: Bool) {
        guard displayed != anchorDisplayed else { return }
        anchorDisplayed = displayed
        refresh()
    }

    func detach() {
        subscriptions.removeAll()
        pendingRefresh?.cancel()
        pendingRefresh = nil
        displayedFlames = []
        viewModel = nil
        coordinator.cancel()
    }

    // MARK: - La relecture

    private func composerDidChange(empty: Bool) {
        composerEmpty = empty
        refresh()
    }

    /// La valeur publiée fait foi : `@Published` publie avant d'écrire, relire le réglage rendrait l'ancienne.
    private func settingDidChange(enabled: Bool) {
        guard enabled != suggestedRepliesEnabled else { return }
        suggestedRepliesEnabled = enabled
        refresh()
    }

    /// Les publications partent AVANT que la valeur ne change (`@Published`) : la relecture attend le tour
    /// suivant, et une rafale n'en demande qu'une.
    private func scheduleRefresh() {
        guard pendingRefresh == nil else { return }
        pendingRefresh = Task { [weak self] in
            guard await cancellableSleep(for: Self.settle) else { return }
            self?.pendingRefresh = nil
            self?.refresh()
        }
    }

    private func refresh() {
        guard let viewModel else { return }
        let messages = suggestedRepliesEnabled ? ConversationSuggestionSource.window(of: viewModel) : []
        noteDisplayedFlames(among: messages, in: viewModel)
        let input = ConversationSuggestionSource.input(
            messages: messages,
            served: { ConversationSuggestionSource.served($0, in: viewModel) },
            visit: ConversationSuggestionVisit(revealedBlurs: blurWitness.revealed.value, displayedFlames: displayedFlames),
            frame: frame(of: viewModel)
        )
        coordinator.update(input, regime: viewModel.currentConversation?.encryptionMode ?? "")
    }

    /// Une flamme entre si elle a été à l'écran pendant la visite : la liste dit ce qu'elle montre, la visite
    /// d'après-lecture ce qu'elle a compté.
    private func noteDisplayedFlames(among messages: [MeeshyMessage], in viewModel: ConversationViewModel) {
        let onScreen = viewModel.isMessageOnScreen
        let seen = messages.filter { message in
            let nature = message.contentExitLaw.nature
            return (nature == .timedFlame || nature == .afterReadFlame) && onScreen?(message.id) == true
        }
        displayedFlames.formUnion(seen.map(\.id))
        displayedFlames.formUnion(viewModel.afterReadVisit.displayed)
    }

    private func frame(of viewModel: ConversationViewModel) -> ConversationSuggestionFrame {
        let conversation = viewModel.currentConversation
        return ConversationSuggestionFrame(
            viewerId: viewModel.currentUserId,
            readerLanguage: viewModel.preferredLanguages.first,
            composerEmpty: composerEmpty,
            anchorDisplayed: anchorDisplayed,
            isGroup: conversation.map { !Self.oneToOne.contains($0.type) } ?? true,
            activeMembers: conversation?.memberCount,
            suggestedRepliesEnabled: suggestedRepliesEnabled,
            now: clock()
        )
    }

    private func changes(of viewModel: ConversationViewModel) -> AnyPublisher<Void, Never> {
        Publishers.MergeMany(
            viewModel.$messages.map { _ in () }.eraseToAnyPublisher(),
            viewModel.$messageTranslations.map { _ in () }.eraseToAnyPublisher(),
            viewModel.$bubbleLanguageSelections.map { _ in () }.eraseToAnyPublisher(),
            viewModel.$revealedViewOnceIds.map { _ in () }.eraseToAnyPublisher(),
            viewModel.$currentConversation.map { _ in () }.eraseToAnyPublisher(),
            viewModel.startupDependencies.endToEndClear.$adopted.map { _ in () }.eraseToAnyPublisher(),
            blurWitness.revealed.map { _ in () }.eraseToAnyPublisher()
        )
        .eraseToAnyPublisher()
    }

    private static let oneToOne: Set<MeeshyConversation.ConversationType> = [.direct, .bot]

    nonisolated private static func isEmpty(_ text: String) -> Bool {
        text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}
