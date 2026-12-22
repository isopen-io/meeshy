import SwiftUI
import MeeshySDK
import MeeshyUI

struct CallDeclineSheet: View {
    @ObservedObject var callManager: CallManager
    let onClose: () -> Void

    @State private var draft: String = ""

    private var trimmedDraft: String {
        draft.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MeeshySpacing.smPlus) {
                    ForEach(CallDeclineQuickReply.allCases) { reply in
                        quickReplyButton(reply)
                    }
                    customField
                        .padding(.top, MeeshySpacing.md)
                }
                .padding(MeeshySpacing.lg)
            }
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(String(localized: "call.decline.title", defaultValue: "Refuser avec un message", bundle: .main))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(String(localized: "call.decline.cancel", defaultValue: "Annuler", bundle: .main), action: onClose)
                        .frame(minHeight: 44)
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func quickReplyButton(_ reply: CallDeclineQuickReply) -> some View {
        MeeshyButton(reply.text, kind: .tinted, size: .s44, width: .fill) {
            decline(with: reply.text, language: CallDeclineQuickReply.interfaceLanguage)
        }
        .accessibilityHint(String(localized: "call.decline.reply.hint", defaultValue: "Refuse l'appel et envoie ce message", bundle: .main))
    }

    private var customField: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            MeeshyField(
                String(localized: "call.decline.custom.label", defaultValue: "Votre message", bundle: .main),
                text: draft,
                prompt: String(localized: "call.decline.custom.placeholder", defaultValue: "Écrire un message…", bundle: .main),
                limit: CallDeclineReplyRule.maxLength,
                tone: .theme,
                onChange: { draft = String($0.prefix(CallDeclineReplyRule.maxLength)) },
                onSubmit: { _ in sendDraft() }
            )

            MeeshyButton(
                String(localized: "call.decline.custom.send", defaultValue: "Envoyer et refuser", bundle: .main),
                kind: .danger,
                size: .s44,
                width: .fill,
                action: sendDraft
            )
            .disabled(trimmedDraft.isEmpty)
        }
    }

    private func sendDraft() {
        // Défaut de COMPOSITION (langue proposée, repli « fr ») — pas une lecture (#11875).
        let language = AuthManager.shared.currentUser?.preferredContentLanguages.first
            ?? CallDeclineQuickReply.interfaceLanguage
        decline(with: draft, language: language)
    }

    private func decline(with text: String, language: String?) {
        guard callManager.rejectCall(withReply: text, originalLanguage: language) else { return }
        onClose()
    }
}
