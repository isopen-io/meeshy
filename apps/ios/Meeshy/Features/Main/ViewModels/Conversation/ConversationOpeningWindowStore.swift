import Foundation
import UIKit
import MeeshySDK

/// Ce qu'une conversation montre en s'ouvrant, lu AVANT le toucher (#24171) : la fenêtre que
/// `MessageStore.loadInitialSnapshot` lirait et les traductions que la peinture poserait, pour le compte
/// et le prisme qui l'ont lue. Posée dans le ViewModel à sa construction, elle met les bulles dans la
/// PREMIÈRE image de l'ouverture ; la peinture qui suit relit les mêmes lignes et ne republie rien.
struct ConversationOpeningWindow: Equatable {
    let ownerId: String
    let prism: [String]
    let records: [MessageRecord]
    let translations: [String: [MessageTranslation]]
}

/// Les traductions qu'une ouverture pose, dans l'ordre de la peinture : les récentes de la base, puis le
/// cache, puis la base pour ce que le cache ne couvre pas. UNE fonction pour la préparation et la peinture :
/// deux ordres rendraient deux dictionnaires, et la peinture republierait ce que la préparation a posé.
@MainActor
enum ConversationOpeningTranslations {
    static let recentLimit = 80

    static func resolve(
        messageIds: [String],
        recent: [String: [TranslationRecord]],
        source: ConversationTranslationSourcing,
        prism: Set<String>
    ) async -> [String: [MessageTranslation]] {
        let fromRecent = MessageTranslationMerge.absorbing(
            recent.map { ($0.key, MessageTranslationMerge.translations(from: $0.value, messageId: $0.key)) },
            into: [:], prism: prism
        )
        let cached = await source.cached(for: messageIds)
        let fromCache = MessageTranslationMerge.absorbing(
            cached.map { ($0.key, MessageTranslationMerge.translations(from: $0.value)) },
            into: fromRecent, prism: prism
        )
        let uncovered = messageIds.filter { fromCache[$0]?.isEmpty ?? true }
        guard !uncovered.isEmpty else { return fromCache }
        let persisted = await source.persisted(for: uncovered)
        return MessageTranslationMerge.absorbing(
            persisted.map { ($0.key, MessageTranslationMerge.translations(from: $0.value, messageId: $0.key)) },
            into: fromCache, prism: prism
        )
    }
}

/// Ce que l'ouverture pose dans le ViewModel à sa construction (#24171), avant que la liste ne se charge.
@MainActor
enum ConversationOpeningSeed {
    /// La conversation de la ligne touchée et, si le toucher l'a préparée, la fenêtre de ses bulles.
    /// Ce que l'ouverture a fait de sa fenêtre : la trace (`perf:ios.conversation.seed`) dit si les bulles
    /// étaient dans la première image, et sinon pourquoi.
    enum Outcome: String, Equatable {
        case served, noConversation, notPrepared, threadPopulated, emptyWindow, encrypted, otherPrism
    }

    @discardableResult
    static func seed(
        _ conversation: MeeshyConversation?, into viewModel: ConversationViewModel,
        windows: ConversationOpeningWindowPreparing = ConversationOpeningWindowStore.shared,
        ownerId: String? = AuthManager.shared.currentUser?.id
    ) -> Outcome {
        seed(conversation: conversation, into: viewModel)
        guard let conversation, let ownerId else { return .noConversation }
        guard let window = windows.window(for: conversation.id, ownerId: ownerId) else { return .notPrepared }
        return seed(window: window, into: viewModel)
    }

    /// La conversation connue dès la construction donne à la PREMIÈRE peinture son régime de chiffrement
    /// et sa peau : arrivée après coup, elle faisait reconfigurer toutes les cellules une fois les bulles
    /// affichées. Le cache la confirme ensuite sans repeindre ce qui n'a pas changé.
    static func seed(conversation: MeeshyConversation?, into viewModel: ConversationViewModel) {
        guard viewModel.currentConversation == nil, let conversation, conversation.id == viewModel.conversationId else { return }
        viewModel.currentConversation = conversation
    }

    /// La liste applique la fenêtre à son premier chargement : les bulles sont dans la PREMIÈRE image.
    /// Refusée pour un autre prisme (la peinture la remplacerait sous les yeux), pour un fil déjà peuplé
    /// et pour une conversation chiffrée de bout en bout, dont le clair ne naît qu'au déchiffrement.
    /// Bulles, traductions et métadonnées audio se posent dans la même tranche synchrone.
    @discardableResult
    static func seed(window: ConversationOpeningWindow, into viewModel: ConversationViewModel) -> Outcome {
        guard viewModel.messageStore.messages.isEmpty else { return .threadPopulated }
        guard !window.records.isEmpty else { return .emptyWindow }
        guard ConversationOpeningWindowStore.prepares(encryptionMode: viewModel.encryptionModeAtOpening) else { return .encrypted }
        guard window.prism == viewModel.preferredLanguages else { return .otherPrism }
        viewModel.absorbTranslations(
            window.translations.map { ($0.key, $0.value) }, prism: MessageTranslationMerge.prism(of: window.prism)
        )
        viewModel.messageStore.apply(records: window.records)
        viewModel.hydrateMetadataFromGRDB(from: window.records)
        return .served
    }
}

@MainActor
protocol ConversationOpeningWindowPreparing: AnyObject {
    func prepare(conversationId: String, encryptionMode: String?)
    func window(for conversationId: String, ownerId: String) -> ConversationOpeningWindow?
}

/// Les fenêtres d'ouverture préparées — au plus `capacity`, la moins récemment servie part la première.
///
/// La préparation part au POSER du doigt sur la ligne : entre ce contact et le toucher qui ouvre, il
/// reste le temps de lire la fenêtre hors de la boucle principale. Une fenêtre n'est servie que si elle
/// dit encore vrai : toute écriture de sa conversation la retire, comme le passage en arrière-plan et
/// l'alerte mémoire, et un autre compte ne la lit jamais. Une conversation verrouillée ne se prépare
/// pas ; une conversation chiffrée de bout en bout non plus, son clair ne naît qu'à l'ouverture.
@MainActor
final class ConversationOpeningWindowStore: ConversationOpeningWindowPreparing {
    typealias Reader = @MainActor (String) async -> ConversationOpeningWindow?

    static let shared = ConversationOpeningWindowStore(
        read: { await ConversationOpeningWindowStore.readLive(conversationId: $0) },
        isContentLocked: { ConversationLockManager.shared.hidesContent(of: $0) }
    )

    nonisolated static let defaultCapacity = 8

    private let capacity: Int
    private let read: Reader
    private let isContentLocked: @MainActor (String) -> Bool
    private var windows: [String: ConversationOpeningWindow] = [:]
    private var recency: [String] = []
    private var reading: Set<String> = []
    private var invalidations: [String: Int] = [:]
    private var epoch = 0
    private var observers: [NSObjectProtocol] = []

    init(
        capacity: Int = ConversationOpeningWindowStore.defaultCapacity,
        read: @escaping Reader,
        isContentLocked: @escaping @MainActor (String) -> Bool,
        notificationCenter: NotificationCenter = .default
    ) {
        self.capacity = capacity
        self.read = read
        self.isContentLocked = isContentLocked
        observe(notificationCenter)
    }

    nonisolated deinit {}

    func prepare(conversationId: String, encryptionMode: String?) {
        guard Self.prepares(encryptionMode: encryptionMode),
              windows[conversationId] == nil,
              !reading.contains(conversationId),
              !isContentLocked(conversationId) else { return }
        reading.insert(conversationId)
        let stamp = (epoch, invalidations[conversationId, default: 0])
        Task { [weak self] in
            guard let self else { return }
            let window = await self.read(conversationId)
            self.reading.remove(conversationId)
            guard let window, !window.records.isEmpty,
                  (self.epoch, self.invalidations[conversationId, default: 0]) == stamp,
                  !self.isContentLocked(conversationId) else { return }
            self.store(window, for: conversationId)
        }
    }

    func window(for conversationId: String, ownerId: String) -> ConversationOpeningWindow? {
        guard let window = windows[conversationId] else { return nil }
        guard window.ownerId == ownerId, !isContentLocked(conversationId) else {
            invalidate(conversationId)
            return nil
        }
        touch(conversationId)
        return window
    }

    func purge() {
        windows.removeAll()
        recency.removeAll()
        epoch += 1
    }

    /// Le chiffrement de bout en bout et le régime hybride gardent leur clair hors de toute préparation :
    /// la fenêtre n'en tiendrait que l'enveloppe, et la bulle passerait de l'enveloppe au clair sous les yeux.
    /// Ce que la ligne fait quand le doigt se pose : préparer SA fenêtre, sans retenir la ligne.
    static func preparing(_ conversation: MeeshyConversation) -> () -> Void {
        { [id = conversation.id, mode = conversation.encryptionMode] in shared.prepare(conversationId: id, encryptionMode: mode) }
    }

    nonisolated static func prepares(encryptionMode: String?) -> Bool {
        guard let encryptionMode else { return true }
        return encryptionMode == "server"
    }

    // MARK: - Tenue

    private func store(_ window: ConversationOpeningWindow, for conversationId: String) {
        windows[conversationId] = window
        touch(conversationId)
        while recency.count > capacity, let oldest = recency.first {
            recency.removeFirst()
            windows[oldest] = nil
        }
    }

    private func touch(_ conversationId: String) {
        recency.removeAll { $0 == conversationId }
        recency.append(conversationId)
    }

    private func invalidate(_ conversationId: String) {
        windows[conversationId] = nil
        recency.removeAll { $0 == conversationId }
        invalidations[conversationId, default: 0] += 1
    }

    private func observe(_ center: NotificationCenter) {
        observers = [
            center.addObserver(forName: .messageStoreShouldRefresh, object: nil, queue: .main) { [weak self] notification in
                guard let conversationId = notification.userInfo?["conversationId"] as? String else { return }
                MainActor.assumeIsolated { self?.invalidate(conversationId) }
            },
            center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.purge() }
            },
            center.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.purge() }
            }
        ]
    }

    // MARK: - Lecture réelle

    private static func readLive(conversationId: String) async -> ConversationOpeningWindow? {
        guard let user = AuthManager.shared.currentUser else { return nil }
        let prism = ConversationLanguagePreferences(user: user).resolved
        let persistence = DependencyContainer.shared.messagePersistence
        let source = ConversationTranslationSource(persistence: persistence)
        let repository = MessageRepository(persistence: persistence)
        let windowSize = MessageStore.initialWindowSize
        async let recent = source.recentPersisted(conversationId: conversationId, limit: ConversationOpeningTranslations.recentLimit)
        let records = await latestWindow(of: conversationId, in: repository, size: windowSize)
        guard !records.isEmpty else { return nil }
        let translations = await ConversationOpeningTranslations.resolve(
            messageIds: records.map(\.localId), recent: await recent, source: source,
            prism: MessageTranslationMerge.prism(of: prism)
        )
        return ConversationOpeningWindow(ownerId: user.id, prism: prism, records: records, translations: translations)
    }

    @concurrent
    private nonisolated static func latestWindow(of conversationId: String, in repository: MessageRepository, size: Int) async -> [MessageRecord] {
        (try? repository.messageWindow(conversationId: conversationId, mode: .latest, anchor: nil, initialWindowSize: size)) ?? []
    }
}
