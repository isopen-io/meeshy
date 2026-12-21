#if DEBUG
import SwiftUI
import MeeshyUI

/// **Aperçu DEBUG de la barre de saisie**, sans compte ni réseau — pour que
/// l'XCUITest du (+) (#22110) touche la VRAIE `UniversalComposerBar` sans
/// écrire dans aucune conversation.
///
/// ```
/// xcrun simctl launch <udid> me.meeshy.app -MeeshyComposerBarPreview
/// ```
///
/// Les tuiles Photos et Fichier y rendent une pièce factice, comme un
/// sélecteur du système qui revient : le tiroir doit rester ouvert et le (+)
/// compter. Rien de ceci n'existe dans un build Release.
nonisolated enum ComposerBarPreviewLaunch {
    static let argument = "-MeeshyComposerBarPreview"

    static var isActive: Bool {
        ProcessInfo.processInfo.arguments.contains(argument)
    }
}

struct ComposerBarPreviewScreen: View {
    @State private var text = ""
    @State private var pieces: [ComposerAttachment] = []
    @State private var emoji = ""

    var body: some View {
        VStack(spacing: 0) {
            Spacer(minLength: 0)
            UniversalComposerBar(
                style: .light,
                onIngest: { ingests in CommentComposerIngestion.files(from: ingests).forEach { try? FileManager.default.removeItem(at: $0.url); add(.file) } },
                accentColor: "6366F1",
                secondaryColor: "8B5CF6",
                showVoice: false,
                showLocation: false,
                onSendMessage: { _, _, _ in pieces = []; text = "" },
                textBinding: $text,
                onTextChange: { text = $0 },
                onStartRecording: {},
                onStopRecordingToAttachment: {},
                onSendRecording: {},
                onCancelRecording: {},
                externalIsRecording: false,
                externalRecordingDuration: 0,
                addPanelSeed: .open,
                onPhotoLibrary: { add(.image) },
                onFilePicker: { add(.file) },
                injectedEmoji: $emoji,
                externalAttachments: pieces,
                onRemoveExternalAttachment: { id in pieces.removeAll { $0.id == id } }
            ).modifier(ComposerBarHostDeclaration(host: .preview))
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemBackground).ignoresSafeArea())
    }

    private func add(_ type: ComposerAttachmentType) {
        let index = pieces.count + 1
        pieces.append(ComposerAttachment(id: "preview-\(index)", type: type, name: "piece-\(index)"))
    }
}
#endif
