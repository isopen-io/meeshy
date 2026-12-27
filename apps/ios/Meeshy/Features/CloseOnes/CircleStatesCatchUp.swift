import Combine
import Foundation
import MeeshySDK

/// D'OÙ UN CENTRE LIT L'INSTANT PRÉSENT DE SES PROCHES : la lecture à chaque socket accrochée (`read`), et ce qui
/// demande de la rejouer entre deux connexions (`opened`, une personne vient d'atteindre le cercle de cet état).
struct CircleStateSource<Item: Sendable> {
    let read: @Sendable @concurrent () async throws -> [Item]
    let opened: AnyPublisher<Void, Never>

    /// Sans rattrapage commun : la route unitaire du centre, et rien entre deux connexions.
    static func unit(_ read: @escaping @Sendable @concurrent () async throws -> [Item]) -> CircleStateSource {
        CircleStateSource(read: read, opened: Empty<Void, Never>().eraseToAnyPublisher())
    }
}

/// LE RATTRAPAGE COMMUN DES ÉTATS DE MES PROCHES (#26644, #26659) — treize centres lisaient chacun leur route à chaque
/// connexion, même sans personne à qui ces états puissent appartenir.
///
/// - **Une seule réponse par connexion** : les demandes d'une même rafale partent en un `GET /relations/states`, dont
///   chaque centre reçoit son bloc pour le magasin qu'il tient déjà.
/// - **Aucune lecture sans lien** : un état dont aucun lien n'atteint le niveau minimal se lit « personne », sans
///   requête. L'équipe de la plateforme a ces états sans lien : elle lit toujours. Des liens qu'on n'a pas pu lire, ou
///   servis jusqu'à leur plafond, ne prouvent aucune absence : on lit.
/// - **Une élévation relance** les états qu'elle ouvre (`relation:level-raised`).
/// - **Repli bloc par bloc** : un bloc absent, une passerelle plus ancienne ou une erreur de la route commune rendent
///   la route unitaire de l'état. Hors ligne, limité ou en panne, l'erreur remonte : le centre garde ce qu'il tient.
///
/// La RÉCEPTION en direct ne passe jamais ici : un état ou une alerte reçus par la socket s'appliquent sans condition.
@MainActor
final class CircleStatesCatchUp {

    private nonisolated struct Batch: Sendable {
        let highest: RelationLevel
        /// `nil` : pas de réponse commune, chaque état lit sa route unitaire.
        let served: Result<RelationStatesSnapshot?, Error>
    }

    /// Miroir de `MAX_RELATION_LINKS` (passerelle) : au-delà, la liste servie n'est plus complète.
    static let linksServedAtMost = 500
    /// Une passerelle mise à jour sert la route commune : l'absence apprise ne vaut pas pour toujours.
    static let olderGatewayLifetime: TimeInterval = 6 * 3600

    private let relations: RelationsProviding
    private let states: RelationStatesProviding
    private let viewerRole: () -> String?
    private let levelEvents: AnyPublisher<RelationLevelRaisedEvent, Never>
    private let pause: @Sendable @concurrent () async -> Void
    private let now: () -> Date

    private(set) var waiting = Set<RelationStateKind>()
    private var gathering: Task<Batch, Never>?
    private var olderGatewayUntil: Date?

    nonisolated deinit {}

    init(
        relations: RelationsProviding,
        states: RelationStatesProviding,
        viewerRole: @escaping () -> String?,
        levelEvents: AnyPublisher<RelationLevelRaisedEvent, Never> = RelationEvents.levelRaised,
        pause: @escaping @Sendable @concurrent () async -> Void,
        now: @escaping () -> Date = { Date() }
    ) {
        self.relations = relations
        self.states = states
        self.viewerRole = viewerRole
        self.levelEvents = levelEvents
        self.pause = pause
        self.now = now
    }

    /// La source d'un centre : son bloc de la réponse commune, sa route unitaire en repli.
    func source<Item: Sendable>(
        _ kind: RelationStateKind,
        from block: @escaping @Sendable (RelationStatesSnapshot) -> [Item]?,
        unit: @escaping @Sendable @concurrent () async throws -> [Item]
    ) -> CircleStateSource<Item> {
        CircleStateSource(
            read: { [self] in try await read(kind, from: block, unit: unit) },
            opened: Self.openings(of: kind, in: levelEvents)
        )
    }

    /// La socket publie hors du fil principal : ces étapes n'héritent d'aucune isolation.
    private nonisolated static func openings(
        of kind: RelationStateKind, in raises: AnyPublisher<RelationLevelRaisedEvent, Never>
    ) -> AnyPublisher<Void, Never> {
        raises
            .filter { $0.level >= kind.minimumLevel }
            .map { _ in () }
            .eraseToAnyPublisher()
    }

    func read<Item: Sendable>(
        _ kind: RelationStateKind,
        from block: @Sendable (RelationStatesSnapshot) -> [Item]?,
        unit: @escaping @Sendable @concurrent () async throws -> [Item]
    ) async throws -> [Item] {
        let batch = await join(kind).value
        guard kind.minimumLevel <= batch.highest else { return [] }
        guard let snapshot = try batch.served.get(), let items = block(snapshot) else { return try await unit() }
        return items
    }

    // MARK: - La rafale

    private func join(_ kind: RelationStateKind) -> Task<Batch, Never> {
        waiting.insert(kind)
        if let gathering { return gathering }
        let batch = Task { await self.run() }
        gathering = batch
        return batch
    }

    /// La rafale reste ouverte tant que rien n'est parti : qui arrive pendant la lecture des liens en est encore.
    private func run() async -> Batch {
        await pause()
        let highest = await highestLevel()
        let asked = RelationStateKind.allCases.filter { waiting.contains($0) && $0.minimumLevel <= highest }
        waiting.removeAll()
        gathering = nil
        guard !asked.isEmpty, !isGatewayOlder else { return Batch(highest: highest, served: .success(nil)) }
        do {
            let snapshot = try await states.states(asked)
            return Batch(highest: highest, served: .success(snapshot))
        } catch {
            return Batch(highest: highest, served: fallback(after: error))
        }
    }

    /// Le plus haut niveau qui me relie à quelqu'un ; `blood` (tout s'ouvre) quand rien ne permet de l'affirmer.
    private func highestLevel() async -> RelationLevel {
        guard let role = viewerRole(), PlatformRole(caseFolding: role)?.isTeam != true else { return .blood }
        guard let links = try? await relations.links(), links.count < Self.linksServedAtMost else { return .blood }
        return links.map { max($0.effectiveLevel, $0.toolLevel) }.max() ?? .public
    }

    private var isGatewayOlder: Bool {
        guard let olderGatewayUntil else { return false }
        return now() < olderGatewayUntil
    }

    private func fallback(after error: Error) -> Result<RelationStatesSnapshot?, Error> {
        if OlderGatewayRefusal.matches(error) {
            olderGatewayUntil = now().addingTimeInterval(Self.olderGatewayLifetime)
            return .success(nil)
        }
        if case MeeshyError.server(let status, _) = error, status == 500 { return .success(nil) }
        return .failure(error)
    }
}

extension CircleStatesCatchUp {

    /// Le câblage de production. La pause laisse les treize centres, réveillés par la même connexion, se joindre à la
    /// rafale ; elle ne retient aucun affichage, chaque magasin montrant déjà ce qu'il garde.
    static let shared = CircleStatesCatchUp(
        relations: RelationsService.shared,
        states: RelationsService.shared,
        viewerRole: { AuthManager.shared.currentUser?.role },
        pause: { do { try await Task.sleep(for: .milliseconds(50)) } catch { return } }
    )
}
