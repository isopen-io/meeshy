import Combine
import Foundation
import MeeshySDK

/// Les Kernels vivants, d'où qu'ils viennent (écran, panneau, feuille « Ajouter au Kernel », garde sans écran), et les
/// révocations encore en route. Chaque modèle s'y inscrit à sa création : une fin de session les atteint TOUS, sous le compte
/// qui sort et avant l'effacement de son jeton (#23677). Tenus faiblement : ce registre ne garde aucune clé en mémoire.
@MainActor
final class KernelRevocations {
    nonisolated deinit {}
    static let shared = KernelRevocations(exits: [.shared, .suspending], losses: accountLosses, closeScreens: {
        KernelOpenPresenter.shared.close()
        KernelKeepRetryPresenter.shared.close()
        KernelBackgroundKeep.shared.forgetRetries()
    })
    private let vaults = NSHashTable<KernelVaultModel>.weakObjects()
    private var underWay: [UUID: (revocation: Task<Void, Never>, patience: KernelPatience)] = [:]
    /// Une session finit : ce que cette sortie coupe se tait.
    private(set) var isLeavingAll = false

    private let closeScreens: @MainActor () -> Void
    private var lossSubscription: AnyCancellable?

    /// `losses` : le compte est parti sans passer par `exits`. `closeScreens` : un Kernel présenté par UIKit survivrait à
    /// l'écran de connexion, posé devant lui.
    init(exits: [SessionEndingHooks] = [], losses: AnyPublisher<Void, Never>? = nil, closeScreens: @escaping @MainActor () -> Void = {}) {
        self.closeScreens = closeScreens
        for exit in exits { exit.add { [weak self] in await self?.leaveAll() } }
        lossSubscription = losses?.sink { [weak self] in MainActor.assumeIsolated { self?.accountLost() } }
    }

    /// Le serveur a clos la session, ou le compte actif a été retiré de l'appareil : aucun crochet de sortie ne passe.
    private static var accountLosses: AnyPublisher<Void, Never> {
        let removed = AuthManager.shared.$currentUser.map { $0 == nil }.removeDuplicates().dropFirst().filter { $0 }.map { _ in () }
        return AuthManager.shared.sessionInvalidated.merge(with: removed).eraseToAnyPublisher()
    }

    /// Les clés s'effacent dans l'instant, sans attendre le réseau : ce compte n'a plus de jeton.
    func accountLost() {
        isLeavingAll = true
        defer { isLeavingAll = false }
        vaults.allObjects.forEach { $0.leave(.accountEnded) }
        closeScreens()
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
        closeScreens()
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

/// Les sessions serveur d'UN Kernel, à fermer : chacune se révoque une fois, sous une tâche d'arrière-plan bornée.
@MainActor
final class KernelSessionCloser {
    nonisolated deinit {}
    private let service: any KernelServiceProviding
    private let backgroundTasks: any BackgroundTaskScheduling
    private let revocations: KernelRevocations
    /// Celles dont la révocation est partie ou attend son tour.
    private var closing: Set<String> = []

    init(service: any KernelServiceProviding, backgroundTasks: any BackgroundTaskScheduling, revocations: KernelRevocations) {
        self.service = service
        self.backgroundTasks = backgroundTasks
        self.revocations = revocations
    }

    /// Le Kernel s'est refermé pendant l'essai : la session dont il se servait ne reste ouverte nulle part. Celle que
    /// `leave()` révoque déjà ne se révoque pas deux fois ; un verrou venu d'ailleurs, lui, n'a révoqué personne.
    func closeLeftBehind(_ token: String, heldNow: String?) async {
        guard token != heldNow, !closing.contains(token) else { return }
        await close(token).value
    }

    /// Une fois fini l'essai qui se sert de la session, ou passée `limit`. `last` : ce qui se fait encore sous cette session.
    /// La déconnexion écourte l'attente (`KernelRevocations`).
    func close(_ token: String, after verification: Task<Void, Never>? = nil, atMost limit: Duration = .seconds(15),
               last: (@MainActor () async -> Void)? = nil) -> Task<Void, Never> {
        let patience = KernelPatience()
        let lease = BackgroundTaskLease(scheduler: backgroundTasks, name: "kernel.lock")
        closing.insert(token)
        let revocation = Task {
            await last?()
            if let verification { await patience.wait(for: verification, atMost: limit) }
            await service.lock(session: token)
            closing.remove(token)
            lease.end()
        }
        revocations.follow(revocation, waitingWith: patience)
        return revocation
    }
}
