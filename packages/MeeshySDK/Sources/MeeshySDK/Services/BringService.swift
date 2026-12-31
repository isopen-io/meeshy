import Foundation

// MARK: - Protocol

/// Le Bring (#13936) sur les routes générées `BringEndpoint` et `RelationsEndpoint.byUserIdSettings`.
///
/// Le service ne décide d'aucune règle : la passerelle juge le niveau, le quota du jour, le blocage et le service
/// coupé ; l'envoi rend un `BringSendOutcome` que l'écran DIT, jamais une erreur à interpréter.
public protocol BringProviding: Sendable {
    /// `GET /bring/:userId` — lecture sans consommation.
    func availability(userId: String) async throws -> BringAvailability
    /// `POST /bring/:userId` — fait sonner l'autre. `message` (#26042) part dans le corps, `{ "message": "call_me" }` ;
    /// `nil` envoie le corps vide.
    func send(userId: String, message: BringMessage?) async -> BringSendOutcome
    /// `DELETE /bring/:bringId` — arrêt, par le destinataire (un geste) ou l'expéditeur (annulation).
    /// `reply` (#26023) part dans le corps, `{ "reply": "ok" }` ; `nil` n'envoie aucun corps.
    func stop(bringId: String, reply: BringStopReply?) async throws
    /// `GET /relations/:userId/settings`.
    func personSettings(userId: String) async throws -> RelationPersonSettings
    /// `PUT /relations/:userId/settings { bringBlocked | talkieBlocked }` — corps strict, un seul réglage.
    func setReceptionBlocked(_ setting: RelationReceptionSetting, userId: String, blocked: Bool) async throws -> RelationPersonSettings
    /// `PUT /relations/:userId/settings { listeningCategoryShared }` — accorder ou retirer un partage (#16803).
    func setShareGranted(_ grant: RelationShareGrant, userId: String, granted: Bool) async throws -> RelationPersonSettings
    /// `PUT /relations/:userId/settings { newsNotify }` — s'abonner ou non à une personne (#19433, serveur #19434).
    func setSubscribed(_ subscription: RelationSubscription, userId: String, subscribed: Bool) async throws -> RelationPersonSettings
}

public extension BringProviding {
    /// Bring sans message.
    func send(userId: String) async -> BringSendOutcome {
        await send(userId: userId, message: nil)
    }

    /// Arrêt sans réponse.
    func stop(bringId: String) async throws {
        try await stop(bringId: bringId, reply: nil)
    }

    /// `PUT /relations/:userId/settings { bringBlocked }`.
    func setBringBlocked(userId: String, blocked: Bool) async throws -> RelationPersonSettings {
        try await setReceptionBlocked(.bring, userId: userId, blocked: blocked)
    }
}

public final class BringService: BringProviding, Sendable {
    public static let shared = BringService(personReader: PersonSettingsReader.shared)
    private let api: APIClientProviding
    let personReader: PersonSettingsReader

    init(api: APIClientProviding = APIClient.shared, personReader: PersonSettingsReader? = nil) {
        self.api = api
        self.personReader = personReader ?? PersonSettingsReader(api: api)
    }

    public func availability(userId: String) async throws -> BringAvailability {
        let response: APIResponse<BringAvailability> = try await api.request(
            BringEndpoint.byUserId(userId: userId), method: "GET", body: nil, queryItems: nil
        )
        return response.data
    }

    public func send(userId: String, message: BringMessage?) async -> BringSendOutcome {
        do {
            let response: APIResponse<BringSent> = try await api.post(
                TypedRefusals(BringEndpoint.byUserId(userId: userId)), body: SendBody(message: message?.rawValue)
            )
            return .sent(response.data)
        } catch {
            return BringSendOutcome.from(error)
        }
    }

    public func stop(bringId: String, reply: BringStopReply?) async throws {
        let endpoint = BringEndpoint.byBringId(bringId: bringId)
        guard let reply else {
            let _: APIResponse<StopAck> = try await api.request(endpoint, method: "DELETE", body: nil, queryItems: nil)
            return
        }
        let _: APIResponse<StopAck> = try await api.delete(endpoint, body: ["reply": reply.rawValue])
    }

    public func personSettings(userId: String) async throws -> RelationPersonSettings {
        try await personReader.settings(of: userId)
    }

    public func setReceptionBlocked(_ setting: RelationReceptionSetting, userId: String, blocked: Bool) async throws -> RelationPersonSettings {
        let response: APIResponse<RelationPersonSettings> = try await api.put(
            RelationsEndpoint.byUserIdSettings(userId: userId), body: [setting.rawValue: blocked]
        )
        return response.data
    }

    public func setShareGranted(_ grant: RelationShareGrant, userId: String, granted: Bool) async throws -> RelationPersonSettings {
        let response: APIResponse<RelationPersonSettings> = try await api.put(
            RelationsEndpoint.byUserIdSettings(userId: userId), body: [grant.rawValue: granted]
        )
        return response.data
    }

    public func setSubscribed(_ subscription: RelationSubscription, userId: String, subscribed: Bool) async throws -> RelationPersonSettings {
        let response: APIResponse<RelationPersonSettings> = try await api.put(
            RelationsEndpoint.byUserIdSettings(userId: userId), body: [subscription.rawValue: subscribed]
        )
        return response.data
    }

    /// `message` absent ⇒ la clé n'est pas écrite : le corps est `{}`.
    private struct SendBody: Encodable {
        let message: String?
    }

    struct StopAck: Decodable, Sendable {
        let bringId: String?
        let stopped: Bool?
    }
}
