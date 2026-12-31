import CryptoKit
import Foundation
import MeeshySDK

/// Aucune copie de ce dossier ne s'ouvre avec le code du Kernel : il faut d'abord l'ouvrir une fois avec son propre code.
nonisolated struct KernelFolderNotRecoverable: Error, Equatable {}

/// **Un dossier dont le code est oublié** (#26902). Le code du Kernel, reconnu, rend la clé du dossier ; elle reste ici, et le dossier ne
/// s'ouvre qu'une fois son sort choisi : un nouveau code, ou celui du Kernel.
@MainActor
final class KernelFolderRecovery: ObservableObject, Identifiable {
    nonisolated deinit {}

    let folder: KernelFolderDoor
    /// Le code du Kernel est reconnu : on choisit.
    @Published private(set) var isProven = false
    /// L'écran est parti : un code encore en main ne part plus.
    private(set) var isAbandoned = false
    private let model: KernelVaultModel
    private var held: (key: SymmetricKey, grant: KernelSessionGrant, epoch: Int)?

    init(folder: KernelFolderDoor, model: KernelVaultModel) {
        self.folder = folder
        self.model = model
        // Le Kernel qui se ferme efface aussi cette clé.
        model.apart.recovery = self
    }

    /// La réponse de la passerelle au code du Kernel : la copie s'ouvre sous la clé maîtresse déjà tenue.
    func receive(_ grant: KernelSessionGrant) throws {
        forget()
        guard let copy = grant.recovery, copy.folder == folder.target, let masterKey = model.masterKeyIfOpen,
              let key = try? KernelCrypto.openRecoveryKey(copy.recoveryKey, masterKey: masterKey, folder: copy.folder, epoch: grant.epoch) else {
            throw KernelFolderNotRecoverable()
        }
        held = (key, grant, model.epoch)
        isProven = true
    }

    /// Une passerelle d'avant ce lot ignore la demande et ouvre une session neuve : elle ne reste pas ouverte derrière.
    func receive(_ grant: KernelSessionGrant, orCloseWith closer: KernelSessionCloser, heldNow: String?) async throws {
        do {
            try receive(grant)
        } catch {
            await closer.closeLeftBehind(grant.sessionToken, heldNow: heldNow)
            throw error
        }
    }

    func forget() {
        held = nil
        if isProven { isProven = false }
    }

    func abandon() {
        isAbandoned = true
        forget()
    }

    /// Un nouveau code pour ce dossier, qui s'ouvre alors.
    func setCode(_ code: String) async -> Bool {
        guard let held = stillHeld() else { return false }
        let done = await model.setCode(code, reason: "category-code-changed") { [folder] in
            switch folder {
            case .media(let category): .category(category, key: held.key, masterKey: $0)
            case .kept(let kept): .separate(kept, key: held.key, masterKey: $0)
            }
        }
        if done { open(held.key, held.grant, since: held.epoch) }
        return done
    }

    /// Le code du Kernel suffit désormais. Rend ce qui l'a empêché, ou `nil`.
    func removeCode() async -> String? {
        guard let held = stillHeld() else { return KernelErrorWords.message(for: KernelServiceError.sessionRequired) }
        switch folder {
        case .media:
            guard await model.removeOwnCode(of: folder, key: { held.key }) else { return model.lastError ?? KernelErrorWords.generic }
            open(held.key, held.grant, since: held.epoch)
        case .kept(let kept):
            if case .refused(let reason) = await model.apart.removeForgottenCode(of: kept, key: held.key) { return reason }
            self.held = nil
        }
        return nil
    }

    private func stillHeld() -> (key: SymmetricKey, grant: KernelSessionGrant, epoch: Int)? {
        guard let held, held.epoch == model.epoch, model.masterKeyIfOpen != nil else { return nil }
        return held
    }

    /// Quitté ou réduit pendant l'envoi : le code est changé, mais la clé ne revient pas en mémoire.
    private func open(_ key: SymmetricKey, _ grant: KernelSessionGrant, since startedAt: Int) {
        held = nil
        guard model.epoch == startedAt, model.masterKeyIfOpen != nil else { return }
        model.hold(key, of: folder, from: grant)
    }

    // MARK: - La copie qui manque

    /// Un dossier d'avant #26902 vient de s'ouvrir avec son propre code : sa copie se dépose, sans bruit. Un refus ne se dit pas, la
    /// prochaine ouverture recommence.
    static func keepCopy(of key: SymmetricKey, folder: String, from grant: KernelSessionGrant, in model: KernelVaultModel) {
        guard let wrapped = grant.wrappedKeyWithoutCopy(of: folder), let masterKey = model.masterKeyIfOpen, let session = try? model.session(),
              let copy = try? KernelCrypto.sealRecoveryKey(key, masterKey: masterKey, folder: folder, epoch: grant.epoch) else { return }
        let startedAt = model.epoch
        Task { [weak model] in
            guard let model, (try? await model.service.keepRecoveryKey(folder: folder, wrappedKey: wrapped, recoveryKey: copy, session: session)) != nil,
                  model.epoch == startedAt else { return }
            await model.refresh()
        }
    }
}
