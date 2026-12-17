import SwiftUI
import MeeshySDK
import MeeshyUI

// L'aperçu avant décroché à l'écran (#8480). Trois pièces qui observent le
// coordinateur elles-mêmes : l'écran de sonnerie ne se redessine pas à chaque
// changement du lien d'aperçu, seules elles le font.

/// Chez l'appelé : la vidéo de l'appelant, derrière la sonnerie.
struct CallPreviewBackdrop: View {
    @ObservedObject var preview: CallPreviewCoordinator

    var body: some View {
        ZStack {
            if let track = preview.previewVideoTrack {
                ZStack {
                    CallVideoView(track: track, contentMode: .scaleAspectFill)
                    Color.black.opacity(MeeshyOpacity.medium)
                }
                .ignoresSafeArea()
                .accessibilityHidden(true)
                .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.3), value: preview.previewVideoTrack != nil)
    }
}

/// Chez l'appelé : le disque de l'appelant s'efface dès que sa vidéo joue
/// derrière la sonnerie — son visage le remplace (vue P17).
struct CallPreviewCallerDisc<Disc: View>: View {
    @ObservedObject var preview: CallPreviewCoordinator
    @ViewBuilder let disc: () -> Disc

    var body: some View {
        let playsVideo = preview.previewVideoTrack != nil
        ZStack {
            if IncomingCallChoices.showsCallerDisc(previewPlaysVideo: playsVideo) {
                disc()
                    .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.3), value: playsVideo)
    }
}

/// Chez l'appelé : entendre l'appelant avant de décrocher. Proposé dès que
/// l'appel 1:1 sonne (#8627) : une puce de verre (P17.2), teintée
/// tant que le son est coupé ; le choix s'applique dès que l'appelant arrive.
struct CallPreviewSoundButton: View {
    /// `chip` : la puce de l'écran de sonnerie (P17.2) ; `glyph` : le rond discret de la
    /// bannière (#24156), qui dit le même choix sans prendre la place du nom.
    enum Style { case chip, glyph }

    @ObservedObject var preview: CallPreviewCoordinator
    var style: Style = .chip

    var body: some View {
        ZStack {
            if preview.offersSound {
                switch style {
                case .chip: chip
                case .glyph: glyph
                }
            }
        }
        .animation(.easeInOut(duration: 0.25), value: preview.offersSound)
    }

    private var label: String {
        preview.isPreviewAudible
            ? String(localized: "call.preview.sound.off", defaultValue: "Couper le son", bundle: .main)
            : String(localized: "call.preview.sound.on", defaultValue: "Activer le son", bundle: .main)
    }

    private var hint: String {
        String(localized: "call.preview.sound.hint", defaultValue: "Écoute l'appelant avant de décrocher", bundle: .main)
    }

    private var symbol: String { preview.isPreviewAudible ? "speaker.wave.2.fill" : "speaker.slash.fill" }

    private var glyph: some View {
        CallPillButton(
            symbol: symbol,
            kind: preview.isPreviewAudible ? .active : .normal,
            label: label,
            hint: hint,
            toggleState: preview.isPreviewAudible,
            diameter: 32
        ) { preview.toggleSound() }
        .transition(.opacity)
    }

    private var chip: some View {
        let audible = preview.isPreviewAudible
        return Button {
            preview.toggleSound()
        } label: {
            Label(label, systemImage: symbol)
                .font(.body.weight(.semibold))
                .foregroundStyle(Color.white)
                .padding(.horizontal, MeeshySpacing.xxl)
                .frame(minHeight: 50)
                .adaptiveLiquidGlass(in: Capsule(),
                                     tint: audible ? nil : Color.white.opacity(MeeshyOpacity.light),
                                     interactive: true)
        }
        .pressable()
        .accessibilityHint(hint)
        .accessibilityAddTraits(audible ? .isSelected : [])
        .transition(.opacity)
    }
}

/// Chez l'appelant : ce que l'appelé reçoit VRAIMENT avant de décrocher
/// (#8795) — « vous voit » dès que la caméra de l'aperçu l'atteint, « vous
/// entend » seulement quand il a lui-même activé le son.
struct CallPreviewSeenLabel: View {
    @ObservedObject var preview: CallPreviewCoordinator
    let peerName: String

    var body: some View {
        let exposure = preview.calleeExposure
        ZStack {
            if let text = Self.text(peerName: peerName, exposure: exposure) {
                Label(text, systemImage: exposure == .seen ? "eye.fill" : "ear.fill")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(MeeshyColors.mediaChromeSecondary)
                    .padding(.horizontal, MeeshySpacing.md)
                    .padding(.vertical, MeeshySpacing.xsPlus)
                    .adaptiveGlass(in: Capsule())
                    .accessibilityElement(children: .combine)
                    .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.25), value: exposure)
    }

    static func text(peerName: String, exposure: CallPreviewExposure) -> String? {
        switch exposure {
        case .nothing:
            return nil
        case .seen:
            return String(format: String(localized: "call.preview.seenBy", defaultValue: "%@ vous voit avant de décrocher", bundle: .main), peerName)
        case .heard:
            return String(format: String(localized: "call.preview.heardBy", defaultValue: "%@ vous entend avant de décrocher", bundle: .main), peerName)
        case .seenAndHeard:
            return String(format: String(localized: "call.preview.heardAndSeenBy", defaultValue: "%@ vous entend et vous voit avant de décrocher", bundle: .main), peerName)
        }
    }
}

/// Chez l'appelant, à côté des filtres : ce que l'appelé reçoit avant de
/// décrocher (#8795). Micro coupé et caméra activée pour un contact jamais
/// appelé ; le choix est retenu pour CE contact.
struct CallPreviewOutgoingControls: View {
    @ObservedObject var preview: CallPreviewCoordinator
    let peerName: String
    let isVideoCall: Bool

    var body: some View {
        if preview.offersOutgoingControls {
            let consent = preview.outgoingConsent
            toggle(
                isOn: consent.sendsAudio,
                on: "mic.fill",
                off: "mic.slash.fill",
                caption: String(localized: "call.control.mute.caption", defaultValue: "Micro", bundle: .main),
                label: String(localized: "call.preview.mic.a11y", defaultValue: "Micro avant le décroché", bundle: .main),
                hint: String(format: String(localized: "call.preview.mic.hint", defaultValue: "Décide si %@ vous entend avant de décrocher", bundle: .main), peerName),
                action: preview.togglePreviewAudio
            )
            if isVideoCall {
                toggle(
                    isOn: consent.sendsVideo,
                    on: "video.fill",
                    off: "video.slash.fill",
                    caption: String(localized: "call.control.camera.caption", defaultValue: "Caméra", bundle: .main),
                    label: String(localized: "call.preview.camera.a11y", defaultValue: "Caméra avant le décroché", bundle: .main),
                    hint: String(format: String(localized: "call.preview.camera.hint", defaultValue: "Décide si %@ vous voit avant de décrocher", bundle: .main), peerName),
                    action: preview.togglePreviewVideo
                )
            }
        }
    }

    private func toggle(
        isOn: Bool,
        on: String,
        off: String,
        caption: String,
        label: String,
        hint: String,
        action: @escaping () -> Void
    ) -> some View {
        Button {
            HapticFeedback.light()
            action()
        } label: {
            VStack(spacing: MeeshySpacing.xsPlus) {
                Image(systemName: isOn ? on : off)
                    // Le glyphe suit Dynamic Type, borné pour tenir dans son
                    // cercle de 64 pt (règle du 264i : aucune taille figée neuve).
                    .font(MeeshyFont.relative(MeeshyFont.titleSize, weight: .medium))
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    .foregroundStyle(isOn ? MeeshyColors.indigo500 : Color.white.opacity(MeeshyOpacity.intense))
                    .callControlGlass(diameter: CallRingingButtonMetrics.diameter, isActive: isOn, tint: MeeshyColors.indigo500)

                Text(caption)
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(MeeshyColors.mediaChromeTertiary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
            .frame(width: CallRingingButtonMetrics.column)
        }
        .buttonStyle(CallPressButtonStyle())
        .accessibilityLabel(label)
        .accessibilityHint(hint)
        .toggleStateAccessibility(isToggle: true, isActive: isOn)
    }
}
