import Foundation

/// Le proxy a répondu à un tronçon à la place du serveur d'envoi. Celui-ci pose
/// `Tus-Resumable` sur toutes ses réponses, la passerelle signe les siennes en
/// JSON : une réponse qui n'a ni l'un ni l'autre vient du proxy.
enum TusProxyAnswer: Equatable {
    /// #26629 — la passerelle redémarre : elle retrouvera sa session d'envoi.
    case gatewayAbsent
    /// #26630 — le proxy coupe un corps qui met plus de 60 s à arriver. Le
    /// serveur garde ce qu'il a reçu.
    case cut

    init?(_ response: HTTPURLResponse, body: Data) {
        guard response.value(forHTTPHeaderField: "Tus-Resumable") == nil,
              !APIGatewayAbsence.isSigned(body) else { return nil }
        switch response.statusCode {
        case 404, 503: self = .gatewayAbsent
        case 502, 504: self = .cut
        default: return nil
        }
    }
}
