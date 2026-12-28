import Foundation

/// UNE ROUTE QUI EN REMPLACE PLUSIEURS, DEVANT UNE PASSERELLE QUI NE LA SERT PEUT-ÊTRE PAS (#26646) — ce qu'une réponse, ou
/// son absence, dit des routes unitaires.
///
/// - Une passerelle plus ancienne se retient (`GatewayCapabilityMemory`) : ses routes unitaires servent, sans redemander à
///   chaque ouverture. Elle se reconnaît au 404 de la route, ou à une réponse que `isGrouped` ne reconnaît pas.
/// - Une panne ou une réponse illisible en entier laisse les routes unitaires répondre, cette fois-là seulement.
/// - Hors ligne, limité ou indisponible, l'erreur remonte telle quelle : les routes unitaires n'y changeraient rien.
struct GroupedRoute: Sendable {
    let capability: GatewayCapability
    let capabilities: GatewayCapabilityMemory
    let origin: @Sendable () -> String

    var isOffered: Bool { capabilities.isOffered(capability, origin: origin()) }

    /// `nil` : pas de réponse commune, chacun lit sa route.
    func answer<Answer: Sendable>(
        isGrouped: @Sendable (Answer) -> Bool = { _ in true }, _ fetch: @Sendable () async throws -> Answer
    ) async throws -> Answer? {
        let server = origin()
        do {
            let answer = try await fetch()
            if !isGrouped(answer) { capabilities.learnAbsence(of: capability, origin: server) }
            return answer
        } catch {
            if GatewayRouteAbsence.isRouteAbsent(error) { capabilities.learnAbsence(of: capability, origin: server) }
            guard Self.unitRoutesMayAnswer(after: error) else { throw error }
            return nil
        }
    }

    /// `0` : le statut qu'`APIClient` donne à un 200 qu'il n'a pas su lire ; une coupure du réseau est un `.network`.
    private static func unitRoutesMayAnswer(after error: any Error) -> Bool {
        if case MeeshyError.server(let status, _) = error, status == 500 || status == 0 { return true }
        return OlderGatewayRefusal.matches(error)
    }
}

extension KeyedDecodingContainer {
    /// Un bloc d'une réponse groupée. `nil` — absent, nul ou illisible — veut dire « pas de réponse », jamais « éteint » :
    /// son lecteur relit la route unitaire, et les autres blocs restent lus.
    func groupedBlock<Block: Decodable>(_ key: Key) -> Block? {
        try? decodeIfPresent(Block.self, forKey: key)
    }
}
