import Combine
import Foundation

// MARK: - Une identité qui change atteint les lignes déjà en cache (#23310)
//
// Le delta de liste se règle sur `Conversation.updatedAt` : une conversation dont SEULE l'identité d'un participant
// change (nom, pseudo, avatar, contour) n'y est jamais resservie. Deux voies l'y ramènent :
// - en temps réel, `user:identity-updated` porte la NOUVELLE version ; le client ne relit que si la sienne diffère ;
// - au retour en ligne (lancement, reconnexion, tirer-pour-rafraîchir), les interlocuteurs des directes sont relus par
//   lot. Le budget de la route d'identités compte les identifiants DISTINCTS du jour : relire les mêmes ne coûte rien.

/// Ce qui relit des identités pour les lignes de liste.
public protocol KnownIdentityRefreshing: Sendable {
    /// La personne à la version annoncée, relue si le cache en garde une autre ; `nil` si elle ne s'obtient pas.
    func refreshed(_ ref: IdentityRef) async -> KnownPerson?
    /// Les identités servies pour `ids`, relues quelle que soit la version gardée ; un lot en échec n'en rend aucune.
    func revalidated(_ ids: [String]) async -> [KnownPerson]
}

extension MeeshyConversation {
    /// La ligne d'un direct dont l'interlocuteur est `person`, repeinte de son identité servie COMPLÈTE (pseudo, nom,
    /// avatar, contour) ; `nil` quand la ligne ne le désigne pas ou que rien ne change. Le nom d'un direct est celui
    /// du compte (`directDisplayName`), donc il suit ; un contour absent d'une identité servie est un contour retiré.
    func wearingIdentity(_ person: KnownPerson) -> MeeshyConversation? {
        guard type == .direct, participantUserId == person.id else { return nil }
        var worn = self
        worn.participantUsername = person.username ?? participantUsername
        worn.participantAvatarURL = person.avatarURL
        worn.participantRing = person.ring
        worn.title = Self.nonBlank(person.name) ?? Self.nonBlank(person.username) ?? title
        let unchanged = worn.participantUsername == participantUsername && worn.participantAvatarURL == participantAvatarURL
            && worn.participantRing == participantRing && worn.title == title
        return unchanged ? nil : worn
    }

    private static func nonBlank(_ value: String?) -> String? {
        guard let value, !value.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        return value
    }
}

/// Les règles pures de la repeinture des interlocuteurs.
enum InterlocutorIdentities {
    /// Au plus une page pleine de personnes de la liste réduite (#23289) : de quoi couvrir les directes visibles sans
    /// peser sur le budget d'identités distinctes.
    static let revalidationLimit = 300

    /// Les interlocuteurs des directes de la liste, dans l'ordre de la liste, une fois chacun.
    static func ids(in conversations: [MeeshyConversation], limit: Int = revalidationLimit) -> [String] {
        var seen = Set<String>()
        let ids = conversations.compactMap { $0.type == .direct ? $0.participantUserId : nil }
        return Array(ids.filter { !$0.isEmpty && seen.insert($0).inserted }.prefix(limit))
    }

    /// La liste repeinte des identités `people` ; `nil` quand aucune ligne ne change.
    static func applying(_ people: [KnownPerson], to conversations: [MeeshyConversation]) -> [MeeshyConversation]? {
        guard !people.isEmpty else { return nil }
        let byId = Dictionary(people.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
        var changed = false
        let repainted = conversations.map { conversation -> MeeshyConversation in
            guard let id = conversation.participantUserId, let person = byId[id],
                  let worn = conversation.wearingIdentity(person) else { return conversation }
            changed = true
            return worn
        }
        return changed ? repainted : nil
    }
}

/// Repeint la liste persistée des conversations quand l'identité d'un interlocuteur change. Rend `true` quand la
/// liste a changé : l'appelant publie alors le changement.
public actor InterlocutorIdentityRepainter {
    private let cache: CacheCoordinator
    private let refresher: KnownIdentityRefreshing
    private let revalidationInterval: TimeInterval
    private var lastRevalidationAt: Date = .distantPast

    public init(cache: CacheCoordinator, refresher: KnownIdentityRefreshing, revalidationInterval: TimeInterval = 300) {
        self.cache = cache
        self.refresher = refresher
        self.revalidationInterval = revalidationInterval
    }

    /// `user:identity-updated` : la personne à sa nouvelle version, puis les lignes qui la désignent.
    public func apply(_ event: UserIdentityUpdatedEvent) async -> Bool {
        guard let person = await refresher.refreshed(IdentityRef(id: event.userId, identityVersion: event.identityVersion))
        else { return false }
        return await repaint(with: [person])
    }

    /// Le retour en ligne : relit les interlocuteurs des directes, au plus une fois par intervalle sauf `force`.
    public func revalidate(force: Bool = false) async -> Bool {
        let now = Date()
        guard force || now.timeIntervalSince(lastRevalidationAt) >= revalidationInterval else { return false }
        lastRevalidationAt = now
        let list = await cache.conversations.load(for: "list").snapshot() ?? []
        let ids = InterlocutorIdentities.ids(in: list)
        guard !ids.isEmpty else { return false }
        return await repaint(with: await refresher.revalidated(ids))
    }

    private func repaint(with people: [KnownPerson]) async -> Bool {
        let list = await cache.conversations.load(for: "list").snapshot() ?? []
        guard InterlocutorIdentities.applying(people, to: list) != nil else { return false }
        await cache.conversations.update(for: "list") { conversations in
            InterlocutorIdentities.applying(people, to: conversations) ?? conversations
        }
        return true
    }
}

/// Le câblage, hors du moteur de synchronisation : `user:identity-updated` repeint en temps réel ; la reconnexion et
/// tout changement de la liste (son chargement au lancement compris) relisent les interlocuteurs, au plus une fois par
/// intervalle. Un changement publie `didChange` — pour l'app, `ConversationSyncEngine.conversationsDidChange`.
public actor InterlocutorIdentityRelay {
    public static let shared = InterlocutorIdentityRelay(
        repainter: InterlocutorIdentityRepainter(cache: .shared, refresher: IdentityRefResolver.shared),
        didChange: { ConversationSyncEngine.shared._conversationsDidChange.send() }
    )

    private let repainter: InterlocutorIdentityRepainter
    private let didChange: @Sendable () -> Void
    private var subscriptions = Set<AnyCancellable>()

    public init(repainter: InterlocutorIdentityRepainter, didChange: @escaping @Sendable () -> Void) {
        self.repainter = repainter
        self.didChange = didChange
    }

    /// Idempotent : un second appel ne double aucun abonnement.
    public func start(socket: MessageSocketProviding, listChanges: AnyPublisher<Void, Never>) {
        guard subscriptions.isEmpty else { return }
        let repainter = repainter, didChange = didChange
        socket.userIdentityUpdated
            .sink { event in Self.publishing(repainter, didChange) { await $0.apply(event) } }
            .store(in: &subscriptions)
        socket.didReconnect
            .sink { Self.publishing(repainter, didChange) { await $0.revalidate() } }
            .store(in: &subscriptions)
        listChanges
            .sink { Self.publishing(repainter, didChange) { await $0.revalidate() } }
            .store(in: &subscriptions)
    }

    public func stop() {
        subscriptions.removeAll()
    }

    /// Relit les interlocuteurs dans une tâche à part : un tirer-pour-rafraîchir annulé ne l'emporte pas.
    public nonisolated func revalidate(force: Bool = false) {
        Self.publishing(repainter, didChange) { await $0.revalidate(force: force) }
    }

    private static func publishing(_ repainter: InterlocutorIdentityRepainter, _ didChange: @escaping @Sendable () -> Void,
                                   _ work: @escaping @Sendable (InterlocutorIdentityRepainter) async -> Bool) {
        Task { if await work(repainter) { didChange() } }
    }
}
