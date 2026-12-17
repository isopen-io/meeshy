import SwiftUI
import MeeshySDK
import MeeshyUI

/// #24226 — la demande d'enregistrement, quand l'appel n'est pas en grand (vignette, PiP, bannière) : une feuille
/// posée sur toute l'app, comme « Tu es où ? » (`LocationAskOverlay`). En plein écran, elle reste dans la plaque.
/// Fail-closed : fermer la feuille ne répond rien, et sans réponse rien ne s'enregistre.
enum CallRecordingConsentAway {
    struct Question: Identifiable, Equatable {
        let recordingId: String
        let plaque: CallPlaque
        var id: String { recordingId }
    }

    static func question(phase: CallRecordingPhase, kind: CallRecordingKind, requesterName: String, displayMode: CallDisplayMode, dismissedRecordingId: String?) -> Question? {
        guard displayMode != .fullScreen,
              let recordingId = phase.recordingId, recordingId != dismissedRecordingId,
              let plaque = CallRecordingPlaques.consent(phase: phase, kind: kind, requesterName: requesterName) else { return nil }
        return Question(recordingId: recordingId, plaque: plaque)
    }
}

/// Monté par `CallPresentationLayer` : observe le seul enregistrement, présente la question hors de l'écran d'appel.
struct CallRecordingConsentAwayHost: View {
    @ObservedObject var recording: CallRecordingController
    let displayMode: CallDisplayMode
    let participantName: (String) -> String

    @State private var dismissedRecordingId: String?

    /// Monté par `CallPresentationLayer` pendant un appel actif.
    @ViewBuilder
    static func mounted(for callManager: CallManager?) -> some View {
        if let callManager, callManager.callState.isActive {
            CallRecordingConsentAwayHost(recording: callManager.recording, displayMode: callManager.displayMode, participantName: callManager.participantName(for:))
        }
    }

    private var question: CallRecordingConsentAway.Question? {
        CallRecordingConsentAway.question(phase: recording.phase, kind: recording.kind, requesterName: recording.phase.requesterName(resolvedBy: participantName), displayMode: displayMode, dismissedRecordingId: dismissedRecordingId)
    }

    var body: some View {
        Color.clear
            .frame(width: 0, height: 0)
            .accessibilityHidden(true)
            .sheet(item: Binding(get: { question }, set: { if $0 == nil { dismissedRecordingId = question?.recordingId } })) { question in
                CallPlaqueRow(plaque: question.plaque, onAnswer: { _ = recording.answer(accepted: $0) }, onDismiss: {})
                    .padding(.vertical, MeeshySpacing.lg)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(MeeshyColors.indigo950.ignoresSafeArea())
                    .environment(\.colorScheme, .dark)
                    .presentationDetents([.height(180)])
                    .presentationDragIndicator(.visible)
            }
    }
}
