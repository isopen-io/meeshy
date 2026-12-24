import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ce qu'une vue tient pour demander une transcription : le transcripteur du
/// fil, et la surface où ouvrir le message d'accord (#26306).
struct VoiceTranscriptionLink {
    let transcriber: ConversationVoiceTranscriber
    let surface: UUID

    /// Le lien du fil ouvert, partagé par la racine de l'écran et ses cellules.
    @MainActor
    static func thread(_ viewModel: ConversationViewModel) -> VoiceTranscriptionLink {
        let transcriber = viewModel.collaborators.voiceTranscriber
        transcriber.attach { ConversationVoiceThread(viewModel) }
        return VoiceTranscriptionLink(transcriber: transcriber, surface: transcriber.threadSurface)
    }

    func on(_ surface: UUID) -> VoiceTranscriptionLink {
        VoiceTranscriptionLink(transcriber: transcriber, surface: surface)
    }

    @MainActor
    func transcribe(_ piece: VoicePiece) async -> VoiceTranscriptionOutcome {
        await transcriber.transcribe(piece, from: surface)
    }
}

private struct VoiceTranscriptionLinkKey: EnvironmentKey {
    static let defaultValue: VoiceTranscriptionLink? = nil
}

extension EnvironmentValues {
    /// `nil` hors d'une conversation : aucune transcription n'y est demandée.
    var voiceTranscription: VoiceTranscriptionLink? {
        get { self[VoiceTranscriptionLinkKey.self] }
        set { self[VoiceTranscriptionLinkKey.self] = newValue }
    }
}

/// **La surface qui présente le message d'accord** (#26306) : la racine du fil,
/// et chaque feuille ou plein écran posé par-dessus. Une alerte demandée depuis
/// une feuille ne peut pas s'ouvrir sous elle.
struct VoiceTranscriptionHost: ViewModifier {
    /// Le lien du fil, posé par sa racine ; `nil` ailleurs, où il s'hérite.
    var link: VoiceTranscriptionLink? = nil
    @Environment(\.voiceTranscription) private var inherited
    @State private var ownSurface = UUID()

    func body(content: Content) -> some View {
        if let hosted = link ?? inherited?.on(ownSurface) {
            content
                .environment(\.voiceTranscription, hosted)
                .modifier(VoiceTranscriptionConsentPrompt(transcriber: hosted.transcriber, surface: hosted.surface))
        } else {
            content
        }
    }
}

private struct VoiceTranscriptionConsentPrompt: ViewModifier {
    @ObservedObject var transcriber: ConversationVoiceTranscriber
    let surface: UUID

    func body(content: Content) -> some View {
        content
            .modifier(ConversationVoiceConsentAlert(
                // Seuls les boutons répondent : la fermeture système suit leur geste.
                isPresented: Binding(get: { transcriber.askingSurface == surface }, set: { _ in }),
                onAccept: { transcriber.answerConsent(true) },
                onLater: { transcriber.answerConsent(false) }))
            .onDisappear { transcriber.withdraw(surface) }
    }
}
