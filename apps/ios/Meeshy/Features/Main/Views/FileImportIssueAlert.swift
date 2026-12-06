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

    /// « Choisir un autre fichier » repasse par la MÊME porte que la tuile :
    /// un invité restreint ne reçoit jamais le sélecteur sans filtre.
    mutating func chooseAnotherFile(allowance: GuestAttachmentAllowance) {
        fileImportIssue = nil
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
        content.alert(
            issue?.title ?? "",
            isPresented: Binding(get: { issue != nil }, set: { if !$0 { composerState.fileImportIssue = nil } }),
            presenting: issue
        ) { _ in
            Button(FileImportIssue.chooseAnotherFile) { composerState.chooseAnotherFile(allowance: allowance) }
            Button(String(localized: "common.cancel", bundle: .main), role: .cancel) {}
        } message: { issue in
            Text(issue.message)
        }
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
            let report = await ComposerFileImporter.importFilesInBackground(request.urls)
            guard let settled = ComposerFileImporter.settle(report, isCancelled: Task.isCancelled) else { return }
            onReport(settled)
            composerState.pendingFileImports.removeAll { $0.id == request.id }
        }
    }
}
