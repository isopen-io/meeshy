import Combine
import Foundation
import MeeshySDK

/// Ce que le serveur vient de dire de chaque publication ouverte (#26655).
@MainActor
protocol PublicationReadsProviding: AnyObject {
    /// À appeler AVANT la requête : ce qui change pendant l'aller-retour défait aussi la lecture.
    func begin(_ postId: String) -> PublicationReading
    func settle(_ reading: PublicationReading, served: APIPost)
    func isFresh(_ postId: String) -> Bool
}

/// Une lecture partie du serveur, avec ce qui la garde vraie.
struct PublicationReading: Equatable {
    let postId: String
    let id: Int
    let at: Date
    /// `nil` : aucune connexion ne tenait.
    let connection: Int?
    let reader: [String?]
}

/// Rouverte, une publication ne se relit pas tant que sa lecture a moins de cinq minutes et que rien n'a pu la changer sans
/// se dire : la connexion tient sans coupure depuis cette lecture, et c'est toujours au même lecteur (compte et langues)
/// qu'elle répond. La règle des trois clients (web `publication-detail.ts`, Android `PublicationReads.kt`).
///
/// La date du cache ne la dit pas : elle survit à une coupure et au lancement, et avance à chaque geste sur la publication.
@MainActor
final class PublicationReads: PublicationReadsProviding {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466) → double-free au démontage hors d'une tâche.
    // Garde : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}
    static let shared = PublicationReads()
    static let reopenedInterval: TimeInterval = 5 * 60

    private let socket: any SocialSocketProviding
    private let reader: @MainActor () -> [String?]
    private let now: @MainActor () -> Date
    private var pending: [String: PublicationReading] = [:]
    private var settled: [String: PublicationReading] = [:]
    private var connections = 0
    private var readings = 0
    private var cancellables = Set<AnyCancellable>()

    init(
        socket: any SocialSocketProviding = SocialSocketManager.shared,
        reader: @escaping @MainActor () -> [String?] = PublicationReads.signedInReader,
        accounts: AnyPublisher<String?, Never> = AuthManager.shared.$currentUser.map { $0?.id }.eraseToAnyPublisher(),
        now: @escaping @MainActor () -> Date = { Date() }
    ) {
        self.socket = socket
        self.reader = reader
        self.now = now
        socket.didReconnect
            .sink { [weak self] _ in self?.reopenConnection() }
            .store(in: &cancellables)
        // Quitter un compte ferme la connexion sans que la suivante se dise un retour (`SocialSocketManager.disconnect`).
        accounts.removeDuplicates().dropFirst()
            .sink { [weak self] _ in self?.reopenConnection() }
            .store(in: &cancellables)
        // Ce que la copie gardée ne reçoit pas : la diffusion d'une modification tait les mentions silencieuses, et une
        // traduction n'atteint que le post affiché. Les comptes, eux, s'y écrivent (`CacheCoordinator+PostEngagement`).
        socket.postUpdated.map(\.id)
            .merge(
                with: socket.postDeleted,
                socket.postTranslationUpdated.map(\.postId),
                socket.mediaCaptionTranslationUpdated.map(\.postId)
            )
            .receive(on: DispatchQueue.main)
            .sink { [weak self] postId in self?.forget(postId) }
            .store(in: &cancellables)
    }

    static func signedInReader() -> [String?] {
        guard let user = AuthManager.shared.currentUser else { return [] }
        return [user.id, user.systemLanguage, user.regionalLanguage, user.customDestinationLanguage]
    }

    func begin(_ postId: String) -> PublicationReading {
        readings += 1
        let reading = PublicationReading(
            postId: postId, id: readings, at: now(), connection: heldConnection, reader: reader())
        settled[postId] = nil
        pending[postId] = reading
        return reading
    }

    func settle(_ reading: PublicationReading, served: APIPost) {
        guard pending[reading.postId] == reading else { return }
        pending[reading.postId] = nil
        guard !Self.isGuarded(served) else { return }
        settled = settled.filter { isCurrent($0.value) }
        settled[reading.postId] = reading
    }

    func isFresh(_ postId: String) -> Bool {
        guard let reading = settled[postId] else { return false }
        return isCurrent(reading)
    }

    private var heldConnection: Int? { socket.isConnected ? connections : nil }

    private func isCurrent(_ reading: PublicationReading) -> Bool {
        reading.connection != nil && reading.connection == heldConnection && reading.reader == reader()
            && now().timeIntervalSince(reading.at) < Self.reopenedInterval
    }

    private func reopenConnection() { connections += 1 }

    private func forget(_ postId: String) {
        pending[postId] = nil
        settled[postId] = nil
    }

    /// Protégée, ou qui s'éteint : relue à chaque ouverture.
    private static func isGuarded(_ post: APIPost) -> Bool {
        post.expiresAt != nil || post.copiesEphemeralSource || (post.referenceAccess ?? ReferenceAccess.none) != ReferenceAccess.none
            || post.repostOf?.copiesEphemeralSource == true
    }
}
