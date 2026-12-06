import SwiftUI
import MeeshyUI

// MARK: - Les mots du réglage (OPUS-2)

extension ComposerCaptureCopy {
    static var ambianceControl: String {
        String(localized: "composer.capture.ambiance.control", defaultValue: "Ambiance", bundle: .main)
    }

    static var ambianceTune: String {
        String(localized: "composer.capture.ambiance.tune", defaultValue: "Régler l'ambiance", bundle: .main)
    }

    static var ambianceIntensity: String {
        String(localized: "composer.capture.ambiance.intensity", defaultValue: "Intensité", bundle: .main)
    }

    static var ambianceWarmth: String {
        String(localized: "composer.capture.ambiance.warmth", defaultValue: "Chaleur", bundle: .main)
    }

    static var ambianceContrast: String {
        String(localized: "composer.capture.ambiance.contrast", defaultValue: "Contraste", bundle: .main)
    }

    static var ambiancePad: String {
        String(localized: "composer.capture.ambiance.pad", defaultValue: "Chaleur et contraste", bundle: .main)
    }

    static var ambianceReset: String {
        String(localized: "composer.capture.ambiance.reset", defaultValue: "Revenir au neutre", bundle: .main)
    }
}

// MARK: - Sa place dans le bas du viseur (#21475)

/// **Le réglage ne se pose jamais PAR-DESSUS** : il prend une place du bas. À la
/// capture, celle de la barre de zoom, au-dessus de la bande qui déclenche ; en
/// retouche, celle de la bande, dans la rangée de la famille. Fermé, ou pendant
/// une prise, ou bande fermée : il n'est nulle part.
nonisolated enum ComposerLookTuningPlacement: Equatable, Sendable {
    case hidden
    case inPlaceOfZoom
    case inPlaceOfBand

    static func placement(open: Bool, editing: Bool, recording: Bool, familyOpen: Bool) -> ComposerLookTuningPlacement {
        guard open, offersToggle(recording: recording, familyOpen: familyOpen) else { return .hidden }
        return editing ? .inPlaceOfBand : .inPlaceOfZoom
    }

    /// Le bouton vit au bout des puces de tri : bande ouverte, hors prise.
    static func offersToggle(recording: Bool, familyOpen: Bool) -> Bool {
        familyOpen && !recording
    }

    static func showsZoom(recording: Bool, placement: ComposerLookTuningPlacement) -> Bool {
        !recording && placement != .inPlaceOfZoom
    }
}

// MARK: - Le bouton qui ouvre le réglage

/// Au bout de la rangée des puces de tri, dans le flux : il ne flotte plus sur
/// l'image. Jaune quand le réglage est ouvert ou qu'il a changé quelque chose.
struct ComposerLookTuningToggle: View {
    let open: Bool
    let tuned: Bool
    let onToggle: () -> Void

    var body: some View {
        Button(action: onToggle) {
            Image(systemName: "slider.horizontal.3")
                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                .foregroundStyle(open || tuned ? Color.yellow : .white)
                .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                .background(Circle().fill(Color.black.opacity(open ? 0.7 : 0.4)))
                .contentShape(Circle())
        }
        .buttonStyle(ComposerBounceButtonStyle())
        .accessibilityLabel(ComposerCaptureCopy.ambianceTune)
        .accessibilityAddTraits(open ? .isSelected : [])
    }
}

// MARK: - Le réglage : la dose et le pavé

/// **La dose de l'ambiance et le pavé chaleur × contraste** (OPUS-2, doc 08 § R6).
/// Le look en direct suit chaque mouvement : le viseur EST l'aperçu du réglage,
/// et l'en-tête dit, en direct, l'ambiance et sa dose. **Un fond PLEIN** (#18639),
/// et une hauteur fixe qui tient à la place de la bande (#21475).
struct ComposerLookTuningPanel: View {
    let look: ComposerPhotoLook
    let onChange: (ComposerLookTuning) -> Void

    static let padSide: CGFloat = 96
    static let backdropOpacity: Double = 0.94
    static var height: CGFloat { padSide + 2 * MeeshySpacing.sm }

    /// « Doré · 60 % » ; le nom seul quand l'ambiance ne se dose pas.
    static func readout(_ look: ComposerPhotoLook) -> String {
        let nom = CallEffectsCopy.presetName(look.filter)
        guard ComposerPhotoLookRule.grades(look.filter) else { return nom }
        return nom + " · " + look.tuning.intensity.formatted(.percent.precision(.fractionLength(0)))
    }

    var body: some View {
        HStack(alignment: .center, spacing: MeeshySpacing.md) {
            ComposerLookTuningPad(tuning: look.tuning) { chaleur, contraste in
                onChange(look.tuning.with(warmth: chaleur, contrast: contraste))
            }
            .frame(width: Self.padSide, height: Self.padSide)
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: MeeshySpacing.xs) {
                    Text(Self.readout(look))
                        .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .monospacedDigit()
                        .accessibilityHidden(true)
                    Spacer(minLength: 0)
                    if look.tuning != .neutral { reset }
                }
                .frame(height: MeeshyControlSize.tapTarget)
                ForEach(ComposerLookTuningSliders.rows(for: look), id: \.self) { curseur in
                    switch curseur {
                    case .intensity: intensitySlider
                    case .smoothing: ComposerSkinSmoothingRow()
                    }
                }
            }
            .frame(maxWidth: 200, alignment: .leading)
        }
        .padding(MeeshySpacing.sm)
        .frame(height: Self.height)
        .background(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)
            .fill(Color.black.opacity(Self.backdropOpacity)))
        .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)
            .strokeBorder(Color.white.opacity(0.15), lineWidth: 1))
        .environment(\.colorScheme, .dark)
    }

    private var intensitySlider: some View {
        Slider(value: Binding(get: { look.tuning.intensity },
                              set: { onChange(look.tuning.with(intensity: $0)) }),
               in: 0...1)
            .tint(.white)
            .frame(height: ComposerLookTuningSliders.height)
            .accessibilityLabel(ComposerCaptureCopy.ambianceIntensity)
            .accessibilityValue(look.tuning.intensity.formatted(.percent.precision(.fractionLength(0))))
    }

    private var reset: some View {
        Button {
            HapticFeedback.light()
            onChange(.neutral)
        } label: {
            Image(systemName: "arrow.counterclockwise")
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(ComposerBounceButtonStyle())
        .accessibilityLabel(ComposerCaptureCopy.ambianceReset)
    }
}

/// **Le pavé** : vers la droite, plus chaud ; vers le haut, plus contrasté. Le
/// centre est neutre, et le doigt y revient sans viser (`deadZone`). VoiceOver le
/// lit comme deux curseurs.
struct ComposerLookTuningPad: View {
    let tuning: ComposerLookTuning
    let onChange: (Double, Double) -> Void

    var body: some View {
        GeometryReader { proxy in
            let taille = proxy.size
            ZStack {
                RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous)
                    .fill(LinearGradient(colors: [Color.cyan.opacity(0.45), Color.orange.opacity(0.45)],
                                         startPoint: .leading, endPoint: .trailing))
                RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous)
                    .strokeBorder(Color.white.opacity(0.5), lineWidth: 1)
                Path { trace in
                    trace.move(to: CGPoint(x: taille.width / 2, y: 0))
                    trace.addLine(to: CGPoint(x: taille.width / 2, y: taille.height))
                    trace.move(to: CGPoint(x: 0, y: taille.height / 2))
                    trace.addLine(to: CGPoint(x: taille.width, y: taille.height / 2))
                }
                .stroke(Color.white.opacity(0.3), lineWidth: 1)
                Circle()
                    .fill(Color.white)
                    .frame(width: 14, height: 14)
                    .shadow(color: .black.opacity(0.5), radius: 2)
                    .position(ComposerLookTuningRule.point(warmth: tuning.warmth, contrast: tuning.contrast,
                                                           in: taille))
            }
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0).onChanged { glisse in
                let reglage = ComposerLookTuningRule.values(at: glisse.location, in: taille)
                onChange(reglage.warmth, reglage.contrast)
            })
        }
        .accessibilityRepresentation {
            VStack {
                Slider(value: Binding(get: { tuning.warmth }, set: { onChange($0, tuning.contrast) }),
                       in: -1...1, step: ComposerLookTuningRule.accessibilityStep) {
                    Text(ComposerCaptureCopy.ambianceWarmth)
                }
                Slider(value: Binding(get: { tuning.contrast }, set: { onChange(tuning.warmth, $0) }),
                       in: -1...1, step: ComposerLookTuningRule.accessibilityStep) {
                    Text(ComposerCaptureCopy.ambianceContrast)
                }
            }
            .accessibilityLabel(ComposerCaptureCopy.ambiancePad)
        }
    }
}

// MARK: - Le bouton Camera Control suit le look (OPUS-9)

/// **Le sélecteur « Ambiance » du bouton latéral, relié à la session** : il
/// montre l'ambiance du look, et son choix rejoint le look comme un choix de la
/// bande — seulement quand la bande choisirait ; sinon il revient en place.
enum ComposerCameraAmbiance {

    static func follow(_ ambiance: VideoFilterPreset, session: ComposerCaptureSession) {
        session.camera.ambianceLink.connect(title: ComposerCaptureCopy.ambianceControl,
                                            titles: CameraSystemControlsRule.ambiances.map(CallEffectsCopy.presetName)) {
            [weak session] preset in
            guard let session else { return }
            pick(preset, session: session)
        }
        session.camera.ambianceLink.show(ambiance)
    }

    static func pick(_ preset: VideoFilterPreset, session: ComposerCaptureSession) {
        guard let look = picked(preset, look: session.look, context: session.gestureContext) else {
            return session.camera.ambianceLink.show(session.look.filter)
        }
        session.look = look
    }

    /// Le look qu'un choix du bouton donne ; `nil` quand la bande ne choisirait
    /// pas (pendant une prise, segments en attente).
    static func picked(_ preset: VideoFilterPreset, look: ComposerPhotoLook,
                       context: ComposerCaptureGestureContext) -> ComposerPhotoLook? {
        guard ComposerCaptureGesture.action(zone: .otherThumbnail, gesture: .tap, context: context) == .select else {
            return nil
        }
        return ComposerLookStripRule.look(of: .filter(preset), combinedWith: look)
    }
}

/// Relie le bouton latéral au look tant que la bande est à l'écran.
struct ComposerCameraAmbianceFollow: ViewModifier {
    @ObservedObject var session: ComposerCaptureSession

    func body(content: Content) -> some View {
        content.adaptiveOnChange(of: session.look.filter, initial: true) { _, ambiance in
            ComposerCameraAmbiance.follow(ambiance, session: session)
        }
    }
}
