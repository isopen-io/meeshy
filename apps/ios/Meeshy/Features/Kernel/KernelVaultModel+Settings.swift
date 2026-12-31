import CryptoKit
import Foundation
import MeeshySDK

/// Réglages du Kernel (N12 à N14) : changer le code, code propre par
/// catégorie, journal, destruction volontaire.
extension KernelVaultModel {

    /// Nouveau code du coffre : nouvel enregistrement OPAQUE, MK ré-enveloppée.
    /// Aucun fichier n'est rechiffré.
    func changeVaultCode(to code: String, kind: KernelCodeKind? = nil) async -> Bool {
        await setCode(code, kind: kind, reason: "code-changed") { .vault(masterKey: $0) }
    }

    /// Active (ou change) le code propre d'une catégorie : sa clé est
    /// ré-enveloppée sous HKDF(MK ‖ export_key de la catégorie). Le code peut
    /// être identique à celui du Kernel : il garde son propre enregistrement.
    func setOwnCode(_ code: String, for category: KernelCategory) async -> Bool {
        await setCode(code, reason: "category-code-changed") { .category(category, key: try self.key(for: category), masterKey: $0) }
    }

    /// Retire le code propre : la catégorie hérite de nouveau du code du Kernel.
    func removeOwnCode(for category: KernelCategory) async -> Bool {
        await removeOwnCode(of: .media(category)) { try self.key(for: category) }
    }

    func removeOwnCode(of folder: KernelFolderDoor, key: () throws -> SymmetricKey) async -> Bool {
        await post(reason: "category-code-changed") { mk, token in
            try await .inherited(folder: folder.target, key: try key(), masterKey: mk, session: token, service: self.service)
        }
    }

    /// `door` : ce que ce code ouvre, sous la clé maîtresse en mémoire.
    func setCode(_ code: String, kind: KernelCodeKind? = nil, reason: String, door: (SymmetricKey) throws -> KernelCodeDoor) async -> Bool {
        guard let opaque else { return false }
        let epoch = status?.epoch
        return await post(reason: reason) { mk, token in
            try await .own(code, kind: kind, door: try door(mk), epoch: epoch, session: token, service: self.service, opaque: opaque)
        }
    }

    /// Un code ne se pose qu'une fois prouvé (#26067, #26438) ; sinon l'ancien reste.
    private func post(reason: String, prove: (SymmetricKey, String) async throws -> KernelProvenCode?) async -> Bool {
        isWorking = true
        defer { isWorking = false }
        var sentAt: Int?
        do {
            let token = try session()
            sentAt = epoch
            guard let mk = masterKeyIfOpen else { throw KernelServiceError.sessionRequired }
            guard let proven = try await prove(mk, token) else { return false }
            guard isOpen else { throw KernelServiceError.sessionRequired }
            try await withOwnEcho(reason) { try await proven.post(session: token, origin: $0, service: self.service) }
            await refresh()
            return true
        } catch {
            handle(error, sentAt: sentAt)
            return false
        }
    }

    /// Le retrait tel que l'interrupteur le demande. Resté à code propre, le dossier rouvert pour cela retrouve sa minute.
    func turnOffOwnCode(of category: KernelCategory) async -> KernelOwnCodeRemoval {
        guard isReadable(category) else { return .needsItsCode }
        guard await !removeOwnCode(for: category) else { return .removed }
        categoryLeft(category)
        return .refused(lastError ?? Self.message(for: KernelServiceError.unavailable))
    }

    /// « Demander le code à chaque ajout ». La mémoire de l'appareil compte autant que la parole du serveur : la plus stricte gagne.
    var asksCodeOnAdd: Bool { pendingCodeOnAdd ?? (deposits.requiresCode || status?.deposit?.requiresCode == true) }

    var offersCodeOnAdd: Bool { status?.deposit?.available == true }

    /// Un autre appareil a tranché entre-temps : son choix s'affiche, celui-ci ne repart pas.
    func setCodeOnAdd(_ required: Bool) async {
        guard pendingCodeOnAdd == nil, required != asksCodeOnAdd else { return }
        pendingCodeOnAdd = required
        defer { pendingCodeOnAdd = nil }
        var sentAt: Int?
        do {
            _ = try session()
            sentAt = epoch
            try await withOwnEcho("deposit-setting-changed") { origin in
                try await self.deposits.requireCode(required, above: self.status?.deposit, origin: origin)
            }
        } catch KernelServiceError.depositSettingConflict {
        } catch {
            return handle(error, sentAt: sentAt)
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

    func attempts() async -> [KernelAttemptRow] {
        var sentAt: Int?
        do {
            let token = try session()
            sentAt = epoch
            return try await service.attempts(session: token)
        } catch {
            handle(error, sentAt: sentAt)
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
            forgetKeys(.erased)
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
