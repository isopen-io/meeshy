import Foundation

/// CE QUE MES APPAREILS PARTAGENT, LU UNE FOIS POUR LES SECTIONS D'UN MÊME ÉCRAN (#26646) — batterie, sommeil, pas, fuseau…
/// partaient chacun de leur côté à chaque ouverture de « Ce que je partage avec mes proches ».
///
/// - **Demandés ensemble, une réponse** (`GatheredRead`) : les réglages demandés dans la même image partent en un
///   `GET /me/device/settings`. Un réglage demandé seul lit sa route.
/// - **Un bloc absent n'est pas « éteint »** : son lecteur relit la route unitaire, et elle seule. Si elle échoue aussi,
///   l'erreur remonte : le réglage ne s'affiche pas, il ne se dit jamais coupé. Une réponse illisible en entier vaut
///   tous ses blocs absents.
/// - **Une passerelle plus ancienne** (404) se retient (`GroupedRoute`) : les routes unitaires servent.
/// - **Rien n'est gardé entre deux ouvertures** : plusieurs de ces réglages sont des accords qu'un autre appareil retire
///   sans qu'aucun événement ne l'annonce.
final class DeviceSettingsReader: Sendable {

    static let shared = DeviceSettingsReader()

    /// Un seul sujet : moi.
    private enum Owner: Hashable { case me }

    private let api: any APIClientProviding
    private let route: GroupedRoute
    private let gathering: GatheredRead<Owner, DeviceSettingsDomain, DeviceSettingsSnapshot?>

    init(
        api: any APIClientProviding = APIClient.shared,
        capabilities: GatewayCapabilityMemory = .shared,
        origin: @escaping @Sendable () -> String = { GatewayCapabilityMemory.currentOrigin },
        pause: @escaping @Sendable @concurrent () async -> Void = GatherWindow.pause
    ) {
        let route = GroupedRoute(capability: .deviceSettings, capabilities: capabilities, origin: origin)
        self.api = api
        self.route = route
        self.gathering = GatheredRead(pause: pause) { _, domains in
            guard domains.count > 1 else { return nil }
            return try await route.answer { try await Self.fetch(domains, with: api) }
        }
    }

    /// Les réglages inscrits à la lecture qui se prépare.
    var asked: [DeviceSettingsDomain] {
        get async { await gathering.parts(askedOf: .me) }
    }

    func read<Settings: Decodable & Sendable>(
        _ domain: DeviceSettingsDomain, from block: @Sendable (DeviceSettingsSnapshot) -> Settings?
    ) async throws -> Settings {
        if let served = try await servedTogether(with: domain), let settings = block(served) { return settings }
        let response: APIResponse<Settings> = try await api.request(
            domain.unitRoute, method: "GET", body: nil, queryItems: nil
        )
        return response.data
    }

    /// `nil` : pas de réponse commune, chacun lit sa route — tout de suite quand la passerelle est connue pour ne pas grouper.
    private func servedTogether(with domain: DeviceSettingsDomain) async throws -> DeviceSettingsSnapshot? {
        guard route.isOffered else { return nil }
        return try await gathering.answer(with: domain, of: .me)
    }

    private static func fetch(
        _ domains: Set<DeviceSettingsDomain>, with api: any APIClientProviding
    ) async throws -> DeviceSettingsSnapshot {
        let names = DeviceSettingsDomain.allCases.filter(domains.contains).map(\.rawValue)
        let response: APIResponse<DeviceSettingsSnapshot> = try await api.request(
            MeEndpoint.deviceSettings, method: "GET", body: nil,
            queryItems: [URLQueryItem(name: "domains", value: names.joined(separator: ","))]
        )
        return response.data
    }
}
