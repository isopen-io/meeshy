import CryptoKit
import Foundation
import MeeshySDK

/// Réglages du Kernel (N12 à N14) : changer le code, code propre par
/// catégorie, journal, destruction volontaire.
extension KernelVaultModel {

    /// Nouveau code du coffre : nouvel enregistrement OPAQUE, MK ré-enveloppée.
    /// Aucun fichier n'est rechiffré.
    func changeVaultCode(to code: String) async -> Bool {
        await reRegister(target: "VAULT", code: code) { exportKey in
            guard let mk = self.masterKeyIfOpen else { throw KernelServiceError.sessionRequired }
            return try KernelCrypto.wrapMasterKey(mk, kek: KernelCrypto.kek(exportKey: exportKey, target: "VAULT"))
        } finish: { record, wrapped, token in
            try await self.withOwnEcho("code-changed") { origin in
                _ = try await self.service.codeFinish(target: "VAULT", mode: .inherited, registrationRecord: record, wrappedKey: wrapped, session: token, origin: origin)
            }
        }
    }

    /// Active (ou change) le code propre d'une catégorie : sa clé est
    /// ré-enveloppée sous HKDF(MK ‖ export_key de la catégorie). Le code peut
    /// être identique à celui du Kernel : il garde son propre enregistrement.
    func setOwnCode(_ code: String, for category: KernelCategory) async -> Bool {
        await reRegister(target: category.rawValue, code: code) { exportKey in
            guard let mk = self.masterKeyIfOpen else { throw KernelServiceError.sessionRequired }
            let ck = try self.key(for: category)
            let wrapping = KernelCrypto.ownCategoryWrappingKey(masterKey: mk, categoryExportKey: exportKey, category: category.rawValue)
            return try KernelCrypto.wrapCategoryKey(ck, with: wrapping, category: category.rawValue)
        } finish: { record, wrapped, token in
            try await self.withOwnEcho("category-code-changed") { origin in
                _ = try await self.service.codeFinish(target: category.rawValue, mode: .ownCode, registrationRecord: record, wrappedKey: wrapped, session: token, origin: origin)
            }
        }
    }

    /// Retire le code propre : la catégorie hérite de nouveau du code du Kernel.
    func removeOwnCode(for category: KernelCategory) async -> Bool {
        isWorking = true
        defer { isWorking = false }
        do {
            guard let mk = masterKeyIfOpen else { throw KernelServiceError.sessionRequired }
            let wrapped = try KernelCrypto.wrapCategoryKey(try key(for: category), with: mk, category: category.rawValue)
            let token = try session()
            try await withOwnEcho("category-code-changed") { origin in
                _ = try await self.service.codeFinish(target: category.rawValue, mode: .inherited, registrationRecord: nil, wrappedKey: wrapped, session: token, origin: origin)
            }
            await refresh()
            return true
        } catch {
            handle(error)
            return false
        }
    }

    /// « Demander le code à chaque ajout ». La mémoire de l'appareil compte autant que la parole du serveur : la plus stricte gagne.
    var asksCodeOnAdd: Bool { pendingCodeOnAdd ?? (deposits.requiresCode || status?.deposit?.requiresCode == true) }

    var offersCodeOnAdd: Bool { status?.deposit?.available == true }

    /// Un autre appareil a tranché entre-temps : son choix s'affiche, celui-ci ne repart pas.
    func setCodeOnAdd(_ required: Bool) async {
        guard pendingCodeOnAdd == nil, required != asksCodeOnAdd else { return }
        pendingCodeOnAdd = required
        defer { pendingCodeOnAdd = nil }
        do {
            _ = try session()
            try await withOwnEcho("deposit-setting-changed") { origin in
                try await self.deposits.requireCode(required, above: self.status?.deposit, origin: origin)
            }
        } catch KernelServiceError.depositSettingConflict {
        } catch {
            return handle(error)
        }
        await refresh()
    }

    /// Une requête dont la passerelle diffusera l'écho : l'origine est attendue
    /// AVANT l'envoi (l'événement peut précéder la réponse) et retirée si elle échoue.
    func withOwnEcho(_ reason: String, _ request: (String) async throws -> Void) async throws {
        let origin = expectOwnEcho(reason)
        do {
            try await request(origin)
        } catch {
            cancelOwnEcho(origin)
            throw error
        }
    }

    private func reRegister(
        target: String,
        code: String,
        wrap: @escaping (Data) throws -> String,
        finish: @escaping (String, String, String) async throws -> Void
    ) async -> Bool {
        guard let opaque else { return false }
        isWorking = true
        defer { isWorking = false }
        do {
            let token = try session()
            let reg = try await opaque.startRegistration(code: code)
            let response = try await service.codeStart(target: target, registrationRequest: reg.request, session: token)
            let fin = try await opaque.finishRegistration(code: code, state: reg.state, response: response)
            guard let exportKey = Data(base64URLKernel: fin.exportKey) else { return false }
            try await finish(fin.record, try wrap(exportKey), token)
            await refresh()
            return true
        } catch {
            handle(error)
            return false
        }
    }

    func attempts() async -> [KernelAttemptRow] {
        do {
            return try await service.attempts(session: try session())
        } catch {
            handle(error)
            return []
        }
    }

    /// N14 : le mot tapé est vérifié par l'écran, le mot de passe du compte par la passerelle.
    /// Effacer le Kernel. Le mot de passe du compte est vérifié par le SERVEUR : rien ne s'efface sans lui.
    func destroy(accountPassword: String) async -> KernelEraseOutcome {
        isWorking = true
        defer { isWorking = false }
        do {
            try await service.destroy(accountPassword: accountPassword)
            forgetKeys()
            await refresh()
            return .erased
        } catch KernelServiceError.passwordNotSet {
            return .needsPassword
        } catch {
            handle(error)
            return .refused
        }
    }
}
