import Foundation
import MeeshySDK

/// L'assistant de création porté par le modèle (#22450). La vue qui le montre
/// peut être démontée à tout instant (autre source du sélecteur, autre onglet
/// du panneau, feuille fermée) : le flow, la création en vol et les codes de
/// dossier en attente vivent ici, en mémoire seulement, aussi longtemps que
/// l'hôte qui possède le modèle.
extension KernelVaultModel {
    /// « Commencer » (N0) : l'assistant quitte la bienvenue.
    func beginSetup() {
        setupFlow.start()
        setupInProgress = true
    }

    /// « Fermer », « Plus tard », N2c terminé : plus rien de l'assistant.
    func finishSetup() {
        setupInProgress = false
        setupFlow = KernelSetupFlow()
    }

    /// On a quitté le Kernel (appelé par chaque sortie) : un assistant pas
    /// encore créé repart de zéro sans garder aucun code, N2c se ferme sur un
    /// Kernel refermé, une création en vol et des codes de dossier en attente
    /// restent. Une bienvenue seule ne retient plus l'hôte : un Kernel qui
    /// existe redemande son code.
    func setupPageLeft() {
        setupFlow.pageLeft()
        if setupFlow.step == .ready, !isOpen { setupFlow = KernelSetupFlow() }
        if setupFlow.step == .welcome { setupInProgress = false }
    }

    /// Lance la création (étape `.creating`) une seule fois, hors de toute
    /// tâche de vue : une page remontée pendant le vol ne la relance pas.
    func startSetupCreation() {
        guard setupFlow.step == .creating, setupCreation == nil else { return }
        setupCreation = Task { [weak self] in
            await self?.runSetupCreation()
            self?.setupCreation = nil
        }
    }

    private func runSetupCreation() async {
        guard let code = setupFlow.code else { return }
        let chosen = setupFlow.categoryCodes
        switch await create(code: code, kind: setupFlow.kind) {
        case .created:
            let remaining = await applyOwnCodes(chosen)
            setupFlow.created(remaining: remaining, applied: chosen.count - remaining.count)
        case .createdButLocked:
            setupFlow.created(remaining: chosen, applied: 0)
        case .unconfirmed:
            await refresh()
            if case .locked = phase {
                setupFlow.created(remaining: chosen, applied: 0)
            } else {
                creationUnconfirmed = false
                setupFlow.creationFailed()
            }
        case .failed:
            setupFlow.creationFailed()
        }
        if setupFlow.step == .ready, !isOpen { finishSetup() }
    }

    /// Les codes de dossier en attente, posés une fois le Kernel ouvert.
    func applyPendingOwnCodes() async {
        guard isOpen else { return }
        let pending = setupFlow.categoryCodes
        let remaining = await applyOwnCodes(pending)
        setupFlow.created(remaining: remaining, applied: pending.count - remaining.count)
    }
}
