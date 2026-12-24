import MeeshySDK
import MeeshyUI
import SwiftUI

/// Les mots de l'accord vocal, une seule fois pour l'envoi et la transcription.
enum VoiceConsentCopy {
    static var title: String {
        String(localized: "conversation.voiceConsent.title",
               defaultValue: "Transcription et traduction des vocaux", bundle: .main)
    }
    static var message: String {
        String(localized: "conversation.voiceConsent.message",
               defaultValue: "Autorisez le traitement de votre voix pour transcrire et traduire les messages vocaux. Le clonage de votre voix n'est pas activé.",
               bundle: .main)
    }
    static var accept: String {
        String(localized: "conversation.voiceConsent.accept", defaultValue: "Activer", bundle: .main)
    }
    static var later: String {
        String(localized: "conversation.voiceConsent.later", defaultValue: "Plus tard", bundle: .main)
    }
    static var configure: String {
        String(localized: "conversation.voiceConsent.configure", defaultValue: "Configurer", bundle: .main)
    }
    static var failed: String {
        String(localized: "conversation.voiceConsent.failed",
               defaultValue: "Impossible d'activer la transcription des vocaux. Réessayez plus tard.",
               bundle: .main)
    }
}

/// L'invite d'accord vocal, posée sur chaque écran qui offre « Transcrire » :
/// une feuille ou un plein écran couvre le fil, l'invite doit s'ouvrir dessus.
struct VoiceTranscriptionConsentPrompt: ViewModifier {
    /// `nil` : aucun écran où transcrire (conversation pas encore créée), donc rien à demander.
    let surface: VoiceTranscriptionSurface?
    @State private var isAsking = false
    private let desk = VoiceTranscriptionDesk.shared

    init(surface: VoiceTranscriptionSurface?) {
        self.surface = surface
    }

    func body(content: Content) -> some View {
        content
            .environment(\.voiceTranscriptionSurface, surface)
            .onReceive(desk.$refusal) { refusal in isAsking = refusal.map { $0.surface == surface } ?? false }
            .onDisappear { if let surface { desk.leave(surface) } }
            .alert(VoiceConsentCopy.title, isPresented: $isAsking) {
                Button(VoiceConsentCopy.accept) { desk.accept() }
                Button(VoiceConsentCopy.later, role: .cancel) { desk.decline() }
            } message: {
                Text(VoiceConsentCopy.message)
            }
    }
}

private struct VoiceTranscriptionSurfaceKey: EnvironmentKey {
    static let defaultValue: VoiceTranscriptionSurface? = nil
}

extension EnvironmentValues {
    /// L'écran qui montrera l'invite ; `nil` dans le fil lui-même, dont les
    /// cellules ne reçoivent pas l'environnement de la conversation.
    var voiceTranscriptionSurface: VoiceTranscriptionSurface? {
        get { self[VoiceTranscriptionSurfaceKey.self] }
        set { self[VoiceTranscriptionSurfaceKey.self] = newValue }
    }
}
