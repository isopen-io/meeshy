import Combine
import Foundation
import MeeshySDK
import MeeshyUI

/// Qui épie quelle conversation, en ce moment (#26257) : l'état reçu, tenu à côté de `PresenceManager.conversationViewers`
/// et vidé avec lui (coupure du socket, déconnexion du compte). Jamais persisté.
///
/// Le journal de la session (#26295) s'en DÉRIVE : une coupure de notre lien (`noteLinkLost`) y ferme les épiages en
/// cours sans l'effacer, un changement de compte (`clear`) l'efface.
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

    /// Qui a épié quoi depuis que l'app est ouverte, en mémoire seulement.
    @Published private(set) var journal = ConversationPeekJournal()

    private var peekers = ConversationPeekers()
    /// Le compte dont le journal parle : un autre compte repart de zéro.
    private var journalOwner: String?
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
        expireSilent()
        publish(peekers.applying(event, at: now()))
    }

    /// Une nouvelle session socket jette ce qu'on savait sans rien apprendre des personnes : c'est une coupure.
    func noteViewing(_ event: ConversationViewingEvent) {
        expireSilent()
        if case .sessionStarted = event {
            publish(peekers.noting(event), cause: .linkLost)
        } else {
            publish(peekers.noting(event))
        }
    }

    func noteLeftRoom(of conversationId: String) {
        publish(peekers.leavingRoom(of: conversationId))
    }

    /// Notre lien est tombé : 👀 s'éteint partout, et le journal garde les épiages, prêts à reprendre.
    func noteLinkLost() {
        expireSilent()
        publish(ConversationPeekers(), cause: .linkLost)
    }

    /// Le compte part : ni 👀, ni journal.
    func clear() {
        publish(ConversationPeekers())
        if journal != ConversationPeekJournal() { journal = ConversationPeekJournal() }
    }

    /// Efface les épiages muets — ce que l'échéance rejoue d'elle-même. Chacun s'arrête à SON échéance : l'app
    /// endormie se réveille bien après, et l'heure notée ne doit pas être celle du réveil.
    func expireSilent() {
        let current = now()
        while let deadline = peekers.nextExpiry, deadline <= current {
            let next = peekers.expiring(at: deadline)
            guard next != peekers else { break }
            publish(next, at: deadline)
        }
        publish(peekers.expiring(at: current))
    }

    private func publish(_ next: ConversationPeekers, cause: ConversationPeekJournal.Cause = .announced, at instant: Date? = nil) {
        guard next != peekers else { return }
        peekers = next
        let me = viewerId()
        let shown = next.usersByConversation
            .mapValues { users in me.map { users.subtracting([$0]) } ?? users }
            .filter { !$0.value.isEmpty }
        if shown != usersByConversation {
            let known = journalOwner == me ? journal : ConversationPeekJournal()
            journalOwner = me
            journal = known.noting(before: usersByConversation, after: shown, at: instant ?? now(), cause: cause)
            usersByConversation = shown
        }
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

    /// Ce que la modale et l'en-tête lisent d'une conversation, tout de suite.
    func reading(of conversationId: String) -> ConversationPeekReading {
        ConversationPeekReading(users: users(in: conversationId), sessions: journal.sessions(in: conversationId))
    }

    /// … puis à chaque changement de CETTE conversation.
    func readings(of conversationId: String) -> AnyPublisher<ConversationPeekReading, Never> {
        Self.readings(of: conversationId, peekers: $usersByConversation.eraseToAnyPublisher(),
                      journal: $journal.eraseToAnyPublisher())
    }

    /// Hors de tout acteur, pour la même raison que `peek(on:in:name:)`.
    nonisolated static func readings(
        of conversationId: String,
        peekers: AnyPublisher<[String: Set<String>], Never>,
        journal: AnyPublisher<ConversationPeekJournal, Never>
    ) -> AnyPublisher<ConversationPeekReading, Never> {
        peekers
            .combineLatest(journal)
            .map { @Sendable users, journal in
                ConversationPeekReading(users: users[conversationId] ?? [], sessions: journal.sessions(in: conversationId))
            }
            .removeDuplicates()
            .eraseToAnyPublisher()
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

/// L'épiage d'UNE conversation : qui y épie en ce moment, dans l'ordre d'arrivée, et la session, la plus récente d'abord.
nonisolated struct ConversationPeekReading: Equatable, Sendable {
    let peekers: [String]
    let sessions: [ConversationPeekSession]

    init(users: Set<String>, sessions: [ConversationPeekSession]) {
        let since = Dictionary(sessions.filter(\.isOngoing).map { ($0.userId, $0.startedAt) },
                               uniquingKeysWith: { latest, _ in latest })
        self.peekers = users.sorted { lhs, rhs in
            (since[lhs] ?? .distantFuture, lhs) < (since[rhs] ?? .distantFuture, rhs)
        }
        self.sessions = sessions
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

    /// La ligne sous le nom de l'en-tête déplié : un nom, deux noms, sinon un nombre.
    static func headerLine(names: [String?]) -> String? {
        switch names.count {
        case 0:
            return nil
        case 1:
            return names[0].map(one(named:)) ?? someone
        default:
            guard names.count == 2, let first = names[0], let second = names[1] else {
                return String.localizedStringWithFormat(
                    String(localized: "conversation.peek.line.many", bundle: .main), names.count
                )
            }
            return String(format: String(localized: "conversation.peek.line.two",
                                         defaultValue: "%1$@ et %2$@ épient la conversation", bundle: .main), first, second)
        }
    }
}
