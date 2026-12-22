import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ce que l'écran de fin d'appel propose sous son motif : « Réessayer » après un échec transitoire (parité
/// web/Android), et la messagerie après un appel 1:1 resté sans réponse (#21180).
struct CallEndedActions: View {
    @ObservedObject var callManager: CallManager
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// L'offre arrive après l'état de fin : la rangée garde sa place et apparaît en fondu, rien ne se recentre (#24274).
    var body: some View {
        choices
            .frame(minHeight: CallEndedPill.rowHeight, alignment: .top)
            .animation(MeeshyMotion.animation(.morph, reduce: reduceMotion), value: callManager.voicemailOffer != nil)
    }

    @ViewBuilder
    private var choices: some View {
        if let offer = callManager.voicemailOffer {
            CallVoicemailPanel(
                offer: offer,
                onRecord: { CallEndedVoicemail.hold(callManager) },
                onDismiss: { CallEndedVoicemail.dismiss(callManager) }
            )
            .padding(.top, MeeshySpacing.sm)
            .transition(.opacity)
        } else if CallEndedChoices.resolve(canRetry: callManager.canRetryCall, offersVoicemail: false) == [.retry, .close] {
            HStack(spacing: MeeshySpacing.md) {
                CallEndedPill(title: CallEndedCopy.retry, icon: "arrow.clockwise", tint: MeeshyColors.success) {
                    _ = callManager.outgoingDial.retryCall()
                }
                CallEndedPill(title: CallEndedCopy.close, icon: "xmark", tint: MeeshyColors.error) {
                    CallEndedVoicemail.dismiss(callManager)
                }
            }
            .padding(.top, MeeshySpacing.sm)
            .transition(.opacity)
        }
    }
}

/// #24212 — les libellés de la rangée de fin d'appel, partagés par l'échec et par l'appel sans réponse.
enum CallEndedCopy {
    static var retry: String { String(localized: "call.action.retry", defaultValue: "Réessayer", bundle: .main) }
    static var close: String { String(localized: "call.action.close", defaultValue: "Fermer", bundle: .main) }
}

/// #24212 — UNE pilule de fin d'appel : même gabarit pour « Réessayer · Fermer » et « Laisser un message · Fermer ».
struct CallEndedPill: View {
    /// La rangée de pilules, marge haute comprise : la place que l'écran de fin réserve avant qu'elle arrive.
    static let rowHeight: CGFloat = 44 + MeeshySpacing.sm
    let title: String
    let icon: String
    let tint: Color
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Label(title, systemImage: icon)
                .font(.callout.weight(.semibold))
                .foregroundStyle(CallBannerContrast.glyphInk(onSolid: tint))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .padding(.horizontal, MeeshySpacing.lg)
                .padding(.vertical, MeeshySpacing.md)
                .frame(minHeight: 44)
                .meeshyGlass(in: Capsule(), tint: tint, isInteractive: true)
        }
        .accessibilityLabel(title)
    }
}

/// Planche `planche-origine-et-audios.html` § 5 : quand personne ne répond, l'écran de fin d'appel propose
/// « Laisser un message » et « Raccrocher » ; l'enregistreur s'ouvre en place, avec la limite de 1:15.
struct CallVoicemailPanel: View {
    let offer: VoicemailOffer
    let onRecord: () -> Void
    let onDismiss: () -> Void

    @StateObject private var recorder = CallVoicemailRecorder()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Group {
            switch recorder.phase {
            case .offered: offerRow
            case .recording: recordingRow
            case .recorded, .failed: recordedRow
            case .sending: sendingRow
            }
        }
        .animation(MeeshyMotion.animation(.morph, reduce: reduceMotion), value: recorder.phase)
        .recordingHaptics(isRecording: recorder.phase == .recording)
        .onDisappear { recorder.discard() }
    }

    private var offerRow: some View {
        HStack(spacing: MeeshySpacing.md) {
            pill(title: String(localized: "call.voicemail.leave", defaultValue: "Laisser un message", bundle: .main),
                 icon: "mic.fill", tint: MeeshyColors.success) {
                onRecord()
                recorder.start()
            }
            pill(title: CallEndedCopy.close, icon: "xmark", tint: MeeshyColors.error, action: onDismiss)
        }
    }

    private var recordingRow: some View {
        VStack(spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.sm) {
                Circle()
                    .fill(recorder.secondsLeftToShow == nil ? MeeshyColors.error : MeeshyColors.warning)
                    .frame(width: 10, height: 10)
                    .accessibilityHidden(true)
                Text(clock(recorder.elapsed))
                    .font(.title3.weight(.semibold).monospacedDigit())
                    .foregroundStyle(Color.white)
                    .accessibilityLabel(String(localized: "call.voicemail.recording.a11y", defaultValue: "Enregistrement du message", bundle: .main))
                    .accessibilityValue(clock(recorder.elapsed))
                if let left = recorder.secondsLeftToShow {
                    Text(String(format: String(localized: "call.voicemail.remaining", defaultValue: "encore %lld s", bundle: .main), left))
                        .font(.callout.weight(.semibold).monospacedDigit())
                        .foregroundStyle(MeeshyColors.warning)
                }
            }
            HStack(spacing: MeeshySpacing.md) {
                pill(title: String(localized: "call.voicemail.discard", defaultValue: "Jeter", bundle: .main),
                     icon: "trash", tint: MeeshyColors.error, action: discard)
                pill(title: String(localized: "call.voicemail.stop", defaultValue: "Arrêter", bundle: .main),
                     icon: "stop.fill", tint: MeeshyColors.success, action: recorder.stop)
            }
        }
        .adaptiveOnChange(of: recorder.secondsLeftToShow != nil) { _, warned in
            if warned { HapticFeedback.light() }
        }
    }

    private var recordedRow: some View {
        VStack(spacing: MeeshySpacing.sm) {
            Text(recorder.phase == .failed
                 ? String(localized: "call.voicemail.failed", defaultValue: "Le message n’est pas parti.", bundle: .main)
                 : clock(recorder.elapsed))
                .font(.callout.weight(.medium).monospacedDigit())
                .foregroundStyle(MeeshyColors.mediaChromeTertiary)
            HStack(spacing: MeeshySpacing.md) {
                pill(title: String(localized: "call.voicemail.discard", defaultValue: "Jeter", bundle: .main),
                     icon: "trash", tint: MeeshyColors.error, action: discard)
                pill(title: recorder.phase == .failed
                        ? CallEndedCopy.retry
                        : String(localized: "call.voicemail.send", defaultValue: "Envoyer", bundle: .main),
                     icon: "paperplane.fill", tint: MeeshyColors.success, action: send)
            }
        }
    }

    private var sendingRow: some View {
        HStack(spacing: MeeshySpacing.sm) {
            ProgressView().tint(Color.white).accessibilityHidden(true)
            Text(String(localized: "call.voicemail.sending", defaultValue: "Envoi…", bundle: .main))
                .font(.callout.weight(.medium))
                .foregroundStyle(MeeshyColors.mediaChromeTertiary)
        }
        .accessibilityElement(children: .combine)
    }

    private func pill(title: String, icon: String, tint: Color, action: @escaping () -> Void) -> some View {
        CallEndedPill(title: title, icon: icon, tint: tint, action: action)
    }

    private func discard() {
        recorder.discard()
        onDismiss()
    }

    private func send() {
        Task {
            if await recorder.send(for: offer) { onDismiss() }
        }
    }

    private func clock(_ seconds: TimeInterval) -> String {
        MediaFormat.duration(seconds)
    }
}
