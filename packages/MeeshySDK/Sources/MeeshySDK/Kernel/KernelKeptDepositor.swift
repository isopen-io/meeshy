import Foundation
import os

/// Garde un message SANS ouvrir le Kernel : le pendant de `KernelKeptFolder.keep`, avec la clé publique épinglée du dossier et ni
/// session ni clé du coffre. Un message gardé ainsi ne se retire qu'avec le code.
public struct KernelKeptDepositor: Sendable {
    private let account: String
    private let pin: KernelDepositPin
    private let sender: KernelDepositSender
    private let box: any KernelDepositSealing

    public init(account: String, pin: KernelDepositPin, sender: KernelDepositSender = KernelDepositSender(), box: any KernelDepositSealing) {
        self.account = account
        self.pin = pin
        self.sender = sender
        self.box = box
    }

    /// `goOn` lève quand le compte a changé. `recheck` relit le portillon juste avant la validation, et quand on apprend que
    /// l'élément était déjà gardé. `owes` reçoit l'élément gardé d'un message supprimé entre-temps : son retrait attend le code.
    ///
    /// Un échec lève : `KernelDepositObstacle` en dit la suite, avec le MÊME brouillon.
    @concurrent public func keep(_ draft: KernelKeptDraft, goOn: @escaping @Sendable () async throws -> Void = {},
                                 recheck: @escaping @Sendable () async -> KernelKeptRefusal?,
                                 owes: @Sendable (String) async -> Void) async throws -> KernelKeptOutcome {
        guard draft.account == account else {
            draft.discard()
            return .refused(.gone)
        }
        await draft.takeTurn()
        defer { draft.endTurn() }
        if let id = draft.keptId { return .kept(id: id) }
        guard let body = draft.body else { return draft.discard() }

        let refusal = OSAllocatedUnfairLock<KernelKeptRefusal?>(initialState: nil)
        let wasAnswered = OSAllocatedUnfairLock(initialState: false)
        let steps = KernelDepositSender.Steps(
            goOn: {
                try await goOn()
                if draft.isAbandoned { throw CancellationError() }
            },
            started: { ticket in
                // La passerelle vient de dire où en est l'élément : le doute d'un essai précédent est levé.
                wasAnswered.withLock { $0 = true }
                draft.withdrawn()
                draft.deposited(ticket.id, isValidated: ticket.isKept)
            },
            mayCommit: {
                if let refused = await recheck() {
                    refusal.withLock { $0 = refused }
                    return false
                }
                return draft.commitSent()
            })
        do {
            guard case .kept(let id) = try await sender.send(try job(draft, body), steps) else {
                draft.withdrawn()
                draft.discard()
                return refusal.withLock { $0 }.map { .refused($0) } ?? .abandoned
            }
            // Gardé par un essai précédent, dont la réponse s'était perdue.
            if draft.isValidated, let refused = await recheck() { return await refuse(draft, refused, owes: owes) }
            draft.stays(id)
            return .kept(id: id)
        } catch {
            if wasAnswered.withLock({ $0 }), !KernelDepositObstacle.leavesADoubt(error) { draft.withdrawn() }
            guard draft.mayBeKept, let refused = await recheck() else { throw error }
            return await refuse(draft, refused, owes: owes)
        }
    }

    private func job(_ draft: KernelKeptDraft, _ body: KernelKeptDraft.Body) throws -> KernelDepositSender.Job {
        let seal = try draft.origin.seal(body.itemKey, clientItemId: draft.clientItemId, folder: KernelKept.folder, under: pin, box: box)
        let request = KernelDepositRequest(clientItemId: draft.clientItemId, seal: seal,
                                           encryptedManifest: try KernelCrypto.sealManifestJSON(body.manifestJSON, dek: body.itemKey),
                                           plainSize: body.content.size)
        return KernelDepositSender.Job(request) { try KernelCrypto.sealPart(from: body.content, part: $0, dek: body.itemKey) }
    }

    private func refuse(_ draft: KernelKeptDraft, _ refused: KernelKeptRefusal, owes: @Sendable (String) async -> Void) async -> KernelKeptOutcome {
        if let id = draft.depositId { await owes(id) }
        draft.withdrawn()
        draft.discard()
        return .refused(refused)
    }
}
