import SwiftUI

/// **Le contrôle média du kit (#25407, règle 9)** : le bouton d'un média porte
/// SON état — « ↓ 2,4 Mo » à télécharger, l'anneau pendant le téléchargement,
/// ▶ / ⏸ une fois sur l'appareil, ↻ après un échec. Un seul visage est monté
/// à la fois (`MeeshyMediaTransferRule`) ; celui qui ne sert plus est démonté,
/// et le suivant entre par le jeton `.rise`.
///
/// Atome du kit : il ne connaît ni réseau ni cache. L'hôte passe l'état, la
/// légende déjà traduite (taille, durée) et les gestes.
public struct MeeshyMediaTransferControl: View {
    private let state: MeeshyMediaTransferState
    private let isPlayable: Bool
    private let isPlaying: Bool
    private let caption: String?
    private let size: MeeshyGlassButtonSize
    private let tone: MeeshyGlassTone?
    private let tint: Color?
    private let onDownload: () -> Void
    private let onPlay: () -> Void
    private let onRetry: () -> Void
    private let onCancel: (() -> Void)?

    public init(state: MeeshyMediaTransferState,
                isPlayable: Bool,
                isPlaying: Bool = false,
                caption: String? = nil,
                size: MeeshyGlassButtonSize = .s36,
                tone: MeeshyGlassTone? = nil,
                tint: Color? = nil,
                onDownload: @escaping () -> Void = {},
                onPlay: @escaping () -> Void = {},
                onRetry: @escaping () -> Void = {},
                onCancel: (() -> Void)? = nil) {
        self.state = state
        self.isPlayable = isPlayable
        self.isPlaying = isPlaying
        self.caption = caption
        self.size = size
        self.tone = tone
        self.tint = tint
        self.onDownload = onDownload
        self.onPlay = onPlay
        self.onRetry = onRetry
        self.onCancel = onCancel
    }

    private var face: MeeshyMediaTransferFace? {
        MeeshyMediaTransferRule.face(for: state, isPlayable: isPlayable, isPlaying: isPlaying, caption: caption)
    }

    public var body: some View {
        ZStack {
            if let face {
                control(face)
                    .id(MeeshyMediaTransferRule.action(for: face))
                    .meeshyPopTransition(scale: 0.8)
            }
        }
        .meeshyMotion(.rise, value: face)
    }

    @ViewBuilder
    private func control(_ face: MeeshyMediaTransferFace) -> some View {
        let action = MeeshyMediaTransferRule.action(for: face)
        if action == .cancel && onCancel == nil {
            label(face)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(MeeshyMediaTransferWords.name(of: face))
                .accessibilityValue(MeeshyMediaTransferWords.value(of: face))
        } else {
            Button { perform(action) } label: { label(face) }
                .buttonStyle(MeeshyGlassPressStyle())
                .meeshyTouchMargin(horizontal: horizontalTouchMargin(face), vertical: touchMargin)
                .accessibilityLabel(MeeshyMediaTransferWords.name(of: face))
                .accessibilityValue(MeeshyMediaTransferWords.value(of: face))
        }
    }

    @ViewBuilder
    private func label(_ face: MeeshyMediaTransferFace) -> some View {
        let diameter = CGFloat(size.diameter)
        if case .progress(let fraction) = face {
            MeeshyProgressRing(progress: fraction, label: nil, diameter: diameter, showsPercent: false, tone: tone)
        } else if let caption = MeeshyMediaTransferRule.caption(of: face) {
            HStack(spacing: MeeshySpacing.xs) {
                Image(systemName: MeeshyMediaTransferRule.systemImage(for: face) ?? "")
                    .meeshyScaledFont(MeeshyIconSize.sm, weight: .bold)
                Text(verbatim: caption)
                    .meeshyScaledFont(MeeshyFont.smallSize, weight: .semibold)
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
            }
            .padding(.horizontal, MeeshySpacing.smPlus)
            .frame(minHeight: diameter)
            .meeshyGlass(in: Capsule(), tone: tone, tint: tint, isInteractive: true)
        } else {
            MeeshyGlassButtonFace(systemImage: MeeshyMediaTransferRule.systemImage(for: face) ?? "",
                                  size: size, tone: tone, tint: tint)
        }
    }

    /// La zone de toucher s'étend vers 44 pt SANS grandir le contrôle dessiné :
    /// posé dans une pastille ou une bulle, il ne repousse pas ses voisins.
    private var touchMargin: CGFloat {
        MeeshyTapTarget.margin(forVisualSide: CGFloat(size.diameter))
    }

    /// Une légende élargit déjà la capsule bien au-delà de 44 pt : seul le
    /// disque nu s'étend aussi sur les côtés.
    private func horizontalTouchMargin(_ face: MeeshyMediaTransferFace) -> CGFloat {
        MeeshyMediaTransferRule.caption(of: face) == nil ? touchMargin : 0
    }

    private func perform(_ action: MeeshyMediaTransferAction) {
        switch action {
        case .download: onDownload()
        case .cancel: onCancel?()
        case .play: onPlay()
        case .retry: onRetry()
        }
    }
}

/// Ce que le contrôle DIT : le geste en nom, la légende ou l'avancement en valeur.
public enum MeeshyMediaTransferWords {

    public static func name(of face: MeeshyMediaTransferFace) -> String {
        switch face {
        case .download:
            return String(localized: "kit.media.transfer.download", defaultValue: "Télécharger", bundle: .module)
        case .progress:
            return String(localized: "kit.media.transfer.downloading", defaultValue: "Téléchargement en cours", bundle: .module)
        case .play(_, let isPlaying):
            return isPlaying
                ? String(localized: "kit.media.transfer.pause", defaultValue: "Pause", bundle: .module)
                : String(localized: "kit.media.transfer.play", defaultValue: "Lire", bundle: .module)
        case .retry:
            return String(localized: "kit.media.transfer.retry", defaultValue: "Réessayer le téléchargement", bundle: .module)
        }
    }

    public static func value(of face: MeeshyMediaTransferFace) -> String {
        if case .progress(let fraction) = face {
            return fraction.map { $0.formatted(.percent.precision(.fractionLength(0))) } ?? ""
        }
        return MeeshyMediaTransferRule.caption(of: face) ?? ""
    }
}
