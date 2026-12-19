import Foundation

// MARK: - Protocol

/// « Tu es où ? » côté REST (#23175) : la demande, la réponse (le chemin des actions de notification et le secours de
/// la socket) et le retrait de MA dernière position chez quelqu'un. Le service ne juge rien : la passerelle tient la
/// loi de paire, le délai et le scellement.
public protocol LocationAskServiceProviding: Sendable {
    /// `POST /relations/:userId/location/ask` — ma position exacte jointe (`own`) quand elle part.
    func ask(userId: String, own: LocationAskPosition?) async -> LocationAskOutcome
    /// `POST /relations/location/asks/:askId/answer` — Oui avec ma position, ou Non sans rien.
    func answerAsk(askId: String, answer: LocationAskAnswer, position: LocationAskPosition?) async -> LocationAskAnswerOutcome
    /// `DELETE /relations/:userId/location/known` — je retire MA dernière position connue chez lui.
    func withdrawKnown(userId: String) async -> LocationKnownWithdrawOutcome
}

/// Ce que le retrait a donné.
public enum LocationKnownWithdrawOutcome: Sendable, Equatable {
    case withdrawn
    case offline
    case failed
}

public final class LocationAskService: LocationAskServiceProviding, Sendable {
    public static let shared = LocationAskService()
    private let api: APIClientProviding

    init(api: APIClientProviding = APIClient.shared) {
        self.api = api
    }

    public func ask(userId: String, own: LocationAskPosition?) async -> LocationAskOutcome {
        do {
            let response: APIResponse<AskAccepted> = try await api.post(
                RelationsEndpoint.byUserIdLocationAsk(userId: userId), body: LocationAskBody(own: own)
            )
            return .asked(askId: response.data.askId ?? "", at: response.data.askedAt.flatMap(WireDate.date(from:)) ?? Date())
        } catch MeeshyError.rejected(let rejection) {
            return LocationAskOutcome.refused(code: rejection.code, statusCode: rejection.statusCode)
        } catch {
            return Self.isOffline(error) ? .offline : Self.unrejected(error)
        }
    }

    public func answerAsk(askId: String, answer: LocationAskAnswer,
                          position: LocationAskPosition?) async -> LocationAskAnswerOutcome {
        do {
            let response: APIResponse<AnswerAccepted> = try await api.post(
                RelationsEndpoint.locationAsksByAskIdAnswer(askId: askId),
                body: LocationAskAnswerBody(answer: answer, position: position)
            )
            return .answered(at: response.data.answeredAt.flatMap(WireDate.date(from:)) ?? Date())
        } catch MeeshyError.rejected(let rejection) {
            return LocationAskAnswerOutcome.refused(code: rejection.code, statusCode: rejection.statusCode)
        } catch {
            return .failed
        }
    }

    public func withdrawKnown(userId: String) async -> LocationKnownWithdrawOutcome {
        do {
            let _: SimpleAPIResponse = try await api.request(
                RelationsEndpoint.byUserIdLocationKnown(userId: userId), method: "DELETE", body: nil, queryItems: nil
            )
            return .withdrawn
        } catch {
            return Self.isOffline(error) ? .offline : .failed
        }
    }

    static func isOffline(_ error: Error) -> Bool {
        if case MeeshyError.network = error { return true }
        guard let urlError = error as? URLError else { return false }
        return [.notConnectedToInternet, .networkConnectionLost, .timedOut].contains(urlError.code)
    }

    /// Un refus que la passerelle n'a pas structuré : 429 et 404 gardent leur sens.
    private static func unrejected(_ error: Error) -> LocationAskOutcome {
        guard case MeeshyError.server(let statusCode, _) = error else {
            if case MeeshyError.forbidden = error { return .forbidden }
            return .failed
        }
        return LocationAskOutcome.refused(code: nil, statusCode: statusCode)
    }

    private struct AskAccepted: Decodable { let askId: String?; let askedAt: String? }
    private struct AnswerAccepted: Decodable { let answeredAt: String? }
}
