import Foundation

/// Le sondage dans un message, côté REST (#12640) — les cinq routes de
/// `services/gateway/src/routes/conversations/polls.ts`. On ne vote par aucun
/// événement montant ; les décomptes des autres arrivent par `PollChannel`.
///
/// Un refus de sondage lève `MeeshyError.rejected` (ou `.forbidden` pour
/// `POLL_NOT_CREATOR`) : `PollErrorCode.refusal(of:)` en lit le code. Dans une
/// conversation chiffrée de bout en bout, tout geste est refusé
/// `POLL_E2EE_UNSUPPORTED` — la question n'y part jamais en clair, et c'est à
/// l'appelant de ne pas l'y envoyer.
public protocol PollServiceProviding: Sendable {
    /// Crée le message `poll` et son sondage. Rejouer la même `clientMessageId` rend le même sondage.
    func create(conversationId: String, request: PollCreateRequest) async throws -> PollCreation
    /// Les décomptes, vus par ce membre.
    func results(conversationId: String, messageId: String) async throws -> PollViewerResults
    /// Pose ou REMPLACE le vote du membre par ce choix entier.
    func vote(conversationId: String, messageId: String, optionIds: [String]) async throws -> PollViewerResults
    /// Retire le vote du membre ; sans vote posé, rend les décomptes tels quels.
    func retractVote(conversationId: String, messageId: String) async throws -> PollViewerResults
    /// L'auteur ferme son sondage ; déjà fermé, rend les décomptes définitifs.
    func close(conversationId: String, messageId: String) async throws -> PollViewerResults
}

public final class PollService: PollServiceProviding {
    public static let shared = PollService()
    private let api: APIClientProviding

    init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    public func create(conversationId: String, request: PollCreateRequest) async throws -> PollCreation {
        let response: APIResponse<PollCreation> = try await api.post(
            TypedRefusals(ConversationsEndpoint.byIdPolls(id: conversationId)),
            body: request
        )
        return response.data
    }

    public func results(conversationId: String, messageId: String) async throws -> PollViewerResults {
        let response: APIResponse<PollViewerResults> = try await api.request(
            TypedRefusals(ConversationsEndpoint.byIdMessagesByMessageIdPoll(id: conversationId, messageId: messageId)),
            method: "GET"
        )
        return response.data
    }

    public func vote(conversationId: String, messageId: String, optionIds: [String]) async throws -> PollViewerResults {
        let response: APIResponse<PollViewerResults> = try await api.put(
            TypedRefusals(ConversationsEndpoint.byIdMessagesByMessageIdPollVote(id: conversationId, messageId: messageId)),
            body: PollVoteRequest(optionIds: optionIds)
        )
        return response.data
    }

    public func retractVote(conversationId: String, messageId: String) async throws -> PollViewerResults {
        let response: APIResponse<PollViewerResults> = try await api.request(
            TypedRefusals(ConversationsEndpoint.byIdMessagesByMessageIdPollVote(id: conversationId, messageId: messageId)),
            method: "DELETE"
        )
        return response.data
    }

    public func close(conversationId: String, messageId: String) async throws -> PollViewerResults {
        let response: APIResponse<PollViewerResults> = try await api.request(
            TypedRefusals(ConversationsEndpoint.byIdMessagesByMessageIdPollClose(id: conversationId, messageId: messageId)),
            method: "POST"
        )
        return response.data
    }
}
