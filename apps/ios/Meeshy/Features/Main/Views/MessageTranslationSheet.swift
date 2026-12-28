import Combine
import MeeshySDK
import MeeshyUI
import SwiftUI

/// **La feuille de traduction d'un message (#26314)** : celle du kit (K58), nourrie par ce que ce message a, ce qui est
/// en route et ce que cette personne peut demander. Miroir de `apps/web/src/components/message-translation-sheet.tsx`.
struct MessageTranslationSheet: ViewModifier {
    @ObservedObject var viewModel: ConversationViewModel
    @Binding var messageId: String?
    @ObservedObject var requests: TranslationRequestCenter
    @ObservedObject var network: NetworkMonitor
    @State private var voiceSetup: VoiceSetupDestination?
    /// Le réglage que la rangée montre a pu changer, ici ou ailleurs : la feuille ouverte se relit (#26428).
    @State private var settingRevision = 0

    private var message: Message? {
        messageId.flatMap { viewModel.messageIndex(for: $0) }.map { viewModel.messages[$0] }
    }

    private var law: TranslationSheetLaw? {
        _ = settingRevision
        return message.map { viewModel.translationDesk.sheetLaw(for: $0, isOnline: network.isOnline) }
    }

    func body(content: Content) -> some View {
        content
            .meeshyTranslationSheet(
                isPresented: Binding(get: { message != nil }, set: { if !$0 { messageId = nil } }),
                law: law,
                actions: actions
            )
            .onReceive(NotificationCenter.default.publisher(for: TranslationDisplayStore.didChange).receive(on: DispatchQueue.main)) { _ in
                if messageId != nil { settingRevision &+= 1 }
            }
            .sheet(item: $voiceSetup) { VoiceSetupSheet(destination: $0) }
            .onAppear {
                requests.attach(viewModel)
                openAwaitedSheet(requests.sheetContentId)
            }
            .onDisappear { requests.detach(viewModel) }
            .adaptiveOnChange(of: requests.sheetContentId) { _, contentId in openAwaitedSheet(contentId) }
    }

    /// La pilule d'un échec mène ici, à la rangée qui a échoué.
    private func openAwaitedSheet(_ contentId: String?) {
        guard let contentId, viewModel.messageIndex(for: contentId) != nil else { return }
        messageId = contentId
        requests.sheetContentId = nil
    }

    private var actions: MeeshyTranslationSheetActions {
        MeeshyTranslationSheetActions(
            display: { language in
                guard let messageId else { return }
                viewModel.showLanguage(language, for: messageId)
                self.messageId = nil
            },
            request: { language in
                guard let messageId else { return }
                viewModel.showLanguage(language, for: messageId)
            },
            transcribe: message.map { message in { viewModel.translationDesk.transcribe(message) } },
            report: message.flatMap { viewModel.translationDesk.incorrectReport(for: $0) }.map { report in
                {
                    report()
                    messageId = nil
                }
            },
            configureVoice: {
                messageId = nil
                voiceSetup = VoiceSetupDestination.resolve(.voice, state: .current())
            },
            changeSetting: { viewModel.translationDesk.change($0) }
        )
    }
}
