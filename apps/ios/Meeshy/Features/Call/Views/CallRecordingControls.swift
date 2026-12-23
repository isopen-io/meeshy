import SwiftUI
import MeeshySDK
import MeeshyUI

// #8064 — ce que l'écran d'appel montre d'un enregistrement : la question
// posée à ceux qui doivent consentir, l'indicateur PERSISTANT « Enregistrement
// en cours » (chez tous, pas seulement chez l'enregistreur), et le mot de fin.
// Hors de `CallView.swift`, qui est hors budget de taille.

enum CallRecordingCopy {
    static var caption: String {
        String(localized: "call.recording.caption", defaultValue: "Enregistrer", bundle: .main)
    }

    static func label(isActive: Bool) -> String {
        isActive
            ? String(localized: "call.recording.stop", defaultValue: "Arrêter l’enregistrement", bundle: .main)
            : String(localized: "call.recording.start", defaultValue: "Enregistrer l’appel", bundle: .main)
    }

    static var hint: String {
        String(localized: "call.recording.hint", defaultValue: "Demande l’accord de chaque participant avant d’enregistrer", bundle: .main)
    }

    static var active: String {
        String(localized: "call.recording.active", defaultValue: "Enregistrement en cours", bundle: .main)
    }

    static var waiting: String {
        String(localized: "call.recording.waiting", defaultValue: "En attente de l’accord de tous…", bundle: .main)
    }

    static var someone: String {
        String(localized: "call.recording.someone", defaultValue: "Un participant", bundle: .main)
    }

    static func ask(name: String, kind: CallRecordingKind = .audio) -> String {
        let who = name.isEmpty ? someone : name
        let format = kind == .video
            ? String(localized: "call.recording.ask.video", defaultValue: "%@ veut enregistrer l’appel en vidéo", bundle: .main)
            : String(localized: "call.recording.ask", defaultValue: "%@ veut enregistrer l’appel", bundle: .main)
        return String(format: format, who)
    }

    /// #8437 — les deux choix du bouton Enregistrer.
    static func kindLabel(_ kind: CallRecordingKind) -> String {
        kind == .video
            ? String(localized: "call.recording.kind.video", defaultValue: "Vidéo", bundle: .main)
            : String(localized: "call.recording.kind.audio", defaultValue: "Audio", bundle: .main)
    }

    /// G3.2 — ce que l'option dit avant les deux choix.
    static var consent: String {
        String(localized: "call.recording.consent", defaultValue: "Tout le monde doit accepter. L’enregistrement s’arrête si quelqu’un rejoint.", bundle: .main)
    }

    /// #12963 — à la place des deux choix quand le serveur ne doit rien entendre de cette conversation.
    static var endToEnd: String {
        String(localized: "call.recording.refused.e2ee", defaultValue: "Enregistrement indisponible : cette conversation est chiffrée de bout en bout, ou son chiffrement n’a pas pu être vérifié", bundle: .main)
    }

    static var kindHint: String {
        String(localized: "call.recording.kind.hint", defaultValue: "Choisissez ce qui sera enregistré ; chaque participant doit ensuite accepter", bundle: .main)
    }

    static var accept: String {
        String(localized: "call.recording.accept", defaultValue: "Accepter", bundle: .main)
    }

    static var refuse: String {
        String(localized: "call.recording.refuse", defaultValue: "Refuser", bundle: .main)
    }

    /// R3.3 — le mot du bouton blanc de la capsule (le libellé accessible garde la phrase entière).
    static var stopWord: String {
        String(localized: "call.recording.stop.word", defaultValue: "Arrêter", bundle: .main)
    }

    static var cancel: String {
        String(localized: "call.recording.cancel", defaultValue: "Annuler", bundle: .main)
    }

    static var close: String {
        String(localized: "call.recording.close", defaultValue: "Fermer", bundle: .main)
    }

    static func notice(_ notice: CallRecordingNotice) -> String {
        switch notice {
        case .stopped(let reason, _):
            switch reason {
            case "refused":
                return String(localized: "call.recording.stopped.refused", defaultValue: "Enregistrement refusé", bundle: .main)
            case "timeout":
                return String(localized: "call.recording.stopped.timeout", defaultValue: "Tout le monde n’a pas répondu : pas d’enregistrement", bundle: .main)
            case "participant-joined":
                return String(localized: "call.recording.stopped.joined", defaultValue: "Quelqu’un a rejoint l’appel : enregistrement arrêté", bundle: .main)
            default:
                return String(localized: "call.recording.stopped.other", defaultValue: "Enregistrement arrêté", bundle: .main)
            }
        case .unavailable(code: CallRecordingRefusal.endToEndCode):
            return endToEnd
        case .unavailable:
            return String(localized: "call.recording.unavailable", defaultValue: "Enregistrement impossible pour le moment", bundle: .main)
        case .saved:
            return String(localized: "call.recording.saved", defaultValue: "L’enregistrement a été ajouté à la conversation", bundle: .main)
        case .saveFailed:
            return String(localized: "call.recording.saveFailed", defaultValue: "L’enregistrement n’a pas pu être ajouté", bundle: .main)
        }
    }

    static var bubbleLabel: String {
        String(localized: "bubble.call.recording.label", defaultValue: "Enregistrement de l’appel", bundle: .main)
    }
}

/// G3.2 · #24255 — un choix de l'option Enregistrer : une puce de verre à la taille du bouton Journal, qui lance aussitôt la demande.
struct CallRecordingChoiceChip: View {
    let title: String
    let hint: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Color.white)
                .lineLimit(1)
                .padding(.horizontal, MeeshySpacing.md)
                .frame(height: CallJournalButtonMetrics.visualHeight)
                .callChipGlass(isActive: false, tint: .white)
                .padding(.vertical, CallJournalButtonMetrics.touchOutset)
                .contentShape(Rectangle())
        }
        .buttonStyle(CallPressButtonStyle(glassPressesItself: true))
        .accessibilityLabel(title)
        .accessibilityHint(hint)
    }
}

/// G3.2 — l'option Enregistrer, DANS la pilule : le titre centré, la phrase d'accord,
/// puis deux puces larges Audio | Vidéo qui lancent aussitôt la demande.
struct CallRecordingPanel: View {
    let isRefused: Bool
    let verifyRegime: () -> Task<Void, Never>?
    let onBack: () -> Void
    let onClose: () -> Void
    let onChoose: (CallRecordingKind) -> Void

    private var kindChips: [AsyncRenderRow<CallRecordingKind, CallRecordingChoiceChip>] {
        [CallRecordingKind.audio, .video].map { kind in
            AsyncRenderRow(id: kind, content: CallRecordingChoiceChip(title: CallRecordingCopy.kindLabel(kind), hint: CallRecordingCopy.kindHint) {
                onChoose(kind)
            })
        }
    }

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            CallPanelHeader(title: CallRecordingCopy.label(isActive: false), onBack: onBack, onClose: onClose)
            Text(isRefused ? CallRecordingCopy.endToEnd : CallRecordingCopy.consent)
                .font(.footnote)
                .foregroundStyle(MeeshyColors.mediaChromeSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, MeeshySpacing.lg)
            if !isRefused {
                AdaptiveGlassContainer(spacing: CallControlGlassMetrics.containerSpacing) {
                    HStack(spacing: MeeshySpacing.sm) {
                        ForEach(kindChips, content: asyncRenderRowContent)
                    }
                }
                .padding(.horizontal, MeeshySpacing.lg)
                .padding(.bottom, MeeshySpacing.sm)
            }
        }
        .task { await verifyRegime()?.value }
    }
}

/// #17790 — ce que le bandeau d'enregistrement montre en haut : la capsule durable (attente ou
/// enregistrement en cours), ou rien. #24194 — la question d'accord et les avis de fin vivent dans
/// LA PLAQUE de la barre du bas (`CallRecordingPlaques`).
enum CallRecordingBannerStage: Equatable, Sendable {
    case none
    case status

    static func of(phase: CallRecordingPhase) -> CallRecordingBannerStage {
        phase.showsTopCapsule ? .status : .none
    }
}

extension CallRecordingPhase {
    /// #24194 · #24255 — la capsule du haut ne dit que l'enregistrement en cours : la question et l'attente vivent
    /// dans la plaque.
    var showsTopCapsule: Bool {
        if case .recording = self { return true }
        return false
    }
}

/// #24194 — la demande d'enregistrement et ses suites, dans LA PLAQUE de la barre du bas.
enum CallRecordingPlaques {
    static let consentId = "recording.consent"
    static let noticeId = "recording.notice"
    static let waitingId = "recording.waiting"

    /// #24255 — l'attente de l'accord de tous, chez qui n'a plus à répondre : une plaque qu'on ne peut qu'annuler.
    static func waiting(phase: CallRecordingPhase) -> CallPlaque? {
        switch phase {
        case .asking, .pending(_, _, _, _, false):
            return CallPlaque(id: waitingId, text: CallRecordingCopy.waiting, symbol: "record.circle", kind: .waiting(cancel: CallRecordingCopy.cancel))
        case .idle, .pending, .recording:
            return nil
        }
    }

    static func consent(phase: CallRecordingPhase, kind: CallRecordingKind, requesterName: String) -> CallPlaque? {
        guard case .pending(_, _, _, _, true) = phase else { return nil }
        return CallPlaque(
            id: consentId,
            text: CallRecordingCopy.ask(name: requesterName, kind: kind),
            symbol: "record.circle",
            kind: .request(accept: CallRecordingCopy.accept, decline: CallRecordingCopy.refuse)
        )
    }

    static func notice(_ notice: CallRecordingNotice) -> CallPlaque {
        CallPlaque(id: noticeId, text: CallRecordingCopy.notice(notice), symbol: "record.circle", kind: .announcement)
    }
}

/// #24194 — pose la question d'accord dans la plaque tant qu'elle se pose, l'en retire quand elle ne se pose
/// plus (réponse, arrêt, fin d'appel : sans réponse rien ne s'enregistre), et y fait passer chaque avis une
/// fois avant que le contrôleur ne l'oublie.
struct CallRecordingPlaqueBridge: ViewModifier {
    let consent: CallPlaque?
    let waiting: CallPlaque?
    let notice: CallRecordingNotice?
    let controls: CallControlsController
    let onAnswer: (Bool) -> Void
    let onNoticeShown: () -> Void
    let onCancel: () -> Void

    func body(content: Content) -> some View {
        content
            .adaptiveOnChange(of: waiting, initial: true) { _, plaque in
                guard let plaque else { return controls.dismissPlaque(id: CallRecordingPlaques.waitingId) }
                controls.post(plaque) { _ in onCancel() }
            }
            .adaptiveOnChange(of: consent, initial: true) { _, plaque in
                guard let plaque else { return controls.dismissPlaque(id: CallRecordingPlaques.consentId) }
                controls.post(plaque, onAnswer: onAnswer)
            }
            .adaptiveOnChange(of: notice, initial: true) { _, notice in
                guard let notice else { return }
                controls.post(CallRecordingPlaques.notice(notice))
                onNoticeShown()
            }
    }
}

/// La capsule d'enregistrement de l'écran d'appel. Paramètres primitifs : elle
/// ne se réévalue que si l'un d'eux change.
struct CallRecordingOverlay: View, Equatable {
    let phase: CallRecordingPhase
    let onStop: () -> Void
    var showsStatus = true
    var topInset: CGFloat = 0

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.phase == rhs.phase && lhs.showsStatus == rhs.showsStatus && lhs.topInset == rhs.topInset
    }

    private var stage: CallRecordingBannerStage { .of(phase: phase) }

    private var presence: AnyTransition {
        reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity)
    }

    /// #17791 (R3.10) — la couche rend sa hauteur réelle : ma vignette descend sous elle, jamais à côté.
    var body: some View {
        content
            .animation(CallChromeStow.animation(reduceMotion: reduceMotion), value: stage)
            .modifier(CallTopBannerHeightReporter(banner: .recording))
    }

    @ViewBuilder
    private var content: some View {
        switch phase {
        case .idle, .asking, .pending:
            EmptyView()
        case .recording:
            stowable(statusPill(isRecording: phase.isRecording))
                .animation(CallChromeStow.animation(reduceMotion: reduceMotion), value: phase.isRecording)
                .transition(presence)
        }
    }

    /// R3.6 — la capsule monte avec l'en-tête et revient avec lui, comme le bandeau de partage.
    private func stowable<V: View>(_ capsule: V) -> some View {
        capsule
            .modifier(CallEdgeStow(edge: .top, margin: topInset, isVisible: showsStatus, reduceMotion: reduceMotion))
            .callChromeVisibility(showsStatus)
    }

    /// L'attente puis l'enregistrement : la même capsule, dont seuls les mots changent.
    private func statusPill(isRecording: Bool) -> some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            recordingDot
            Text(isRecording ? CallRecordingCopy.active : CallRecordingCopy.waiting)
                .font(.footnote.weight(.medium))
                .foregroundStyle(Color.white)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            stopButton(
                word: isRecording ? CallRecordingCopy.stopWord : CallRecordingCopy.cancel,
                label: isRecording ? CallRecordingCopy.label(isActive: true) : CallRecordingCopy.cancel
            )
        }
        .padding(.leading, MeeshySpacing.mdPlus)
        .padding(.trailing, MeeshySpacing.xs)
        .modifier(CallBannerGlass(shape: Capsule()))
        .accessibilityElement(children: .contain)
    }

    /// R3.3 — « Arrêter » : le bouton « Arrêter » de l'appel, dans sa variante
    /// dessinée à 32 pt ; la cible reste de 44 pt (#25705).
    private func stopButton(word: String, label: String) -> some View {
        CallStopButton(caption: word, accessibilityLabel: label, size: .compact, stop: onStop)
    }

    private var recordingDot: some View {
        CallRecordingDot()
    }
}

/// #25705 — le point rouge d'un enregistrement en cours : UN dessin, pour la plaque d'enregistrement
/// de l'appel comme pour le chrono du mode caméra. Muet : les mots qui l'accompagnent disent l'état.
struct CallRecordingDot: View {
    var diameter: CGFloat = 10

    var body: some View {
        Circle()
            .fill(MeeshyColors.error)
            .frame(width: diameter, height: diameter)
            .accessibilityHidden(true)
    }
}

/// La piste d'un appel enregistré, sous la bulle de l'appel : le lecteur audio
/// commun des messages, rien de plus.
struct CallRecordingPlayback: View {
    let recording: BubbleContent.CallRecording
    let accentHex: String

    var body: some View {
        media
            .frame(maxWidth: 280)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(CallRecordingCopy.bubbleLabel)
    }

    @ViewBuilder
    private var media: some View {
        if recording.isVideo {
            VideoAvailabilityResolver(attachment: recording.attachment) { availability, onDownload in
                MeeshyVideoPlayer(
                    attachment: recording.attachment,
                    style: .inline,
                    controls: .inlineMinimal,
                    accentColor: accentHex,
                    frame: .bubble,
                    availability: availability,
                    onDownload: onDownload
                )
            }
        } else {
            AudioPlayerView(
                attachment: recording.attachment,
                context: .messageBubble,
                showsProgressText: false,
                accentColor: accentHex
            )
        }
    }
}
