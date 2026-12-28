import Foundation

// MARK: - Protocol

/// La lecture des cercles et le rituel du Sang (`/api/v1/relations`, #13933, #13938).
///
/// Le service ne décide d'aucun niveau : la passerelle sert le lien, sa progression et son
/// éligibilité ; il porte les phases du rituel et laisse les refus typés remonter
/// (`RelationRefusal.from`).
public protocol RelationsProviding: Sendable {
    func links() async throws -> [RelationLink]
    /// `GET /relations/:userId` — le lien avec UNE personne, blocage de montée compris quand il est servi.
    func link(userId: String) async throws -> RelationLink
    /// `POST /relations/:userId/level` — baisse MON accord vers `level` (`public` annule le lien). Silencieux.
    func lower(userId: String, to level: RelationLevel) async throws -> RelationLink
    func config() async throws -> RelationsConfig
    /// `GET /relations/now-playing` — les écoutes de mes Proches et de mes Sangs, déjà tronquées pour moi (#16755).
    func nowPlaying() async throws -> [NowPlayingChanged]
    /// `GET /relations/locations?bbox=` — les positions qu'on me partage, à la précision qu'on m'a donnée (#16983).
    /// `nil` couvre toute la carte.
    func sharedLocations(within bounds: SharedLocationBounds?) async throws -> [SharedLocationChanged]
    /// `GET /relations/locations/mine` — MON partage tel que la passerelle le sert : chacun de mes appareils s'y recale
    /// (#18389, #18578). Jamais une position.
    func ownSharedLocation() async throws -> SharedLocationOwnSnapshot
    func ritual(
        userId: String,
        phase: RelationRitualPhase,
        token: String?,
        consents: RelationRitualConsents?
    ) async throws -> RelationRitualStep
}

/// `GET /relations/states?kinds=…` (#26659) — les états de mes proches en une réponse.
public protocol RelationStatesProviding: Sendable {
    func states(_ kinds: [RelationStateKind]) async throws -> RelationStatesSnapshot
}

/// `GET /relations?expand=identity` (#26653) — qui sont mes liens, en une lecture au lieu d'une fiche par personne.
public protocol RelationIdentitiesProviding: Sendable {
    /// Vide chez une passerelle qui ne joint pas l'identité.
    func identities() async throws -> [RelationIdentity]
}

public final class RelationsService: RelationsProviding, Sendable {
    /// Ce qui arrive par la socket (une élévation, un rituel mené au bout, un geste de mes autres appareils) change mes
    /// liens : la lecture partagée l'oublie dans le même tour, avant qu'un écran prévenu par le même événement ne la relise.
    public static let shared: RelationsService = {
        let service = RelationsService()
        [Notification.Name.relationLevelRaised, .relationRitualCompleted, .ownRelationGesture].forEach { name in
            _ = NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { _ in service.forgetLinks() }
        }
        return service
    }()

    /// La rafale d'une ouverture de session (annuaire, Talkie, Proches, états) tient dans cette fenêtre ; au-delà, un
    /// écran qui s'ouvre relit, car une baisse reste silencieuse.
    static let linksFreshness: TimeInterval = 10

    /// La table des cercles ne change qu'avec un réglage de la passerelle : une minute la partage entre le relevé du
    /// Sang, « Mes cercles » et les fiches (#26653).
    static let configFreshness: TimeInterval = 60

    private let api: APIClientProviding
    private let linksRead: SharedRead<[RelationLink]>
    private let identitiesRead: SharedRead<[RelationIdentity]>
    private let configRead = SharedRead<RelationsConfig>(freshness: RelationsService.configFreshness)

    init(api: APIClientProviding = APIClient.shared, linksFreshness: TimeInterval = RelationsService.linksFreshness) {
        self.api = api
        self.linksRead = SharedRead(freshness: linksFreshness)
        self.identitiesRead = SharedRead(freshness: linksFreshness)
    }

    /// `GET /relations` — chaque lien d'au moins Connaissance. Des appels simultanés ou rapprochés partagent UNE requête
    /// (#26653).
    public func links() async throws -> [RelationLink] {
        let api = self.api
        return try await linksRead.current(scope: api.authToken ?? "") {
            let response: APIResponse<[RelationLink]> = try await api.request(
                RelationsEndpoint.root, method: "GET", body: nil, queryItems: nil
            )
            return response.data
        }
    }

    /// Je viens d'apprendre que mes liens ont pu changer : la prochaine lecture part au réseau, et celle qui court
    /// repart.
    public func forgetLinks() {
        linksRead.forget()
        identitiesRead.forget()
    }

    public func link(userId: String) async throws -> RelationLink {
        let response: APIResponse<RelationLink> = try await api.request(
            RelationsEndpoint.byUserId(userId: userId), method: "GET", body: nil, queryItems: nil
        )
        return response.data
    }

    public func lower(userId: String, to level: RelationLevel) async throws -> RelationLink {
        let response: APIResponse<RelationLink> = try await api.post(
            RelationsEndpoint.byUserIdLevel(userId: userId), body: LevelBody(level: level.rawValue)
        )
        forgetLinks()
        return response.data
    }

    /// `GET /relations/config` — niveaux, libellés des sept langues, seuils servis.
    /// Des lectures simultanées ou rapprochées partagent UNE requête ; un autre compte relit.
    public func config() async throws -> RelationsConfig {
        let api = self.api
        return try await configRead.value(scope: api.authToken ?? "") {
            let response: APIResponse<RelationsConfig> = try await api.request(
                RelationsEndpoint.config, method: "GET", body: nil, queryItems: nil
            )
            return response.data
        }
    }

    public func nowPlaying() async throws -> [NowPlayingChanged] {
        let response: APIResponse<NowPlayingSnapshot> = try await api.request(
            RelationsEndpoint.nowPlaying, method: "GET", body: nil, queryItems: nil
        )
        return response.data.items
    }

    public func sharedLocations(within bounds: SharedLocationBounds?) async throws -> [SharedLocationChanged] {
        try await sharedLocationsSnapshot(within: bounds).items
    }

    /// Le même rattrapage, avec ceux dont la position est en pause par fantôme (#19562) : vide tant que la passerelle
    /// ne les sert pas.
    public func sharedLocationsSnapshot(within bounds: SharedLocationBounds?) async throws -> SharedLocationSnapshot {
        let query = Self.sharedLocationsQuery(within: bounds)
        let response: APIResponse<SharedLocationSnapshot> = try await api.request(
            RelationsEndpoint.locations, method: "GET", body: nil, queryItems: query
        )
        return response.data
    }

    /// L'emprise quand la carte en montre une, et toujours `include=known,forgotten` : la dernière position connue
    /// (#23175) et ce qui est à oublier (#24979). Un serveur antérieur ignore les mots (`parseSharedLocationIncludes`),
    /// et la réponse reste celle d'avant.
    static func sharedLocationsQuery(within bounds: SharedLocationBounds?) -> [URLQueryItem] {
        let bbox = bounds.map { [URLQueryItem(name: "bbox", value: $0.queryValue)] } ?? []
        return bbox + [URLQueryItem(name: "include", value: "known,forgotten")]
    }

    public func ownSharedLocation() async throws -> SharedLocationOwnSnapshot {
        let response: APIResponse<SharedLocationOwnSnapshot> = try await api.request(
            RelationsEndpoint.locationsMine, method: "GET", body: nil, queryItems: nil
        )
        return response.data
    }

    /// `POST /relations/:userId/ritual` — `start` ouvre ou rejoint, `hold` se rejoue tant
    /// qu'on tient l'écran, `confirm` exige les quatre consentements explicites.
    public func ritual(
        userId: String,
        phase: RelationRitualPhase,
        token: String?,
        consents: RelationRitualConsents?
    ) async throws -> RelationRitualStep {
        let body = RitualBody(phase: phase.rawValue, token: token, consents: consents)
        let response: APIResponse<RelationRitualStep> = try await api.post(
            RelationsEndpoint.byUserIdRitual(userId: userId), body: body
        )
        if phase == .confirm { forgetLinks() }
        return response.data
    }

    private struct LocationRequestBody: Encodable {
        let kind: String
    }

    private struct LocationRequested: Decodable {
        let requestedAt: String?
    }

    private struct LevelBody: Encodable {
        let level: String
    }

    private struct RitualBody: Encodable {
        let phase: String
        let token: String?
        let consents: RelationRitualConsents?
    }
}

extension RelationsService: RelationIdentitiesProviding {
    public func identities() async throws -> [RelationIdentity] {
        let api = self.api
        return try await identitiesRead.current(scope: api.authToken ?? "") {
            let response: APIResponse<[RelationIdentityLine]> = try await api.request(
                RelationsEndpoint.root, method: "GET", body: nil,
                queryItems: [URLQueryItem(name: "expand", value: "identity")]
            )
            return response.data.compactMap(\.identity)
        }
    }
}

extension RelationsService: RelationStatesProviding {
    public func states(_ kinds: [RelationStateKind]) async throws -> RelationStatesSnapshot {
        let response: APIResponse<RelationStatesSnapshot> = try await api.request(
            RelationsEndpoint.states, method: "GET", body: nil,
            queryItems: [URLQueryItem(name: "kinds", value: kinds.map(\.rawValue).joined(separator: ","))]
        )
        return response.data
    }
}

extension RelationsService: SharedLocationRequesting {
    /// `POST /relations/:userId/location/request` — `{ kind }` seul : ni position, ni message.
    public func requestSharedLocation(from userId: String, kind: SharedLocationRequestKind) async -> SharedLocationRequestOutcome {
        do {
            let _: APIResponse<LocationRequested> = try await api.post(
                RelationsEndpoint.byUserIdLocationRequest(userId: userId), body: LocationRequestBody(kind: kind.rawValue)
            )
            return .sent
        } catch {
            return SharedLocationRequestOutcome.from(error)
        }
    }
}
