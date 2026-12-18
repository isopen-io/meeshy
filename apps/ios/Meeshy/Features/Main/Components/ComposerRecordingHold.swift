import SwiftUI
import MeeshyUI

/// La place du micro à l'écran : seul un appui qui y COMMENCE démarre une
/// prise. Mesurée dans l'espace GLOBAL, comme le doigt : la plaque qui remplace
/// la rangée est plus haute qu'elle, et un espace local qui grandit vers le
/// haut sous le doigt mangerait la translation du verrou.
struct ComposerMicHoldFrameKey: PreferenceKey {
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
            .frame(width: ComposerBarMetrics.fieldDoorWidth, height: ComposerBarMetrics.controlSide)
            .contentShape(Rectangle())
            .background {
                GeometryReader { proxy in
                    Color.clear.preference(key: ComposerMicHoldFrameKey.self,
                                           value: proxy.frame(in: .global))
                }
            }
            .accessibilityElement()
            .accessibilityLabel(String(localized: "composer.a11y.startRecording", defaultValue: "Enregistrer un message vocal", bundle: .main))
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { onStart() }
    }
}

/// **La zone de maintien** : posée sur le conteneur de la rangée, jamais sur
/// le micro. La plaque remplace la rangée dès que la prise démarre, et un
/// geste posé sur une vue retirée s'arrête sans jamais rendre son relâcher.
/// Elle joue la machine `RecordingGestureTrack` et relaie ses effets à la barre ;
/// pendant le maintien, `ComposerHoldCapsuleMorph` lit la même machine et pose
/// la longue capsule sur la rangée (#24624).
///
/// `ComposerRowDragRoute` décide qui prend le doigt : le micro seul.
struct ComposerRecordingHoldArea: ViewModifier {
    let isRecording: Bool
    /// La durée que le micro a vraiment enregistrée : relâcher n'envoie
    /// qu'au-delà du minimum.
    let recordedDuration: TimeInterval
    let onStart: () -> Void
    let onCancel: () -> Void
    let onSend: () -> Void

    @State private var track = RecordingGestureTrack()
    @State private var route = ComposerRowDragRoute()
    @State private var micFrame: CGRect?
    /// L'étendue de la rangée à l'écran : son bord droit fixe le seuil d'annulation (#24624).
    @State private var rowFrame: CGRect = .zero
    @GestureState private var isTouching = false

    func body(content: Content) -> some View {
        content
            .environment(\.composerRecordingHold, track)
            .onPreferenceChange(ComposerMicHoldFrameKey.self) { micFrame = $0 }
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { rowFrame = $0 }
            .simultaneousGesture(hold)
            .adaptiveOnChange(of: isTouching) { _, touching in
                guard !touching else { return }
                Task { @MainActor in
                    route = ComposerRowDragRoute()
                    play(track.interrupt())
                }
            }
            .adaptiveOnChange(of: isRecording) { _, recording in
                if !recording { track.recordingEnded() }
            }
    }

    private var hold: some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .global)
            .updating($isTouching) { _, touching, _ in touching = true }
            .onChanged { value in
                let startsOnMic = micFrame?.contains(value.startLocation) == true
                guard route.change(startsOnMic: startsOnMic, isRecording: isRecording) == .hold else { return }
                play(track.isFingerDown ? track.drag(value.translation) : track.press(at: value.startLocation.x, rowSpan: rowSpan))
            }
            .onEnded { _ in
                guard route.end() == .hold else { return }
                play(track.release(recorded: recordedDuration))
            }
    }

    private var rowSpan: ClosedRange<CGFloat> {
        rowFrame.minX...max(rowFrame.minX, rowFrame.maxX)
    }

    /// Une haptique, une seule, au franchissement du bord d'annulation : glisser vers lui ne vibre pas.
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
