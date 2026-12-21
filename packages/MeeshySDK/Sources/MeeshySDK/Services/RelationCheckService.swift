import Foundation

// MARK: - Protocol

/// « Tu vas bien ? » et « Dispo pour un appel ? » côté REST (#25268). Le service ne juge rien : la passerelle tient
/// la loi de paire, le délai et le scellement.
public protocol RelationCheckServiceProviding: Sendable {
    /// `POST /relations/:userId/check/ask`.
    func ask(userId: String, kind: RelationCheckKind) async -> RelationCheckAskOutcome
    /// `POST /relations/checks/:askId/answer`.
    func answer(askId: String, answer: RelationCheckAnswer) async -> RelationCheckAnswerOutcome
}

public final class RelationCheckService: RelationCheckServiceProviding, Sendable {
    public static let shared = RelationCheckService()
    private let api: APIClientProviding

    init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    public func ask(userId: String, kind: RelationCheckKind) async -> RelationCheckAskOutcome {
        do {
            let response: APIResponse<AskAccepted> = try await api.post(
                RelationsEndpoint.byUserIdCheckAsk(userId: userId), body: RelationCheckAskBody(kind: kind)
            )
            return .asked(askId: response.data.askId ?? "",
                          at: response.data.askedAt.flatMap(WireDate.date(from:)) ?? Date())
        } catch MeeshyError.rejected(let rejection) {
            return RelationCheckAskOutcome.refused(code: rejection.code, statusCode: rejection.statusCode)
        } catch {
            if LocationAskService.isOffline(error) { return .offline }
            if case MeeshyError.server(let statusCode, _) = error {
                return RelationCheckAskOutcome.refused(code: nil, statusCode: statusCode)
            }
            if case MeeshyError.forbidden = error { return .forbidden }
            return .failed
        }
    }

    public func answer(askId: String, answer: RelationCheckAnswer) async -> RelationCheckAnswerOutcome {
        do {
            let response: APIResponse<AnswerAccepted> = try await api.post(
                RelationsEndpoint.checksByAskIdAnswer(askId: askId), body: RelationCheckAnswerBody(answer: answer)
            )
            return .answered(at: response.data.answeredAt.flatMap(WireDate.date(from:)) ?? Date())
        } catch MeeshyError.rejected(let rejection) {
            return RelationCheckAnswerOutcome.refused(code: rejection.code, statusCode: rejection.statusCode)
        } catch {
            if LocationAskService.isOffline(error) { return .offline }
            if case MeeshyError.server(let statusCode, _) = error {
                return RelationCheckAnswerOutcome.refused(code: nil, statusCode: statusCode)
            }
            return .failed
        }
    }

    private struct AskAccepted: Decodable { let askId: String?; let askedAt: String? }
    private struct AnswerAccepted: Decodable { let answeredAt: String? }
}
