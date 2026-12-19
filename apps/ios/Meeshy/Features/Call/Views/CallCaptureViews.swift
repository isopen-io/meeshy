import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

// #16665 — ce que l'écran d'appel montre d'une capture d'écran : la capsule
// rouge R1, posée sous l'en-tête en audio comme en vidéo, et les mots des
// lignes datées du journal (`docs/product/appels-vue-finale.md` loi 13).
// #24123 — la capture d'écran (« Karim a fait une capture d'écran ») et
// l'enregistrement d'écran (« Karim enregistre l'écran ») ne se confondent pas.

enum CallCaptureJournalCopy {
    static func who(_ name: String) -> String {
        name.isEmpty
            ? String(localized: "call.recording.someone", defaultValue: "Un participant", bundle: .main)
            : name
    }

    static func alert(name: String, kind: CallTranscriptCaptureKind) -> String {
        let format = kind == .recording
            ? String(localized: "call.capture.alert.recording", defaultValue: "%@ enregistre l’écran", bundle: .main)
            : String(localized: "call.capture.alert.screenshot", defaultValue: "%@ a fait une capture d’écran", bundle: .main)
        return String(format: format, who(name))
    }

    static func phrase(_ kind: CallTranscriptCaptureKind) -> String {
        switch kind {
        case .screenshot:
            return String(localized: "call.capture.journal.screenshot", defaultValue: "a fait une capture d’écran", bundle: .main)
        case .recording:
            return String(localized: "call.capture.journal.recording", defaultValue: "a lancé un enregistrement d’écran", bundle: .main)
        case .recordingStopped:
            return String(localized: "call.capture.journal.recordingStopped", defaultValue: "a arrêté l’enregistrement d’écran", bundle: .main)
        case .screenShareStarted:
            return String(localized: "call.capture.journal.screenShareStarted", defaultValue: "a partagé son écran", bundle: .main)
        case .screenShareStopped:
            return String(localized: "call.capture.journal.screenShareStopped", defaultValue: "a arrêté le partage d’écran", bundle: .main)
        case .callRecordingStarted:
            return String(localized: "call.capture.journal.callRecordingStarted", defaultValue: "Enregistrement de l’appel lancé", bundle: .main)
        case .callRecordingStopped:
            return String(localized: "call.capture.journal.callRecordingStopped", defaultValue: "Enregistrement de l’appel arrêté", bundle: .main)
        case .audioOff, .audioOn, .videoOff, .videoOn:
            return mediaPhrase(kind)
        }
    }

    private static func mediaPhrase(_ kind: CallTranscriptCaptureKind) -> String {
        switch kind {
        case .audioOff:
            return String(localized: "call.capture.journal.audioOff", defaultValue: "a coupé son micro", bundle: .main)
        case .audioOn:
            return String(localized: "call.capture.journal.audioOn", defaultValue: "a réactivé son micro", bundle: .main)
        case .videoOff:
            return String(localized: "call.capture.journal.videoOff", defaultValue: "a coupé sa caméra", bundle: .main)
        default:
            return String(localized: "call.capture.journal.videoOn", defaultValue: "a activé sa caméra", bundle: .main)
        }
    }

    /// #24130 — l'icône de chaque ligne du journal, décorative : la ligne se
    /// lit par son texte (`accessibilityHidden`).
    static func symbol(_ kind: CallTranscriptCaptureKind) -> String {
        switch kind {
        case .screenshot: return "camera.viewfinder"
        case .recording: return "record.circle"
        case .recordingStopped: return "stop.circle"
        case .screenShareStarted: return "rectangle.on.rectangle"
        case .screenShareStopped: return "rectangle.on.rectangle.slash"
        case .callRecordingStarted: return "record.circle.fill"
        case .callRecordingStopped: return "stop.circle.fill"
        case .audioOff: return "mic.slash"
        case .audioOn: return "mic"
        case .videoOff: return "video.slash"
        case .videoOn: return "video"
        }
    }
}

/// #24130 — l'icône d'une ligne du journal, posée devant sa phrase. Décorative :
/// la ligne se lit par son texte.
struct CallJournalLineIcon: View {
    let symbol: String
    let color: Color

    var body: some View {
        Image(systemName: symbol)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(color)
            .frame(minWidth: 18)
            .accessibilityHidden(true)
    }
}

/// « Karim · a fait une capture d'écran · 12:40 » : le pseudo (et son point) à la
/// couleur de l'auteur, le reste à l'encre secondaire. Sans pseudo, la phrase
/// est entière (borne de l'enregistrement de l'appel).
enum CallCaptureSentence {
    static func text(name: String, nameColor: Color, tail: String, tailColor: Color) -> Text {
        var rest = AttributedString(tail)
        rest.foregroundColor = tailColor
        rest.font = Font.callout
        return Text(lead(name: name, nameColor: nameColor) + rest)
    }

    /// « Karim · », le début commun d'une phrase d'événement et d'une phrase de
    /// sous-titres (`CallCaptionSentence`) : une seule façon de signer une ligne.
    static func lead(name: String, nameColor: Color) -> AttributedString {
        var lead = AttributedString(name.isEmpty ? "" : "\(name) · ")
        lead.foregroundColor = nameColor
        lead.font = Font.callout.weight(.semibold)
        return lead
    }
}

/// Le journal vivant : les phrases et, à leur heure, les captures (loi 7),
/// résolus pour le bandeau et le journal de la pilule. Chaque phrase y porte son
/// heure DANS l'appel (`CallJournalClock`), comme les captures.
struct CallJournalComposer {
    let segments: [CallTranscriptionSegment]
    let captures: [CallTranscriptCapture]
    let callStartedAt: Date?
    let speechLine: (CallTranscriptionSegment) -> CallCaptionLine

    var items: [CallJournalItem<CallTranscriptionSegment>] {
        CallJournalTimeline.merged(segments, time: \.capturedAt, captures: captures)
    }

    func line(for item: CallJournalItem<CallTranscriptionSegment>) -> CallCaptionLine {
        switch item {
        case .speech(let segment):
            var line = speechLine(segment)
            line.timeLabel = CallJournalClock.label(at: segment.capturedAt, since: callStartedAt)
            return line
        case .capture(let capture):
            return CallCaptionLine.capture(
                capture,
                displayName: CallCaptureJournalCopy.who(capture.displayName),
                phrase: CallCaptureJournalCopy.phrase(capture.kind),
                timeLabel: CallJournalClock.label(at: capture.capturedAt, since: callStartedAt ?? capture.capturedAt) ?? ""
            )
        }
    }
}

/// La puce R1 : le verre teinté rouge du kit (celui du bandeau de partage),
/// centrée sous l'en-tête, un petit anneau blanc puis la phrase. Une capture
/// ponctuelle passe au terme du kit, `CALL_SCREENSHOT_ALERT_TTL_MS`
/// (`packages/shared/types/call-capture.ts`) ; un enregistrement d'écran reste
/// tant qu'il dure. Elle se range avec les bannières (`CallChromeElement.captureAlert`).
/// Paramètres primitifs.
struct CallCaptureAlertCapsule: View, Equatable {
    let alert: CallCaptureAlert?
    let onDismiss: (String) -> Void

    nonisolated static let transientSeconds: Double = 5

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.alert == rhs.alert
    }

    var body: some View {
        if let alert {
            capsule(CallCaptureJournalCopy.alert(name: alert.displayName, kind: alert.kind))
                .transition(.opacity)
                .task(id: alert.id) {
                    UIAccessibility.post(notification: .announcement, argument: CallCaptureJournalCopy.alert(name: alert.displayName, kind: alert.kind))
                    guard alert.isTransient,
                          await cancellableSleep(for: .seconds(Self.transientSeconds)),
                          !Task.isCancelled else { return }
                    onDismiss(alert.id)
                }
        }
    }

    private func capsule(_ text: String) -> some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            Circle()
                .stroke(Color.white, lineWidth: MeeshyBorder.strong)
                .frame(width: 10, height: 10)
                .accessibilityHidden(true)
            Text(text)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Color.white)
                .lineLimit(2)
                .minimumScaleFactor(0.8)
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .frame(minHeight: 44)
        .meeshyGlass(in: Capsule(), tone: .theme, tint: MeeshyColors.error.opacity(MeeshyOpacity.medium))
        .modifier(CallTopBannerHeightReporter(banner: .capture))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(text)
    }
}
