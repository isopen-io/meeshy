import SwiftUI
import MeeshySDK

// MARK: - La commande de lecture

/// La commande de lecture d'un vocal (#18421), composée des atomes du kit : le
/// bouton rond de verre (K02) pour lire, mettre en pause ou télécharger, et UN
/// anneau (K09) autour de lui. Prêt, l'anneau dit l'avancement de la lecture,
/// depuis six heures dans le sens horaire (#25948) ; pendant un chargement ou un
/// téléchargement, il dit le transfert, et la lecture se tait
/// (`AudioProgressRingRecipe.voice`). Le pourcentage s'écrit en petit juste sous
/// le bouton, sur le trait de l'anneau (`percentTop`, #25948) : il dit ce que
/// dit l'anneau et ouvre le plein écran, dans tous les états. Dans les états de
/// transfert, la taille du fichier vient sous le pourcentage, sur sa propre
/// ligne, comme la vignette d'une vidéo (`DownloadBadgeView`) : deux lignes
/// courtes plutôt qu'une longue, la colonne garde la largeur du disque.
///
/// L'anneau déborde du cadre du disque sans le changer, et le disque reste
/// centré sur l'onde. Ce qui est dessous se POSE sous le disque sans entrer
/// dans la mise en page (#21889) : il occupe la marge que l'hôte laisse déjà
/// sous la rangée (`belowClearance`), et la colonne ne s'allonge que de ce qui
/// manque (`rowBottomReserve`) — plus de vide entre l'onde et la
/// transcription. L'ancre de l'aperçu d'appui long (#11339) est le disque seul.
///
/// L'haptique est jouée par l'hôte, qui connaît l'effet réel du toucher
/// (relais au coordinateur, lecture locale, téléchargement) : le bouton n'en
/// joue pas une seconde.
///
/// **L'atome public du kit** (#21831) : UNE seule façon de jouer un audio sur
/// Meeshy. Tout point de lecture de l'app le monte, à l'identique ; aucun
/// bouton de lecture audio ne se redessine localement. Il porte aussi l'état
/// du fichier (règle 9 de #21517) : à télécharger avec sa
/// taille, l'anneau du transfert, la lecture, « réessayer » — un seul monté
/// à la fois (`MediaPlayControlFace`). En plein écran (`inFullscreen`), le
/// pourcentage est une valeur affichée, jamais un bouton.
public struct AudioPlayerPlayControl: View {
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
    /// Le pourcentage de l'anneau, `nil` quand la durée est inconnue.
    let percent: Int?
    /// La forme pose-t-elle l'anneau de LECTURE et son pourcentage (`AudioKindPresentation.Ornaments`) ? Toutes les
    /// formes le posent depuis #21831 ; sans lui, seul un transfert garderait le sien.
    let showsPlaybackRing: Bool
    /// La pièce jointe dont le disque est la zone de lecture de l'aperçu (#11339) ; vide hors d'une bulle.
    let anchorAttachmentId: String
    let onPlay: () -> Void
    let onDownload: (() -> Void)?
    let onOpenFullscreen: (() -> Void)?
    /// La marge que l'hôte laisse déjà sous le disque avant le bloc suivant.
    let belowClearance: CGFloat
    /// Une taille imposée par l'hôte ; sinon `.s36` compact, `.s40` sinon.
    let sizeOverride: MeeshyGlassButtonSize?
    /// Le contrôle est posé DANS la vue plein écran : le pourcentage n'y ouvre rien.
    let inFullscreen: Bool
    /// Le dernier téléchargement a échoué : le bouton devient « réessayer ».
    let hasFailed: Bool
    let onRetry: (() -> Void)?
    /// Ce que tenir puis glisser sur le bouton règle (#25948) ; `nil` : rien.
    let adjustment: PlaybackAdjustment?

    public init(
        availability: AudioAvailability,
        isCompact: Bool,
        isDark: Bool,
        accent: Color,
        isPlaying: Bool,
        isLoading: Bool,
        fileSize: Int,
        playbackFraction: Double,
        isLive: Bool,
        percent: Int?,
        showsPlaybackRing: Bool = true,
        anchorAttachmentId: String = "",
        onPlay: @escaping () -> Void,
        onDownload: (() -> Void)?,
        onOpenFullscreen: (() -> Void)?,
        belowClearance: CGFloat = 0,
        size: MeeshyGlassButtonSize? = nil,
        inFullscreen: Bool = false,
        hasFailed: Bool = false,
        onRetry: (() -> Void)? = nil,
        adjustment: PlaybackAdjustment? = nil
    ) {
        self.availability = availability
        self.isCompact = isCompact
        self.isDark = isDark
        self.accent = accent
        self.isPlaying = isPlaying
        self.isLoading = isLoading
        self.fileSize = fileSize
        self.playbackFraction = playbackFraction
        self.isLive = isLive
        self.percent = percent
        self.showsPlaybackRing = showsPlaybackRing
        self.anchorAttachmentId = anchorAttachmentId
        self.onPlay = onPlay
        self.onDownload = onDownload
        self.onOpenFullscreen = onOpenFullscreen
        self.belowClearance = belowClearance
        self.sizeOverride = size
        self.inFullscreen = inFullscreen
        self.hasFailed = hasFailed
        self.onRetry = onRetry
        self.adjustment = adjustment
    }

    private var size: MeeshyGlassButtonSize { sizeOverride ?? (isCompact ? .s36 : .s40) }
    private var tone: MeeshyGlassTone { isDark ? .deep : .onLight }
    private var recipe: AudioProgressRingRecipe { .resolve(discDiameter: size.diameter) }
    private var voice: AudioProgressRingVoice {
        AudioProgressRingRecipe.voice(availability: availability, isLoading: isLoading)
    }
    private var face: MediaPlayControlFace {
        MediaPlayControlFace.of(availability: availability, isLoading: isLoading, isPlaying: isPlaying, hasFailed: hasFailed)
    }

    public var body: some View {
        let discCenter = CGFloat(recipe.discDiameter) / 2
        disc
            .mediaPlayControlAnchor(attachmentId: anchorAttachmentId)
            .overlay { if AudioProgressRingRecipe.showsRing(voice: voice, showsPlaybackRing: showsPlaybackRing) { playbackRing } }
            .overlay(alignment: .top) { underRing }
            .padding(.bottom, CGFloat(recipe.rowBottomReserve(lines: reservedUnderRingLines, clearance: Double(belowClearance))))
            .alignmentGuide(VerticalAlignment.center) { $0[.top] + discCenter }
    }

    /// Le pourcentage, puis la taille dans un transfert : sous le cadre du
    /// disque, hors de la mise en page.
    private var underRing: some View {
        VStack(spacing: 0) {
            percentBadge
            sizeLabel(below: percentIsShown)
        }
        .fixedSize()
        .offset(y: CGFloat(recipe.discDiameter))
    }

    /// La place réservée sous l'anneau : celle du pourcentage dès que la durée est
    /// connue, même quand il se tait au repos, pour que la rangée ne saute pas
    /// quand la lecture démarre. Sans anneau de lecture, la place n'est réservée
    /// que pendant un transfert, seul à l'écrire.
    private var reservedUnderRingLines: Int {
        let sizeLine = face.showsSize ? 1 : 0
        let percentLine = percent != nil && (showsPlaybackRing || sizeLine == 1) ? 1 : 0
        return percentLine + sizeLine
    }

    /// L'anneau de la lecture, frère du bouton : décoratif (le bouton parle),
    /// il s'anime seul et ne prend aucun toucher.
    private var playbackRing: some View {
        MeeshyProgressRing(
            progress: playbackFraction, label: nil, diameter: CGFloat(recipe.ringDiameter),
            tint: .solid(accent.opacity(AudioProgressRingRecipe.tintOpacity(isLive: isLive))),
            showsPercent: false, tone: tone
        )
        .rotationEffect(.degrees(AudioWaveformChipLaw.ringRotationDegrees))
    }

    private var transferFraction: Double? {
        AudioProgressRingRecipe.transferFraction(availability: availability)
    }

    private var shownPercent: Int? {
        guard let percent, AudioProgressRingRecipe.showsPercent(voice: voice, showsPlaybackRing: showsPlaybackRing) else { return nil }
        return AudioProgressRingRecipe.shownPercent(
            voice: voice,
            isLive: isLive,
            playbackPercent: percent,
            transferFraction: transferFraction)
    }

    private var percentIsShown: Bool { shownPercent != nil }

    /// Le pourcentage, sous l'anneau : ses glyphes commencent à `percentTop` du
    /// centre du disque, sa cible remonte jusqu'au cadre du disque sans y
    /// entrer. Sa cible large déborde la colonne sans l'élargir.
    @ViewBuilder
    private var percentBadge: some View {
        if let percent, let shownPercent {
            AudioProgressPercentBadge(percent: shownPercent, playbackPercent: percent, isDark: isDark,
                                      topInset: CGFloat(recipe.percentTouchTopInset),
                                      inFullscreen: inFullscreen,
                                      onOpenFullscreen: onOpenFullscreen)
                .equatable()
                .frame(width: CGFloat(recipe.discDiameter))
        }
    }

    /// Le contrôle MONTÉ à l'instant (`MediaPlayControlFace`) : celui qui ne
    /// sert plus est déchargé, et la bascule s'anime par `MeeshyMotion`.
    private var disc: some View {
        discFace
            .transition(.opacity)
            .id(face.kind)
            .meeshyMotion(.morph, value: face.kind)
    }

    @ViewBuilder
    private var discFace: some View {
        switch face {
        case .loading:
            transferRing(progress: nil, label: String(localized: "media.audio.loading", defaultValue: "Chargement de l'audio", bundle: .module))
        case .play(let isPlaying):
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
            .playbackHoldAdjust(adjustment, isDark: isDark, onTap: onPlay)
        case .download:
            MeeshyGlassButton(
                systemImage: "arrow.down.to.line",
                label: String(localized: "media.audio.download", defaultValue: "Télécharger l'audio", bundle: .module),
                size: size,
                tone: tone,
                tint: accent,
                haptic: .none,
                action: { onDownload?() }
            )
        case .retry:
            MeeshyGlassButton(
                systemImage: "arrow.clockwise",
                label: String(localized: "media.audio.retry", defaultValue: "Réessayer le téléchargement de l'audio", bundle: .module),
                size: size,
                tone: tone,
                tint: accent,
                haptic: .none,
                action: { (onRetry ?? onDownload)?() }
            )
        case .transfer(let fraction):
            transferRing(
                progress: fraction,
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
                .rotationEffect(.degrees(AudioWaveformChipLaw.ringRotationDegrees))
            }
    }

    /// Le libellé de taille, dans les seuls états de transfert : prêt, la bulle
    /// porte déjà sa durée sur l'onde. Sous le pourcentage quand il est écrit ;
    /// sinon à sa place, hors du cercle de l'anneau.
    @ViewBuilder
    private func sizeLabel(below percentIsShown: Bool) -> some View {
        let top = percentIsShown ? 0 : CGFloat(recipe.percentTouchTopInset)
        if face.showsSize {
            switch availability {
            case .ready, .needsDownload:
                transferLabel(AudioPlayerView.formattedNeedsDownloadLabel(fileSize: fileSize), top: top)
            case .downloading(_, let downloaded, let total):
                transferLabel(AudioPlayerView.formattedDownloadingLabel(
                    downloadedBytes: downloaded, totalBytes: total, fallbackFileSize: fileSize
                ), top: top)
            }
        }
    }

    @ViewBuilder
    private func transferLabel(_ label: String, top: CGFloat) -> some View {
        if !label.isEmpty {
            Text(label)
                .meeshyScaledFont(MeeshyFont.microSize, weight: .semibold, design: .monospaced)
                .foregroundColor(isDark ? .white.opacity(0.65) : .black.opacity(0.55))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.top, top)
        }
    }
}
