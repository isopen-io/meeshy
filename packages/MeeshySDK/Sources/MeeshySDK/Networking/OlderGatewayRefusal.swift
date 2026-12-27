import Foundation

/// LE REFUS D'UNE PASSERELLE PLUS ANCIENNE — un client neuf demande ce qu'elle ne sert pas encore : elle répond un 4xx.
/// Un 401 parle de la session et un 429 demande d'attendre ; une panne (5xx, hors ligne) n'apprend rien d'elle. Une
/// réponse 200 que le contrat neuf ne sait pas lire est aussi celle d'une route plus ancienne (`/relations/:userId`
/// répond à `/relations/states`).
public enum OlderGatewayRefusal {

    public static func matches(_ error: Error) -> Bool {
        switch error {
        case MeeshyError.server(let status, _): return isRefusal(status)
        case MeeshyError.rejected(let rejection): return isRefusal(rejection.statusCode)
        case MeeshyError.forbidden: return true
        case MeeshyError.unknown(let cause): return cause is DecodingError
        default: return error is DecodingError
        }
    }

    private static func isRefusal(_ status: Int) -> Bool {
        (400..<500).contains(status) && status != 401 && status != 429
    }
}
