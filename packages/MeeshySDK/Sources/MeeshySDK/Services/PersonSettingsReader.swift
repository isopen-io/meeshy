import Foundation

/// MES RÉGLAGES POUR UNE PERSONNE, LUS UNE FOIS POUR LES RANGÉES DE SA FICHE (#26646) — batterie, sommeil, chute, appels,
/// nouveautés… partaient chacun de leur côté : douze requêtes à l'ouverture de la fiche d'un Sang.
///
/// - **Demandés ensemble, une réponse** (`GatheredRead`) : les réglages demandés dans la même image pour la même personne
///   partent en un `GET /relations/:userId/settings?include=…`. Un domaine demandé seul lit sa route ; les réglages de base
///   demandés seuls, même par plusieurs lecteurs, partent une fois et sans `include`.
/// - **Un bloc absent n'est pas « éteint »** : son lecteur relit la route unitaire, et elle seule. Si elle échoue aussi,
///   l'erreur remonte : le réglage ne s'affiche pas, il ne se dit jamais coupé.
/// - **Une passerelle plus ancienne** ignore `include` et rend un 200 sans `domains` : elle se retient (`GroupedRoute`), les
///   réglages de base qu'elle vient de servir se montrent, et chaque domaine lit sa route.
/// - **Rien n'est gardé entre deux ouvertures** : ces réglages se changent depuis un autre appareil sans qu'aucun événement
///   ne l'annonce.
final class PersonSettingsReader: Sendable {

    static let shared = PersonSettingsReader()

    /// Ce qu'une rangée demande : les réglages de base, ou un domaine d'`include`.
    enum Part: Hashable, Sendable {
        case settings
        case domain(PersonSettingsDomain)
    }

    private enum Served: Sendable {
        case settings(RelationPersonSettings)
        case together(PersonSettingsSnapshot)
        /// Pas de réponse commune, chacun lit sa route.
        case apart
    }

    private let api: any APIClientProviding
    private let route: GroupedRoute
    private let gathering: GatheredRead<String, Part, Served>

    init(
        api: any APIClientProviding = APIClient.shared,
        capabilities: GatewayCapabilityMemory = .shared,
        origin: @escaping @Sendable () -> String = { GatewayCapabilityMemory.currentOrigin },
        pause: @escaping @Sendable @concurrent () async -> Void = GatherWindow.pause
    ) {
        let route = GroupedRoute(capability: .personSettings, capabilities: capabilities, origin: origin)
        self.api = api
        self.route = route
        self.gathering = GatheredRead(pause: pause) { userId, parts in
            guard parts != [.settings] else { return .settings(try await Self.fetchSettings(of: userId, with: api)) }
            guard parts.count > 1 else { return .apart }
            let together = try await route.answer(isGrouped: \.isGrouped) { try await Self.fetch(parts, of: userId, with: api) }
            return together.map(Served.together) ?? .apart
        }
    }

    /// Ce qui est inscrit à la lecture qui se prépare pour cette personne.
    func asked(of userId: String) async -> [Part] {
        await gathering.parts(askedOf: userId)
    }

    func read<Settings: Decodable & Sendable>(
        _ domain: PersonSettingsDomain, of userId: String, from block: @Sendable (PersonSettingsBlocks) -> Settings?
    ) async throws -> Settings {
        if let served = try await servedTogether(with: domain, of: userId), let settings = block(served) { return settings }
        let response: APIResponse<Settings> = try await api.request(
            domain.unitRoute(userId: userId), method: "GET", body: nil, queryItems: nil
        )
        return response.data
    }

    /// Les réglages de réception et de partage, ceux que sert la route sans `include`.
    func settings(of userId: String) async throws -> RelationPersonSettings {
        switch try await gathering.answer(with: .settings, of: userId) {
        case .settings(let settings): return settings
        case .together(let snapshot):
            if let settings = snapshot.settings { return settings }
        case .apart: break
        }
        return try await Self.fetchSettings(of: userId, with: api)
    }

    /// `nil` : pas de réponse commune, chacun lit sa route — tout de suite quand la passerelle est connue pour ne pas grouper.
    private func servedTogether(with domain: PersonSettingsDomain, of userId: String) async throws -> PersonSettingsBlocks? {
        guard route.isOffered,
              case .together(let snapshot) = try await gathering.answer(with: .domain(domain), of: userId) else { return nil }
        return snapshot.blocks
    }

    private static func fetch(
        _ parts: Set<Part>, of userId: String, with api: any APIClientProviding
    ) async throws -> PersonSettingsSnapshot {
        let names = PersonSettingsDomain.allCases.filter { parts.contains(.domain($0)) }.map(\.rawValue)
        let response: APIResponse<PersonSettingsSnapshot> = try await api.request(
            RelationsEndpoint.byUserIdSettings(userId: userId), method: "GET", body: nil,
            queryItems: [URLQueryItem(name: "include", value: names.joined(separator: ","))]
        )
        return response.data
    }

    private static func fetchSettings(of userId: String, with api: any APIClientProviding) async throws -> RelationPersonSettings {
        let response: APIResponse<RelationPersonSettings> = try await api.request(
            RelationsEndpoint.byUserIdSettings(userId: userId), method: "GET", body: nil, queryItems: nil
        )
        return response.data
    }
}
