import SwiftUI
import MeeshyUI

/// La place du micro dans la rangée de la barre, relevée dans l'espace de la
/// zone de maintien : seul un appui qui y COMMENCE démarre une prise.
struct ComposerMicHoldFrameKey: PreferenceKey {
    static let space = "composer.recordingHold"
    static var defaultValue: CGRect? = nil
    static func reduce(value: inout CGRect?, nextValue: () -> CGRect?) {
        value = nextValue() ?? value
    }
}

private struct ComposerRecordingHoldKey: EnvironmentKey {
    static let defaultValue = RecordingGestureTrack()
}

extension EnvironmentValues {
    /// Le doigt sur le micro (#21961), lu par la plaque d'enregistrement.
    var composerRecordingHold: RecordingGestureTrack {
        get { self[ComposerRecordingHoldKey.self] }
        set { self[ComposerRecordingHoldKey.self] = newValue }
    }
}

/// **Le micro se maintient** (#21961) : il ne porte aucun geste lui-même, il
/// dit où il est. Le lecteur d'écran l'active comme un bouton et démarre une
/// prise mains libres, que la plaque envoie, garde ou annule.
struct ComposerMicHoldDoor: View {
    let tint: Color
    let onStart: () -> Void

    var body: some View {
        Image(systemName: "mic.fill")
            .font(.callout.weight(.medium))
            .foregroundColor(tint)
            .frame(width: QuickEmojiExpansion.micFloor, height: QuickEmojiExpansion.micFloor)
            .contentShape(Rectangle())
            .background {
                GeometryReader { proxy in
                    Color.clear.preference(key: ComposerMicHoldFrameKey.self,
                                           value: proxy.frame(in: .named(ComposerMicHoldFrameKey.space)))
                }
            }
            .accessibilityElement()
            .accessibilityLabel(String(localized: "composer.a11y.startRecording", defaultValue: "Enregistrer un message vocal", bundle: .main))
            .accessibilityHint(String(localized: "composer.a11y.startRecording.hint", defaultValue: "Maintenez pour enregistrer, relâchez pour envoyer", bundle: .main))
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { onStart() }
    }
}

/// **La zone de maintien** : posée sur le conteneur de la rangée, jamais sur
/// le micro. La plaque remplace la rangée dès que la prise démarre, et un
/// geste posé sur une vue retirée s'arrête sans jamais rendre son relâcher.
/// Elle joue la machine `RecordingGestureTrack` et relaie ses effets à la barre.
struct ComposerRecordingHoldArea: ViewModifier {
    let isRecording: Bool
    let onStart: () -> Void
    let onCancel: () -> Void
    let onSend: () -> Void

    @State private var track = RecordingGestureTrack()
    @State private var micFrame: CGRect?
    @GestureState private var isTouching = false

    func body(content: Content) -> some View {
        content
            .environment(\.composerRecordingHold, track)
            .onPreferenceChange(ComposerMicHoldFrameKey.self) { micFrame = $0 }
            .simultaneousGesture(hold)
            .adaptiveOnChange(of: isTouching) { _, touching in
                guard !touching else { return }
                Task { @MainActor in play(track.interrupt()) }
            }
            .adaptiveOnChange(of: isRecording) { _, recording in
                if !recording { track.recordingEnded() }
            }
            .coordinateSpace(name: ComposerMicHoldFrameKey.space)
    }

    private var hold: some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .named(ComposerMicHoldFrameKey.space))
            .updating($isTouching) { _, touching, _ in touching = true }
            .onChanged { value in
                guard track.isFingerDown else {
                    guard !isRecording, micFrame?.contains(value.startLocation) == true else { return }
                    play(track.press(at: value.time))
                    return
                }
                play(track.drag(value.translation))
            }
            .onEnded { value in play(track.release(at: value.time)) }
    }

    private func play(_ effect: RecordingGestureEffect?) {
        switch effect {
        case .start: onStart()
        case .cancel:
            onCancel()
            HapticFeedback.light()
        case .lock: HapticFeedback.light()
        case .send: onSend()
        case nil: break
        }
    }
}
