import Foundation

/// CE QUE MES APPAREILS PARTAGENT, LU UNE FOIS POUR LES SECTIONS D'UN MÊME ÉCRAN (#26646) — batterie, sommeil, pas, fuseau…
/// partaient chacun de leur côté à chaque ouverture de « Ce que je partage avec mes proches ».
///
/// - **Demandés ensemble, une réponse** : les réglages demandés dans la même image partent en un `GET /me/device/settings`.
///   Un réglage demandé seul lit sa route.
/// - **Un bloc absent n'est pas « éteint »** : son lecteur relit la route unitaire, et elle seule. Si elle échoue aussi,
///   l'erreur remonte : le réglage ne s'affiche pas, il ne se dit jamais coupé. Une réponse illisible en entier vaut
///   tous ses blocs absents.
/// - **Une passerelle plus ancienne** (404) se retient (`GatewayCapabilityMemory`) : les routes unitaires servent, sans
///   redemander à chaque ouverture. Hors ligne, limité ou indisponible, l'erreur remonte telle quelle : les routes
///   unitaires n'y changeraient rien.
/// - **Rien n'est gardé entre deux ouvertures** : plusieurs de ces réglages sont des accords qu'un autre appareil retire
///   sans qu'aucun événement ne l'annonce. Une demande arrivée après le départ ne reçoit pas une réponse partie avant elle.
actor DeviceSettingsReader {

    static let shared = DeviceSettingsReader()

    /// Le temps que les sections apparues ensemble se joignent à la lecture. Il ne retient aucun affichage : ce que l'app
    /// sait déjà se montre sans attendre.
    static let gatherDelay: Duration = .milliseconds(50)

    private let api: any APIClientProviding
    private let capabilities: GatewayCapabilityMemory
    private let origin: @Sendable () -> String
    private let pause: @Sendable () async -> Void

    private(set) var asked = Set<DeviceSettingsDomain>()
    private var gathering: Task<DeviceSettingsSnapshot?, any Error>?

    init(
        api: any APIClientProviding = APIClient.shared,
        capabilities: GatewayCapabilityMemory = .shared,
        origin: @escaping @Sendable () -> String = { GatewayCapabilityMemory.currentOrigin },
        pause: @escaping @Sendable () async -> Void = {
            do { try await Task.sleep(for: DeviceSettingsReader.gatherDelay) } catch { return }
        }
    ) {
        self.api = api
        self.capabilities = capabilities
        self.origin = origin
        self.pause = pause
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

    // MARK: - La lecture commune

    /// `nil` : pas de réponse commune, chacun lit sa route — tout de suite quand la passerelle est connue pour ne pas grouper.
    private func servedTogether(with domain: DeviceSettingsDomain) async throws -> DeviceSettingsSnapshot? {
        guard capabilities.isOffered(.deviceSettings, origin: origin()) else { return nil }
        return try await join(domain).value
    }

    private func join(_ domain: DeviceSettingsDomain) -> Task<DeviceSettingsSnapshot?, any Error> {
        asked.insert(domain)
        if let gathering { return gathering }
        let reading = Task { try await self.readTogether() }
        gathering = reading
        return reading
    }

    private func readTogether() async throws -> DeviceSettingsSnapshot? {
        await pause()
        let domains = DeviceSettingsDomain.allCases.filter { asked.contains($0) }
        asked.removeAll()
        gathering = nil
        guard domains.count > 1 else { return nil }
        let server = origin()
        do {
            return try await fetch(domains)
        } catch {
            if GatewayRouteAbsence.isRouteAbsent(error) { capabilities.learnAbsence(of: .deviceSettings, origin: server) }
            guard Self.unitRoutesMayAnswer(after: error) else { throw error }
            return nil
        }
    }

    private func fetch(_ domains: [DeviceSettingsDomain]) async throws -> DeviceSettingsSnapshot {
        let response: APIResponse<DeviceSettingsSnapshot> = try await api.request(
            MeEndpoint.deviceSettings, method: "GET", body: nil,
            queryItems: [URLQueryItem(name: "domains", value: domains.map(\.rawValue).joined(separator: ","))]
        )
        return response.data
    }

    /// `0` : le statut qu'`APIClient` donne à un 200 qu'il n'a pas su lire ; une coupure du réseau est un `.network`.
    private static func unitRoutesMayAnswer(after error: any Error) -> Bool {
        if case MeeshyError.server(let status, _) = error, status == 500 || status == 0 { return true }
        return OlderGatewayRefusal.matches(error)
    }
}
