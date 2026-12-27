import Foundation
import Security
import Starscream
import os

private let trustLogger = MeeshyLog.logger(.tlsPinning, subsystem: .sdk)

/// Vérifie le serveur d'une poignée de main WEBSOCKET : la chaîne système, puis l'épinglage SPKI.
///
/// Starscream ouvre sa propre connexion TLS, hors d'`URLSession` : `CertificatePinningDelegate` n'y est
/// jamais consulté. Sans ce vérificateur, Starscream 4 accepte N'IMPORTE QUEL certificat
/// (`TCPTransport` : pas de `certPinner` → `verify_complete(true)`), alors que la poignée de main porte
/// le jeton du compte. La même loi que `CertificatePinningDelegate`, pour l'autre transport.
final class SocketServerTrust: Starscream.CertificatePinning {
    private let pinSetProvider: @Sendable () -> Set<String>

    init(pinSetProvider: @escaping @Sendable () -> Set<String> = { MeeshyConfig.shared.certificatePins }) {
        self.pinSetProvider = pinSetProvider
    }

    func evaluateTrust(trust: SecTrust, domain: String?, completion: ((PinningState) -> ())) {
        completion(accepts(trust, host: domain) ? .success : .failed(nil))
    }

    func accepts(_ trust: SecTrust, host: String?) -> Bool {
        let policies = [SecPolicyCreateSSL(true, host.map { $0 as CFString })]
        SecTrustSetPolicies(trust, policies as CFArray)

        var error: CFError?
        guard SecTrustEvaluateWithError(trust, &error) else {
            trustLogger.fault("WebSocket TLS chain rejected — system validation failed")
            return false
        }

        let chain = (SecTrustCopyCertificateChain(trust) as? [SecCertificate]) ?? []
        switch CertificatePinning.evaluate(chain: chain, against: pinSetProvider()) {
        case .unconfigured, .matched:
            return true
        case .mismatch, .chainUnreadable:
            trustLogger.fault("WebSocket SPKI pin mismatch — refusing to connect")
            return false
        }
    }
}
