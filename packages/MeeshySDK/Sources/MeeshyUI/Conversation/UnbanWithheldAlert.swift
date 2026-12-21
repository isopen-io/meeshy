import SwiftUI

/// L'alerte qui dit au modérateur pourquoi une levée de bannissement n'a pas
/// rendu l'appartenance (#23697), avec « Ouvrir la conversation » quand la
/// passerelle nomme le tête-à-tête que la paire a ouvert depuis ET que l'hôte
/// sait y naviguer.
struct UnbanWithheldAlert: ViewModifier {
    @Binding var notice: UnbanWithheldNotice?
    let onOpenConversation: ((String) -> Void)?

    func body(content: Content) -> some View {
        content.alert(
            String(localized: "conversation.settings.unban.withheld.title", defaultValue: "Bannissement levé", bundle: .module),
            isPresented: Binding(
                get: { notice != nil },
                set: { if !$0 { notice = nil } }
            ),
            presenting: notice
        ) { shown in
            if let id = shown.existingConversationId, let onOpenConversation {
                Button(String(localized: "conversation.settings.unban.withheld.openConversation", defaultValue: "Ouvrir la conversation", bundle: .module)) {
                    onOpenConversation(id)
                }
            }
            Button(String(localized: "common.ok", defaultValue: "OK", bundle: .module), role: .cancel) {}
        } message: { shown in
            Text(shown.fullMessage)
        }
    }
}
