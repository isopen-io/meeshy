import Combine
import Foundation
import MeeshySDK
import MeeshyUI

/// Qui épie quelle conversation, en ce moment (#26257) : l'état reçu, tenu à côté de `PresenceManager.conversationViewers`
/// et vidé avec lui (coupure du socket, déconnexion du compte). Ni persisté, ni historisé.
///
/// Les vues ne l'observent pas : chaque avatar s'abonne au flux de SA conversation (`source`), qui ne livre rien tant
/// que ses épieurs n'ont pas changé. Une ligne se redessine donc seule, et un renouvellement n'en redessine aucune.
@MainActor
final class ConversationPeekersStore {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466) → double-free au
    // démontage hors d'une tâche. Garde : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}

    /// Les épieurs par conversation, moi exclu.
    @Published private(set) var usersByConversation: [String: Set<String>] = [:]

    private var peekers = ConversationPeekers()
    private let viewerId: () -> String?
    private let now: () -> Date
    private let expiry = TaskSlot()
    private var feed: AnyCancellable?

    init(events: AnyPublisher<ConversationPeekingEvent, Never> = MessageSocketManager.shared.conversationPeeking.eraseToAnyPublisher(),
         viewerId: @escaping () -> String? = { AuthManager.shared.currentUser?.id },
         now: @escaping () -> Date = Date.init) {
        self.viewerId = viewerId
        self.now = now
        feed = events
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in self?.apply(event) }
    }

    func users(in conversationId: String) -> Set<String> {
        usersByConversation[conversationId] ?? []
    }

    func apply(_ event: ConversationPeekingEvent) {
        publish(peekers.applying(event, at: now()))
    }

    func noteViewing(_ event: ConversationViewingEvent) {
        publish(peekers.noting(event))
    }

    func noteLeftRoom(of conversationId: String) {
        publish(peekers.leavingRoom(of: conversationId))
    }

    func clear() {
        publish(ConversationPeekers())
    }

    /// Efface les épiages muets — ce que l'échéance rejoue d'elle-même.
    func expireSilent() {
        publish(peekers.expiring(at: now()))
    }

    private func publish(_ next: ConversationPeekers) {
        guard next != peekers else { return }
        peekers = next
        let me = viewerId()
        let shown = next.usersByConversation
            .mapValues { users in me.map { users.subtracting([$0]) } ?? users }
            .filter { !$0.value.isEmpty }
        if shown != usersByConversation { usersByConversation = shown }
        scheduleExpiry()
    }

    private func scheduleExpiry() {
        guard let deadline = peekers.nextExpiry else {
            expiry.cancel()
            return
        }
        let delay = max(deadline.timeIntervalSince(now()), 0)
        expiry.replace(with: Task { @MainActor [weak self] in
            do { try await Task.sleep(for: .seconds(delay)) } catch { return }
            self?.expireSilent()
        })
    }
}

extension ConversationPeekersStore {
    /// Ce que le SDK reçoit pour poser 👀 sur l'avatar d'une conversation.
    var source: ConversationPeekSource {
        ConversationPeekSource { [weak self] conversationId in
            guard let self else { return Just<ConversationPeek?>(nil).eraseToAnyPublisher() }
            return Self.peek(on: conversationId, in: self.$usersByConversation.eraseToAnyPublisher())
        }
    }

    /// Hors de tout acteur (#17042, #17069) : `.values` demande hors du fil principal ; un maillon isolé au MainActor y
    /// piège l'app dès qu'un avatar s'abonne.
    nonisolated static func peek(
        on conversationId: String,
        in peekers: AnyPublisher<[String: Set<String>], Never>,
        name: @escaping @Sendable (String) -> String? = { ConversationPeekWording.name(of: KnownPeopleCache.shared.person(for: $0)) }
    ) -> AnyPublisher<ConversationPeek?, Never> {
        peekers
            .map { $0[conversationId] ?? [] }
            .removeDuplicates()
            .map { @Sendable users in ConversationPeekWording.peek(by: users, name: name) }
            .eraseToAnyPublisher()
    }
}

/// Ce que VoiceOver dit de 👀 : QUI, quand une seule personne connue épie ; COMBIEN, sinon.
nonisolated enum ConversationPeekWording {
    static func name(of person: KnownPerson?) -> String? {
        [person?.name, person?.username].compactMap { $0 }.first { !$0.isEmpty }
    }

    static func peek(by users: Set<String>, name: (String) -> String?) -> ConversationPeek? {
        guard let first = users.first else { return nil }
        guard users.count == 1 else { return ConversationPeek(spoken: many(users.count)) }
        return ConversationPeek(spoken: name(first).map(one(named:)) ?? someone)
    }

    static func one(named name: String) -> String {
        String(format: String(localized: "conversation.peek.a11y.named", defaultValue: "%@ épie la conversation", bundle: .main), name)
    }

    static var someone: String {
        String(localized: "conversation.peek.a11y.someone", defaultValue: "Quelqu’un épie la conversation", bundle: .main)
    }

    static func many(_ count: Int) -> String {
        String.localizedStringWithFormat(
            String(localized: "conversation.peek.a11y.many", bundle: .main), count
        )
    }
}
