import SwiftUI

/// Le refus d'un fichier choisi, dit dans la langue de l'app, avec sa sortie :
/// « Choisir un autre fichier » rouvre le sélecteur (#22103).
struct FileImportIssueAlert: ViewModifier {
    @Binding var issue: FileImportIssue?
    let chooseAnotherFile: () -> Void

    func body(content: Content) -> some View {
        content.alert(
            issue?.title ?? "",
            isPresented: Binding(get: { issue != nil }, set: { if !$0 { issue = nil } }),
            presenting: issue
        ) { _ in
            Button(FileImportIssue.chooseAnotherFile) { chooseAnotherFile() }
            Button(String(localized: "common.cancel", bundle: .main), role: .cancel) {}
        } message: { issue in
            Text(issue.message)
        }
    }
}
