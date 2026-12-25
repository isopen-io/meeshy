import Foundation
import MeeshySDK

/// Les Kernels vivants, d'où qu'ils viennent (écran, panneau, feuille « Ajouter au Kernel », garde sans écran), et les
/// révocations encore en route. Chaque modèle s'y inscrit à sa création : une fin de session les atteint TOUS, sous le compte
/// qui sort et avant l'effacement de son jeton (#23677). Tenus faiblement : ce registre ne garde aucune clé en mémoire.
@MainActor
final class KernelRevocations {
    nonisolated deinit {}
    static let shared = KernelRevocations(exits: [.shared, .suspending])
    private let vaults = NSHashTable<KernelVaultModel>.weakObjects()
    private var underWay: [UUID: (revocation: Task<Void, Never>, patience: KernelPatience)] = [:]
    /// Une session finit : ce que cette sortie coupe se tait.
    private(set) var isLeavingAll = false

    init(exits: [SessionEndingHooks] = []) {
        for exit in exits { exit.add { [weak self] in await self?.leaveAll() } }
    }

    func enroll(_ vault: KernelVaultModel) { vaults.add(vault) }

    func follow(_ revocation: Task<Void, Never>, waitingWith patience: KernelPatience) {
        let id = UUID()
        underWay[id] = (revocation, patience)
        Task { @MainActor in
            await revocation.value
            underWay[id] = nil
        }
    }

    /// Fait partir les révocations sans plus attendre l'essai qu'elles laissaient finir.
    func hurry() -> [Task<Void, Never>] {
        underWay.values.map { entry in
            entry.patience.end()
            return entry.revocation
        }
    }

    /// Sort de chaque Kernel : les clés s'effacent d'abord, partout, puis les révocations partent sous le jeton encore là.
    /// Une ouverture en vol apprend la sortie et se révoque : on lui laisse une seconde. L'annulation du crochet coupe
    /// les révocations, sans quoi un réseau bloqué retiendrait la sortie.
    func leaveAll() async {
        isLeavingAll = true
        defer { isLeavingAll = false }
        let open = vaults.allObjects
        open.forEach { $0.leave(.accountEnded) }
        await Self.finish(hurry())
        let working = open.filter { $0.isWorking }
        guard !working.isEmpty else { return }
        await KernelPatience().wait(for: Task { for vault in working { await vault.settled() } }, atMost: .seconds(1))
        await Self.finish(hurry())
    }

    private static func finish(_ revocations: [Task<Void, Never>]) async {
        await withTaskCancellationHandler {
            for revocation in revocations { await revocation.value }
        } onCancel: {
            revocations.forEach { $0.cancel() }
        }
    }
}

extension KernelVaultModel {
    /// Attend la fin de l'opération en vol, s'il y en a une.
    func settled() async {
        for await working in $isWorking.values where !working { return }
    }
}
