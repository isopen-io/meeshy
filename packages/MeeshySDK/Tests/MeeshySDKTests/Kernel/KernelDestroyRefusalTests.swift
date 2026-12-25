import Foundation
import Testing
@testable import MeeshySDK

/// Ce que la passerelle refuse à l'effacement du Kernel (#26091). Rien n'est effacé dans aucun de ces cas.
struct KernelDestroyRefusalTests {
    private func refusal(_ status: Int, _ body: String, header: String? = nil, from endpoint: MeEndpoint = .kernelDestroy) -> KernelServiceError {
        KernelService().mapError(status: status, body: Data(body.utf8), from: endpoint, retryAfter: header)
    }

    @Test("chaque refus de l'effacement a son cas")
    func destroy() {
        #expect(refusal(400, #"{"success":false,"code":"INVALID_PASSWORD"}"#) == .invalidPassword)
        #expect(refusal(400, #"{"success":false,"code":"PASSWORD_REQUIRED"}"#) == .invalidPassword)
        #expect(refusal(409, #"{"success":false,"code":"PASSWORD_NOT_SET"}"#) == .passwordNotSet)
        #expect(refusal(503, #"{"success":false,"code":"KERNEL_DESTROY_UNAVAILABLE"}"#) == .destroyUnavailable)
        #expect(refusal(503, #"{"success":false}"#) == .unavailable)
        #expect(refusal(401, #"{"success":false}"#) == .accountSessionExpired)
    }

    @Test("trop de changements de code se dit, et n'est pas la limite commune")
    func codeChanges() {
        #expect(refusal(429, #"{"code":"KERNEL_TOO_MANY_CODE_CHANGES"}"#, from: .kernelCodeStart) == .tooManyCodeChanges)
        #expect(refusal(429, #"{"code":"RATE_LIMIT_EXCEEDED"}"#, from: .kernelCodeStart) == .server(status: 429))
    }

    @Test("la confirmation par e-mail porte le mot de passe, et rend les mêmes refus")
    func confirmation() {
        let sent = KernelService.destroyConfirmation("t", "p")
        #expect(sent.body == ["token": "t", "password": "p"])
        // Une autre adresse effacerait sans vérifier le jeton.
        guard case .kernelDestroyConfirm = sent.endpoint else { Issue.record("adresse \(sent.endpoint)"); return }
        #expect(refusal(400, #"{"code":"PASSWORD_REQUIRED"}"#, from: .kernelDestroyConfirm) == .invalidPassword)
        #expect(refusal(409, #"{"code":"PASSWORD_NOT_SET"}"#, from: .kernelDestroyConfirm) == .passwordNotSet)
        #expect(refusal(429, #"{"code":"RATE_LIMIT_EXCEEDED","retryAfter":90}"#, from: .kernelDestroyConfirm) == .tooManyPasswordAttempts(retryAfter: 90))
    }

    @Test("l'attente vient du corps, sinon de l'en-tête, sinon elle manque")
    func wait() {
        #expect(refusal(429, #"{"code":"RATE_LIMIT_EXCEEDED","retryAfter":90}"#, header: "5") == .tooManyPasswordAttempts(retryAfter: 90))
        #expect(refusal(429, #"{"code":"RATE_LIMIT_EXCEEDED"}"#, header: "45") == .tooManyPasswordAttempts(retryAfter: 45))
        #expect(refusal(429, #"{"code":"RATE_LIMIT_EXCEEDED"}"#, header: "Wed, 23 Dec 2026 10:00:00 GMT") == .tooManyPasswordAttempts(retryAfter: nil))
        #expect(refusal(429, #"{"code":"RATE_LIMIT_EXCEEDED","retryAfter":-1}"#) == .tooManyPasswordAttempts(retryAfter: nil))
    }

    @Test("ces mêmes codes, sur un autre appel du Kernel, ne parlent pas du mot de passe")
    func elsewhere() {
        #expect(refusal(429, #"{"code":"RATE_LIMIT_EXCEEDED"}"#, from: .kernelUnlockStart) == .server(status: 429))
        #expect(refusal(503, #"{"code":"KERNEL_DESTROY_UNAVAILABLE"}"#, from: .kernel) == .unavailable)
    }
}
