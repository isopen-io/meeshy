import CryptoKit
import Foundation
import MeeshySDK

/// Réglages du Kernel (N12 à N14) : changer le code, code propre par
/// catégorie, journal, destruction volontaire.
extension KernelVaultModel {

    /// Nouveau code du coffre : nouvel enregistrement OPAQUE, MK ré-enveloppée.
    /// Aucun fichier n'est rechiffré.
    func changeVaultCode(to code: String, kind: KernelCodeKind? = nil) async -> Bool {
        await reRegister(code, kind: kind, reason: "code-changed") { .vault(masterKey: $0) }
    }

    /// Active (ou change) le code propre d'une catégorie : sa clé est
    /// ré-enveloppée sous HKDF(MK ‖ export_key de la catégorie). Le code peut
    /// être identique à celui du Kernel : il garde son propre enregistrement.
    func setOwnCode(_ code: String, for category: KernelCategory) async -> Bool {
        await reRegister(code, reason: "category-code-changed") { .category(category, key: try self.key(for: category), masterKey: $0) }
    }

    /// Retire le code propre : la catégorie hérite de nouveau du code du Kernel. La clé reçue par la passerelle se
    /// rouvre AVANT de remplacer l'ancienne (#26438).
    func removeOwnCode(for category: KernelCategory) async -> Bool {
        await removeOwnCode(of: .media(category)) { try self.key(for: category) }
    }

    private func removeOwnCode(of folder: KernelFolderDoor, key: () throws -> SymmetricKey) async -> Bool {
        isWorking = true
        defer { isWorking = false }
        var sentAt: Int?
        do {
            guard let mk = masterKeyIfOpen else { throw KernelServiceError.sessionRequired }
            let folderKey = try key()
            let wrapped = try KernelCrypto.wrapCategoryKey(folderKey, with: mk, category: folder.target)
            let token = try session()
            sentAt = epoch
            let trial = try await service.codeTrial(target: folder.target, mode: .inherited, registrationRecord: "", wrappedKey: wrapped,
                                                    startLoginRequest: "", session: token)
            let proof = try trial?.proveReturned(folder: folder.target, key: folderKey, masterKey: mk)
            guard isOpen else { throw KernelServiceError.sessionRequired }
            try await withOwnEcho("category-code-changed") { origin in
                _ = try await self.service.codeFinish(target: folder.target, mode: .inherited, registrationRecord: nil, wrappedKey: wrapped, session: token, origin: origin, proof: proof, codeKind: nil)
            }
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

    // MARK: - Un genre gardé à part (#26896)

    /// Met ce genre à part, ou change son code. Le code se pose sur un dossier encore vide ; ce qui est déjà gardé s'y range ensuite.
    func setOwnCode(_ code: String, for folder: KernelSeparateFolder) async -> Bool {
        let key: SymmetricKey
        do {
            guard let held = try await apart.key(toSeparate: folder) else {
                await refresh()
                return false
            }
            key = held
        } catch {
            handle(error)
            return false
        }
        guard await reRegister(code, reason: "category-code-changed", door: { .separate(folder, key: key, masterKey: $0) }) else { return false }
        apart.open(folder, key: key)
        await apart.arrive(at: folder)
        apart.left(folder)
        return true
    }

    /// Ce genre revient au code du Kernel. Ce qu'il tient rejoint le dossier commun d'abord : rien ne reste derrière.
    func turnOffOwnCode(of folder: KernelSeparateFolder) async -> KernelOwnCodeRemoval {
        guard apart.isOpen(folder) else { return .needsItsCode }
        apart.entered(folder)
        do {
            let key = try await apart.key(toSeparate: folder)
            try await apart.empty(folder)
            if let key, await removeOwnCode(of: .kept(folder), key: { key }) {
                apart.close(folder)
                return .removed
            }
        } catch is KernelApartFolders.NotEmptied {
            lastError = KernelKeptCopy.apartNotEmptied
        } catch {
            handle(error)
        }
        apart.left(folder)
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

    /// Le nouveau code ouvre une fois AVANT d'être posé (#26067) : s'il n'ouvre pas, l'ancien reste.
    private func reRegister(_ code: String, kind: KernelCodeKind? = nil, reason: String, door makeDoor: (SymmetricKey) throws -> KernelCodeDoor) async -> Bool {
        guard let opaque else { return false }
        isWorking = true
        defer { isWorking = false }
        var sentAt: Int?
        do {
            let token = try session()
            sentAt = epoch
            guard let mk = masterKeyIfOpen else { throw KernelServiceError.sessionRequired }
            let door = try makeDoor(mk)
            let reg = try await opaque.startRegistration(code: code)
            let response = try await service.codeStart(target: door.target, registrationRequest: reg.request, session: token)
            let fin = try await opaque.finishRegistration(code: code, state: reg.state, response: response)
            guard let exportKey = Data(base64URLKernel: fin.exportKey) else { return false }
            let wrapped = try door.wrap(exportKey: exportKey)
            let login = try await opaque.startLogin(code: code)
            let trial = try await service.codeTrial(target: door.target, mode: door.mode, registrationRecord: fin.record, wrappedKey: wrapped,
                                                    startLoginRequest: login.request, session: token)
            let proof = try await trial?.prove(door, code: code, state: login.state, with: opaque)
            guard isOpen else { throw KernelServiceError.sessionRequired }
            try await withOwnEcho(reason) { origin in
                _ = try await self.service.codeFinish(target: door.target, mode: door.mode, registrationRecord: fin.record, wrappedKey: wrapped,
                                                      session: token, origin: origin, proof: proof, codeKind: kind)
            }
            await refresh()
            return true
        } catch {
            handle(error, sentAt: sentAt)
            return false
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
