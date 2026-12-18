import SwiftUI
import MeeshySDK

/// Où l'alerte d'un refus se présente : sur la conversation, ou sur la feuille
/// d'attachement encore à l'écran. SwiftUI ne présente pas une alerte de la
/// conversation sous une feuille : le refus attend la fin de sa fermeture.
enum FileImportIssueHost {
    case conversation
    case attachmentSheet
}

extension ConversationComposerState {
    /// La porte « Fichier » (#22001) : le sélecteur du système, ou la feuille
    /// de l'invité restreint, qui trie ce qui passe (`GuestAttachmentScreening`).
    mutating func openFileDoor(allowance: GuestAttachmentAllowance) {
        switch ConversationFileDoor.target(allowance: allowance) {
        case .systemPicker: showFilePicker = true
        case .guestSheet: showGuestAttachmentSheet = true
        }
    }

    /// « Choisir un autre fichier » ferme l'alerte et RETIENT la porte : un
    /// sélecteur demandé pendant que l'alerte se ferme est créé puis retiré par
    /// UIKit, sans jamais paraître.
    mutating func chooseAnotherFile() {
        fileImportIssue = nil
        fileDoorAfterAlert = true
    }

    /// « Annuler » ferme l'alerte et ne rouvre rien.
    mutating func dismissFileImportIssue() {
        fileImportIssue = nil
    }

    /// L'alerte a quitté l'écran : la porte retenue s'ouvre, une fois, par la
    /// MÊME porte que la tuile — un invité restreint ne reçoit jamais le
    /// sélecteur sans filtre.
    mutating func alertHasLeft(allowance: GuestAttachmentAllowance) {
        guard fileDoorAfterAlert else { return }
        fileDoorAfterAlert = false
        openFileDoor(allowance: allowance)
    }

    func presentedFileImportIssue(on host: FileImportIssueHost) -> FileImportIssue? {
        switch host {
        case .conversation:
            attachmentSheetOnScreen ? nil : fileImportIssue
        case .attachmentSheet:
            attachmentSheetOnScreen && showGuestAttachmentSheet ? fileImportIssue : nil
        }
    }
}

/// Le refus d'un fichier choisi, dit dans la langue de l'app, avec sa sortie :
/// « Choisir un autre fichier » rouvre la porte Fichier (#22103).
struct FileImportIssueAlert: ViewModifier {
    @Binding var composerState: ConversationComposerState
    let host: FileImportIssueHost
    let allowance: GuestAttachmentAllowance

    func body(content: Content) -> some View {
        let issue = composerState.presentedFileImportIssue(on: host)
        // Seuls les boutons écrivent : la fermeture passe par l'un d'eux. Le setter d'`isPresented`
        // réécrivait l'état ENTIER du composeur depuis sa copie du dernier rendu, APRÈS le bouton, et
        // effaçait ainsi la porte que « Choisir un autre fichier » venait de retenir (#22103).
        content.alert(
            issue?.title ?? "",
            isPresented: Binding(get: { issue != nil }, set: { _ in }),
            presenting: issue
        ) { _ in
            Button(FileImportIssue.chooseAnotherFile) { composerState.chooseAnotherFile() }
            Button(String(localized: "common.cancel", bundle: .main), role: .cancel) { composerState.dismissFileImportIssue() }
        } message: { issue in
            Text(issue.message)
        }
        .adaptiveOnChange(of: composerState.fileDoorAfterAlert) { _, pending in
            guard pending else { return }
            let composer = $composerState
            let allowance = allowance
            PresentationSettling.whenQuiet { composer.wrappedValue.alertHasLeft(allowance: allowance) }
        }
    }
}

/// Un maillon de la chaîne des présentations d'une fenêtre, réduit à ce qui empêche d'en présenter une autre.
struct PresentationLink: Equatable {
    let isAlert: Bool
    let isTransitioning: Bool
}

/// **Une présentation attend que l'écran soit calme.** UIKit refuse de
/// présenter pendant qu'un contrôleur se ferme ou s'ouvre encore : la feuille
/// demandée est alors créée puis retirée sans paraître, et son `isPresented`
/// reste vrai sans rien à l'écran. Au moment où la porte est retenue, l'alerte
/// n'a pas encore COMMENCÉ sa fermeture (SwiftUI la lance à la mise à jour
/// suivante) : attendre la seule fin d'une transition partait donc trop tôt.
/// L'écran est calme quand aucune alerte n'est plus présentée, dans aucune
/// fenêtre, et que rien ne bouge — vérifié image par image, jamais sur un délai parié.
@MainActor
enum PresentationSettling {
    static let frame: Duration = .milliseconds(16)
    /// Deux secondes d'images : au-delà, l'action part quand même plutôt que jamais.
    static let budget = 120

    static func isQuiet(_ chain: [PresentationLink]) -> Bool {
        !chain.contains { $0.isAlert || $0.isTransitioning }
    }

    /// Rend `true` dès que `isQuiet` le dit, `false` si le budget s'épuise avant.
    @discardableResult
    static func settle(frame: Duration = frame, budget: Int = budget,
                       isQuiet: @MainActor () -> Bool) async -> Bool {
        await Task.yield()
        for _ in 0..<budget {
            if isQuiet() { return true }
            guard await cancellableSleep(for: frame) else { return false }
        }
        return isQuiet()
    }

    static func whenQuiet(_ action: @escaping @MainActor () -> Void) {
        Task { @MainActor in
            await settle { isQuiet(presentationChain()) }
            action()
        }
    }

    private static func presentationChain() -> [PresentationLink] {
        DeviceLayout.allVisibleWindows
            .flatMap { window in
                sequence(first: window.rootViewController) { $0?.presentedViewController }.compactMap { $0 }
            }
            .map { PresentationLink(isAlert: $0 is UIAlertController,
                                    isTransitioning: $0.isBeingPresented || $0.isBeingDismissed) }
    }
}

/// La copie d'un import vit et meurt avec la conversation : `.task(id:)` est
/// annulée quand l'écran part, et ce qui a été copié entre-temps est retiré.
/// Les demandes passent une à une, dans l'ordre (`pendingFileImports`).
struct ConversationFileImportPipeline: ViewModifier {
    @Binding var composerState: ConversationComposerState
    let onReport: (FileImportReport) -> Void

    func body(content: Content) -> some View {
        content.task(id: composerState.pendingFileImports.first?.id) {
            guard let request = composerState.pendingFileImports.first else { return }
            let report = await ComposerFileImporter.importInBackground(request)
            let withdrawn = !composerState.awaitsKernelArrivals(of: request)
            guard let settled = ComposerFileImporter.settle(report, isCancelled: Task.isCancelled || withdrawn) else {
                if withdrawn { composerState.pendingFileImports.removeAll { $0.id == request.id } }
                return
            }
            onReport(settled)
            composerState.settleKernelArrivals(of: request)
            composerState.pendingFileImports.removeAll { $0.id == request.id }
        }
    }
}
