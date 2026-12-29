import Foundation
import MeeshySDK
import XCTest

/// Une adresse FICTIVE, pour les témoins qui doivent en désigner une que le
/// serveur ne sert pas — « aucun stub », « échec », « /a puis /b ».
///
/// Le protocole ne prend plus que des adresses typées (#4282), et c'est
/// voulu : un site de PRODUCTION ne doit pas pouvoir écrire un chemin. Un
/// témoin, lui, a besoin d'exprimer l'inexistant — c'est la moitié de son
/// travail. Ce type le lui permet sans rouvrir la porte au code de production,
/// puisqu'il vit dans la cible de test.
/// (Nommée `FictionalEndpoint` et non `TestEndpoint` : le serveur sert bien une
/// route `/api/v1/test`, gardée pour ce nom au moment de l'écriture. Depuis
/// #5424, cette route est une route d'EXPLOITATION filtrée du catalogue
/// généré — `TestEndpoint` n'existe donc plus — mais le nom `FictionalEndpoint`
/// reste le bon : il dit ce que ce type EST, pas ce qu'il évite.)
struct FictionalEndpoint: MeeshyEndpoint {
    let path: String
    init(_ path: String) { self.path = path }
}

final class MockAPIClientForApp: APIClientProviding, @unchecked Sendable {

    // MARK: - State

    var baseURL: String = "https://mock.api"
    var authToken: String?
    var anonymousSessionToken: String?

    // MARK: - Stubbing

    private var stubs: [String: Any] = [:]
    /// Réponses rendues UNE par appel, dans l'ordre, avant la table `stubs` :
    /// une route à curseur rend une page différente à chaque aller. Un
    /// `Error` posé dans la file est levé à son tour.
    private var stubQueues: [String: [Any]] = [:]
    var errorToThrow: Error?
    /// Suspend un `paginatedRequest` APRÈS qu'il a lu son stub : le témoin
    /// change le stub, laisse passer un autre appel, puis libère le premier —
    /// une réponse lente qui revient après une plus récente.
    var paginatedGate: (@Sendable (_ cursor: String?) async -> Void)?
    /// Les curseurs demandés, dans l'ordre.
    var paginatedCursors: [String?] = []
    /// Suspend un `request` APRÈS qu'il a choisi sa réponse, par rang d'appel (à partir de 1) : la réponse d'un aller
    /// lent revient après celle d'un aller plus récent (#19309).
    var requestGate: (@Sendable (_ call: Int) async -> Void)?

    // MARK: - Call Tracking

    var requestCount = 0
    var requestEndpoints: [String] = []
    var requestMethods: [String] = []
    /// Les paramètres d'URL de chaque `request`, dans l'ordre d'appel.
    var requestQueryItems: [[URLQueryItem]] = []
    /// Les en-têtes de la dernière `requestWithHeaders`.
    var lastRequestHeaders: [String: String]?
    var postCount = 0
    var putCount = 0
    var patchCount = 0
    var deleteCount = 0
    /// Corps POST encodés (JSONEncoder), dans l'ordre d'appel — pour asserter
    /// le payload réellement mis sur le fil (clés présentes ET absentes).
    var lastPostBodies: [Data] = []

    // MARK: - Stub Registration

    func stub<T>(_ endpoint: String, result: T) {
        stubs[endpoint] = result
    }

    func stubSequence(_ endpoint: String, results: [Any]) {
        stubQueues[endpoint] = results
    }

    // MARK: - Protocol Methods

    func request<T: Decodable>(
        _ typedEndpoint: any MeeshyEndpoint,
        method: String,
        body: Data?,
        queryItems: [URLQueryItem]?
    ) async throws -> T {
        // La table de stubs reste indexée par CHEMIN : un double n'a pas de
        // réseau, il a une table, et le chemin est la clé que les témoins
        // écrivent déjà. `legacyPath(for:)` la donne (#4282).
        let endpoint = legacyPath(for: typedEndpoint)
        requestCount += 1
        requestEndpoints.append(endpoint)
        requestMethods.append(method)
        requestQueryItems.append(queryItems ?? [])
        // Un fil de `GET /social/posts` est une page à curseur, lue par `request` : elle compte parmi les pages.
        let isFeedPage = typedEndpoint.path == SocialEndpoint.posts.path
        let cursor = queryItems?.first { $0.name == "cursor" }?.value
        if isFeedPage { paginatedCursors.append(cursor) }
        // Corps déjà encodé par l'appelant (`FeedViewModel.createBorrowedSoundPost`
        // passe par ce chemin brut plutôt que par `post<T,U>`) — même point de
        // capture, même ordre : AVANT le throw, pour que le corps reste
        // observable même quand le test court-circuite la réponse.
        if let body { lastPostBodies.append(body) }
        if let error = errorToThrow { throw error }
        let call = requestCount
        if let next = stubQueues[endpoint]?.first {
            stubQueues[endpoint]?.removeFirst()
            if let error = next as? Error { throw error }
            if let queued = next as? T {
                await requestGate?(call)
                return queued
            }
        }
        guard let result = stubs[endpoint] as? T else {
            throw NSError(domain: "MockAPIClientForApp", code: -1, userInfo: [NSLocalizedDescriptionKey: "No stub for endpoint '\(endpoint)' returning \(T.self)"])
        }
        await requestGate?(call)
        if isFeedPage { await paginatedGate?(cursor) }
        return result
    }

    /// Le repli par défaut du protocole a été retiré (#4282) : un double doit
    /// désormais implémenter aussi la variante à en-têtes. Elle délègue à
    /// `request` après avoir noté les en-têtes posés.
    func requestWithHeaders<T: Decodable>(
        _ typedEndpoint: any MeeshyEndpoint,
        method: String,
        body: Data?,
        queryItems: [URLQueryItem]?,
        headers: [String: String]?
    ) async throws -> T {
        lastRequestHeaders = headers
        return try await request(typedEndpoint, method: method, body: body, queryItems: queryItems)
    }

    func paginatedRequest<T: Decodable>(
        _ typedEndpoint: any MeeshyEndpoint,
        cursor: String?,
        limit: Int
    ) async throws -> PaginatedAPIResponse<[T]> {
        // La table de stubs reste indexée par CHEMIN : un double n'a pas de
        // réseau, il a une table, et le chemin est la clé que les témoins
        // écrivent déjà. `legacyPath(for:)` la donne (#4282).
        let endpoint = legacyPath(for: typedEndpoint)
        requestCount += 1
        requestEndpoints.append(endpoint)
        requestMethods.append("GET")
        paginatedCursors.append(cursor)
        if let error = errorToThrow { throw error }
        guard let result = stubs[endpoint] as? PaginatedAPIResponse<[T]> else {
            throw NSError(domain: "MockAPIClientForApp", code: -1, userInfo: [NSLocalizedDescriptionKey: "No stub for paginated endpoint '\(endpoint)'"])
        }
        if let paginatedGate { await paginatedGate(cursor) }
        return result
    }

    func offsetPaginatedRequest<T: Decodable>(
        _ typedEndpoint: any MeeshyEndpoint,
        offset: Int,
        limit: Int
    ) async throws -> OffsetPaginatedAPIResponse<[T]> {
        // La table de stubs reste indexée par CHEMIN : un double n'a pas de
        // réseau, il a une table, et le chemin est la clé que les témoins
        // écrivent déjà. `legacyPath(for:)` la donne (#4282).
        let endpoint = legacyPath(for: typedEndpoint)
        requestCount += 1
        requestEndpoints.append(endpoint)
        requestMethods.append("GET")
        if let error = errorToThrow { throw error }
        guard let result = stubs[endpoint] as? OffsetPaginatedAPIResponse<[T]> else {
            throw NSError(domain: "MockAPIClientForApp", code: -1, userInfo: [NSLocalizedDescriptionKey: "No stub for offset paginated endpoint '\(endpoint)'"])
        }
        return result
    }

    func post<T: Decodable, U: Encodable>(
        _ typedEndpoint: any MeeshyEndpoint,
        body: U
    ) async throws -> APIResponse<T> {
        // La table de stubs reste indexée par CHEMIN : un double n'a pas de
        // réseau, il a une table, et le chemin est la clé que les témoins
        // écrivent déjà. `legacyPath(for:)` la donne (#4282).
        let endpoint = legacyPath(for: typedEndpoint)
        postCount += 1
        requestCount += 1
        requestEndpoints.append(endpoint)
        requestMethods.append("POST")
        if let data = try? JSONEncoder().encode(body) { lastPostBodies.append(data) }
        if let error = errorToThrow { throw error }
        guard let result = stubs[endpoint] as? APIResponse<T> else {
            throw NSError(domain: "MockAPIClientForApp", code: -1, userInfo: [NSLocalizedDescriptionKey: "No stub for POST endpoint '\(endpoint)'"])
        }
        return result
    }

    func put<T: Decodable, U: Encodable>(
        _ typedEndpoint: any MeeshyEndpoint,
        body: U
    ) async throws -> APIResponse<T> {
        // La table de stubs reste indexée par CHEMIN : un double n'a pas de
        // réseau, il a une table, et le chemin est la clé que les témoins
        // écrivent déjà. `legacyPath(for:)` la donne (#4282).
        let endpoint = legacyPath(for: typedEndpoint)
        putCount += 1
        requestCount += 1
        requestEndpoints.append(endpoint)
        requestMethods.append("PUT")
        if let error = errorToThrow { throw error }
        guard let result = stubs[endpoint] as? APIResponse<T> else {
            throw NSError(domain: "MockAPIClientForApp", code: -1, userInfo: [NSLocalizedDescriptionKey: "No stub for PUT endpoint '\(endpoint)'"])
        }
        return result
    }

    func patch<T: Decodable, U: Encodable>(
        _ typedEndpoint: any MeeshyEndpoint,
        body: U
    ) async throws -> APIResponse<T> {
        // La table de stubs reste indexée par CHEMIN : un double n'a pas de
        // réseau, il a une table, et le chemin est la clé que les témoins
        // écrivent déjà. `legacyPath(for:)` la donne (#4282).
        let endpoint = legacyPath(for: typedEndpoint)
        patchCount += 1
        requestCount += 1
        requestEndpoints.append(endpoint)
        requestMethods.append("PATCH")
        if let error = errorToThrow { throw error }
        guard let result = stubs[endpoint] as? APIResponse<T> else {
            throw NSError(domain: "MockAPIClientForApp", code: -1, userInfo: [NSLocalizedDescriptionKey: "No stub for PATCH endpoint '\(endpoint)'"])
        }
        return result
    }

    func delete(_ typedEndpoint: any MeeshyEndpoint) async throws -> APIResponse<[String: Bool]> {
        // La table de stubs reste indexée par CHEMIN : un double n'a pas de
        // réseau, il a une table, et le chemin est la clé que les témoins
        // écrivent déjà. `legacyPath(for:)` la donne (#4282).
        let endpoint = legacyPath(for: typedEndpoint)
        deleteCount += 1
        requestCount += 1
        requestEndpoints.append(endpoint)
        requestMethods.append("DELETE")
        if let error = errorToThrow { throw error }
        guard let result = stubs[endpoint] as? APIResponse<[String: Bool]> else {
            throw NSError(domain: "MockAPIClientForApp", code: -1, userInfo: [NSLocalizedDescriptionKey: "No stub for DELETE endpoint '\(endpoint)'"])
        }
        return result
    }

    func delete<T: Decodable, U: Encodable>(
        _ typedEndpoint: any MeeshyEndpoint,
        body: U
    ) async throws -> APIResponse<T> {
        // La table de stubs reste indexée par CHEMIN : un double n'a pas de
        // réseau, il a une table, et le chemin est la clé que les témoins
        // écrivent déjà. `legacyPath(for:)` la donne (#4282).
        let endpoint = legacyPath(for: typedEndpoint)
        deleteCount += 1
        requestCount += 1
        requestEndpoints.append(endpoint)
        requestMethods.append("DELETE")
        if let error = errorToThrow { throw error }
        guard let result = stubs[endpoint] as? APIResponse<T> else {
            throw NSError(domain: "MockAPIClientForApp", code: -1, userInfo: [NSLocalizedDescriptionKey: "No stub for DELETE endpoint '\(endpoint)'"])
        }
        return result
    }

    // MARK: - Reset

    func reset() {
        baseURL = "https://mock.api"
        authToken = nil
        anonymousSessionToken = nil
        stubs.removeAll()
        errorToThrow = nil
        requestCount = 0
        requestEndpoints.removeAll()
        requestMethods.removeAll()
        lastRequestHeaders = nil
        postCount = 0
        putCount = 0
        patchCount = 0
        deleteCount = 0
        lastPostBodies.removeAll()
    }
}
