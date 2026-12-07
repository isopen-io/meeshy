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

/// La place du champ de texte, dans le même espace global : un doigt qui y
/// commence sélectionne ou déplace le curseur, il ne réduit pas la barre (#22767).
struct ComposerFieldHoldFrameKey: PreferenceKey {
    static var defaultValue: CGRect? = nil
    static func reduce(value: inout CGRect?, nextValue: () -> CGRect?) {
        value = nextValue() ?? value
    }
}

/// Publie la place du champ (sa capsule entière, micro et (@) compris : le
/// micro garde son maintien, il est élu avant le champ).
struct ComposerFieldHoldFrame: ViewModifier {
    func body(content: Content) -> some View {
        content.background {
            GeometryReader { proxy in
                Color.clear.preference(key: ComposerFieldHoldFrameKey.self, value: proxy.frame(in: .global))
            }
        }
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
            .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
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
/// Elle joue la machine `RecordingGestureTrack` et relaie ses effets à la barre.
///
/// Son doigt se reconnaît au premier contact, ce qui éteint tout `.gesture`
/// ancêtre pour la séquence (les « swipes morts » de `StoryViewerView`) : le
/// glissé vers le bas de la barre, parti de la rangée, passe donc par elle,
/// et `ComposerRowDragRoute` décide qui prend le doigt.
struct ComposerRecordingHoldArea: ViewModifier {
    let isRecording: Bool
    /// La durée que le micro a vraiment enregistrée : relâcher n'envoie
    /// qu'au-delà du minimum.
    let recordedDuration: TimeInterval
    let onStart: () -> Void
    let onCancel: () -> Void
    let onSend: () -> Void
    let onSwipeChanged: (CGSize) -> Void
    let onSwipeEnded: (CGSize) -> Void
    /// Une sélection est posée dans le champ : aucun doigt ne réduit la barre.
    var fieldSelecting: Bool = false

    @State private var track = RecordingGestureTrack()
    @State private var route = ComposerRowDragRoute()
    @State private var micFrame: CGRect?
    @State private var fieldFrame: CGRect?
    @GestureState private var isTouching = false

    func body(content: Content) -> some View {
        content
            .environment(\.composerRecordingHold, track)
            .onPreferenceChange(ComposerMicHoldFrameKey.self) { micFrame = $0 }
            .onPreferenceChange(ComposerFieldHoldFrameKey.self) { fieldFrame = $0 }
            .simultaneousGesture(hold)
            .adaptiveOnChange(of: isTouching) { _, touching in
                guard !touching else { return }
                Task { @MainActor in
                    if route.interrupt() { onSwipeEnded(.zero) }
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
                let startsInField = ComposerSwipeDownLaw.fieldOwnsTouch(start: value.startLocation, field: fieldFrame,
                                                                        selecting: fieldSelecting)
                switch route.change(startsOnMic: startsOnMic, startsInField: startsInField, isRecording: isRecording,
                                    translation: value.translation) {
                case .hold:
                    play(track.isFingerDown ? track.drag(value.translation) : track.press())
                case .swipe(let translation):
                    onSwipeChanged(translation)
                case .none:
                    break
                }
            }
            .onEnded { value in
                switch route.end(translation: value.translation) {
                case .hold:
                    play(track.release(recorded: recordedDuration))
                case .swipe(let translation):
                    onSwipeEnded(translation)
                case .none:
                    break
                }
            }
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
