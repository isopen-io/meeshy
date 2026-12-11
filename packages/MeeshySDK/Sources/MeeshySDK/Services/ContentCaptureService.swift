import Foundation

/// #9617 — déclarer une capture à la passerelle. Protocole à part, comme
/// `AfterReadConsuming` : les faux de `MessageServiceProviding` n'ont pas à
/// connaître un geste que seule la détection de capture déclenche.
public protocol ContentCaptureSending: Sendable {
    /// Rend les messages pour lesquels un avis EXISTE désormais.
    func sendContentCapture(_ report: ContentCaptureReport) async throws -> [String]
}

/// Le socket d'abord (`message:capture-detected`), le jumeau REST
/// (`POST /conversations/:id/messages/capture`) quand le socket est absent ou
/// muet. Le même `captureId` voyage sur les deux : la passerelle dédoublonne,
/// un repli après une échéance ne crée rien de plus. Un refus FINAL du socket
/// (non-participant, budget dépassé…) ne se rejoue pas en REST.
///
/// **Et depuis #23402, un repli ne COÛTE rien de plus.** La phrase ci-dessus
/// était vraie de l'AVIS et fausse du BUDGET : un socket qui avait atteint le
/// serveur mais dont l'ack s'était perdu avait déjà débité `MESSAGE_CAPTURE`
/// (6/min, par acteur et par conversation), et le repli débitait une seconde
/// fois — comme le budget horaire des avis, 30/heure. Ce repli pouvait donc, à
/// lui seul, faire perdre l'avis qu'il venait réclamer. La passerelle rend
/// désormais ces jetons sur un rejeu, borné par `MESSAGE_CAPTURE_REPLAY` ; rien
/// à changer ici, mais ne pas relire la promesse comme si elle avait toujours
/// porté le budget.
public final class ContentCaptureService: ContentCaptureSending, Sendable {
    public static let shared = ContentCaptureService()

    private let api: APIClientProviding
    private let socket: @concurrent @Sendable (ContentCaptureReport) async throws -> [String]

    public struct Noticed: Decodable, Sendable {
        public let noticedMessageIds: [String]
    }

    init(
        api: APIClientProviding = APIClient.shared,
        socket: @escaping @concurrent @Sendable (ContentCaptureReport) async throws -> [String] = { report in
            try await MessageSocketManager.shared.emitContentCapture(report)
        }
    ) {
        self.api = api
        self.socket = socket
    }

    public func sendContentCapture(_ report: ContentCaptureReport) async throws -> [String] {
        do {
            return try await socket(report)
        } catch let refusal as ContentCaptureRefusal where refusal.isFinal {
            throw refusal
        } catch {
            do {
                let response: APIResponse<Noticed> = try await api.post(
                    ConversationsEndpoint.byIdMessagesCapture(id: report.conversationId), body: report.body
                )
                return response.data.noticedMessageIds
            } catch MeeshyError.server(let status, _) where status == 429 {
                throw ContentCaptureRefusal(code: "RATE_LIMITED")
            } catch MeeshyError.server(let status, _) where (400..<500).contains(status) {
                // 404, 410 (conversation close), 422 : un refus, pas une panne.
                throw ContentCaptureRefusal(code: "HTTP_\(status)")
            } catch MeeshyError.forbidden {
                throw ContentCaptureRefusal(code: "NOT_A_PARTICIPANT")
            }
        }
    }
}
