import SwiftUI
import MeeshySDK

// MARK: - La commande de lecture

/// La commande de lecture d'un vocal (#18421), composée des atomes du kit : le
/// bouton rond de verre (K02) pour lire, mettre en pause ou télécharger, et UN
/// anneau (K09) autour de lui. Prêt, l'anneau dit l'avancement de la lecture,
/// depuis midi dans le sens horaire (#21526) ; pendant un chargement ou un
/// téléchargement, il dit le transfert, et la lecture se tait
/// (`AudioProgressRingRecipe.voice`). Le pourcentage repose à midi, dit ce que
/// dit l'anneau et ouvre le plein écran, dans tous les états. La taille du
/// fichier reste dessous dans les états de transfert, comme la vignette d'une
/// vidéo (`DownloadBadgeView`).
///
/// L'anneau et le pourcentage débordent du cadre du disque sans le changer : la
/// mise en page de la rangée et l'ancre de l'aperçu d'appui long (#11339)
/// restent celles du disque.
///
/// L'haptique est jouée par l'hôte, qui connaît l'effet réel du toucher
/// (relais au coordinateur, lecture locale, téléchargement) : le bouton n'en
/// joue pas une seconde.
struct AudioPlayerPlayControl: View {
    let availability: AudioAvailability
    let isCompact: Bool
    let isDark: Bool
    let accent: Color
    let isPlaying: Bool
    let isLoading: Bool
    let fileSize: Int
    /// L'avancement de la lecture (0…1), résolu par l'hôte (`AudioProgressDisplay`).
    let playbackFraction: Double
    /// La lecture est vive : l'accent est plein ; au repos il s'atténue, comme l'onde.
    let isLive: Bool
    /// Le pourcentage à midi, `nil` quand la durée est inconnue.
    let percent: Int?
    /// La forme pose-t-elle l'anneau de LECTURE et son pourcentage (`AudioKindPresentation.Ornaments`) ? La capsule
    /// d'un fichier son dit déjà l'avancement : sans anneau, seul un transfert garde le sien (#21694).
    var showsPlaybackRing: Bool = true
    let onPlay: () -> Void
    let onDownload: (() -> Void)?
    let onOpenFullscreen: (() -> Void)?

    private var size: MeeshyGlassButtonSize { isCompact ? .s36 : .s40 }
    private var tone: MeeshyGlassTone { isDark ? .deep : .onLight }
    private var recipe: AudioProgressRingRecipe { .resolve(discDiameter: size.diameter) }
    private var voice: AudioProgressRingVoice {
        let isTransferring: Bool
        if case .downloading = availability { isTransferring = true } else { isTransferring = false }
        return AudioProgressRingRecipe.voice(isTransferring: isTransferring, isLoading: availability == .ready && isLoading)
    }

    var body: some View {
        VStack(spacing: MeeshySpacing.xxs) {
            disc
                .overlay { if AudioProgressRingRecipe.showsRing(voice: voice, showsPlaybackRing: showsPlaybackRing) { playbackRing } }
                .overlay { percentBadge }
            sizeLabel
        }
    }

    /// L'anneau de la lecture, frère du bouton : décoratif (le bouton parle),
    /// il s'anime seul et ne prend aucun toucher.
    private var playbackRing: some View {
        MeeshyProgressRing(
            progress: playbackFraction, label: nil, diameter: CGFloat(recipe.ringDiameter),
            tint: .solid(accent.opacity(AudioProgressRingRecipe.tintOpacity(isLive: isLive))),
            showsPercent: false, tone: tone
        )
    }

    /// La fraction d'un transfert CONNU : un téléchargement qui a commencé à
    /// compter. Un chargement, ou un téléchargement encore muet, n'en a pas.
    private var transferFraction: Double? {
        guard case .downloading(let progress, _, _) = availability, progress > 0 else { return nil }
        return progress
    }

    /// Le pourcentage, posé à midi sur le bord du disque par la recette : il
    /// couvre le trait de l'anneau, n'entre pas dans le disque, et dit ce que
    /// dit l'anneau (`shownPercent`).
    @ViewBuilder
    private var percentBadge: some View {
        if let percent, AudioProgressRingRecipe.showsPercent(voice: voice, showsPlaybackRing: showsPlaybackRing),
           let shown = AudioProgressRingRecipe.shownPercent(
            voice: voice, playbackPercent: percent, transferFraction: transferFraction) {
            let anchor = recipe.percentAnchor
            AudioProgressPercentBadge(percent: shown, playbackPercent: percent, isDark: isDark,
                                      onOpenFullscreen: onOpenFullscreen)
                .equatable()
                .alignmentGuide(HorizontalAlignment.center) { $0[HorizontalAlignment.center] - anchor.x }
                .alignmentGuide(VerticalAlignment.center) { $0[.bottom] - anchor.y }
        }
    }

    @ViewBuilder
    private var disc: some View {
        switch availability {
        case .ready where isLoading:
            transferRing(progress: nil, label: String(localized: "media.audio.loading", defaultValue: "Chargement de l'audio", bundle: .module))
        case .ready:
            MeeshyGlassButton(
                systemImage: isPlaying ? "pause.fill" : "play.fill",
                label: isPlaying
                    ? String(localized: "media.audio.pause", defaultValue: "Mettre l'audio en pause", bundle: .module)
                    : String(localized: "media.audio.play", defaultValue: "Lire l'audio", bundle: .module),
                size: size,
                activation: .toggle(isPlaying),
                tone: tone,
                tint: accent,
                haptic: .none,
                action: onPlay
            )
        case .needsDownload:
            MeeshyGlassButton(
                systemImage: "arrow.down.to.line",
                label: String(localized: "media.audio.download", defaultValue: "Télécharger l'audio", bundle: .module),
                size: size,
                tone: tone,
                tint: accent,
                haptic: .none,
                action: { onDownload?() }
            )
        case .downloading(let progress, _, _):
            transferRing(
                progress: progress > 0 ? progress : nil,
                label: String(localized: "media.audio.downloading", defaultValue: "Téléchargement de l'audio", bundle: .module)
            )
        }
    }

    /// L'anneau du transfert occupe la place de celui de la lecture, autour du
    /// cadre du disque, qui garde sa taille.
    private func transferRing(progress: Double?, label: String) -> some View {
        Color.clear
            .frame(width: CGFloat(size.diameter), height: CGFloat(size.diameter))
            .overlay {
                MeeshyProgressRing(
                    progress: progress, label: label, diameter: CGFloat(recipe.ringDiameter),
                    tint: .solid(accent), showsPercent: false, tone: tone
                )
            }
    }

    /// Le libellé de taille, dans les seuls états de transfert : prêt, la bulle
    /// porte déjà sa durée sur l'onde.
    @ViewBuilder
    private var sizeLabel: some View {
        switch availability {
        case .ready:
            EmptyView()
        case .needsDownload:
            transferLabel(AudioPlayerView.formattedNeedsDownloadLabel(fileSize: fileSize))
        case .downloading(_, let downloaded, let total):
            transferLabel(AudioPlayerView.formattedDownloadingLabel(
                downloadedBytes: downloaded, totalBytes: total, fallbackFileSize: fileSize
            ))
        }
    }

    @ViewBuilder
    private func transferLabel(_ label: String) -> some View {
        if !label.isEmpty {
            Text(label)
                .meeshyScaledFont(MeeshyFont.microSize, weight: .semibold, design: .monospaced)
                .foregroundColor(isDark ? .white.opacity(0.65) : .black.opacity(0.55))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.top, CGFloat(recipe.overhang))
        }
    }
}
