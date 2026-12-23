import SwiftUI
import MeeshySDK

// MARK: - La règle de l'anneau d'avancement

/// **L'avancement d'un son se lit en anneau autour de lecture / arrêt**
/// (#21526). L'anneau part de SIX HEURES et tourne
/// dans le sens horaire ; son pourcentage se pose là, où le parcours commence et
/// où il finit à 100 % (#25948), et ouvre le plein écran. La loi de la puce reste l'unique loi : elle reçoit ici l'angle et le
/// pourcentage, que tout lecteur du dépôt consomme au lieu de les reformater.
public nonisolated extension AudioWaveformChipLaw {
    /// Six heures, en degrés du repère de dessin (0° pointe vers la fin de ligne).
    static let ringStartDegrees: Double = 90
    /// Le midi d'où part l'arc de l'anneau du kit (K09).
    static let kitRingStartDegrees: Double = -90
    /// Ce dont un lecteur audio tourne l'anneau du kit pour partir de six heures.
    static var ringRotationDegrees: Double { ringStartDegrees - kitRingStartDegrees }

    /// L'angle atteint par l'arc : six heures à 0, un tour complet à 1.
    static func ringAngleDegrees(fraction: Double) -> Double {
        ringStartDegrees + Double(percentageFraction(fraction)) * 360
    }

    /// Le pourcentage de l'anneau : arrondi à l'entier, 0 avant la lecture,
    /// 100 à la fin, `nil` quand la durée est inconnue.
    static func ringPercent(fraction: Double, total: TimeInterval) -> Int? {
        guard total.isFinite, total > 0 else { return nil }
        return percentage(fraction)
    }

    /// Un pourcentage entier dans les chiffres et la ponctuation du lecteur :
    /// la mise en forme de l'anneau du kit (K09), jamais une seconde.
    static func percentText(_ percent: Int, locale: Locale = .current) -> String {
        MeeshyProgressRingRecipe.percentText(percent, locale: locale)
    }

    /// Le pourcentage DIT par un lecteur d'écran : le même que celui qui est écrit.
    static func spokenPercent(fraction: Double, locale: Locale = .current) -> String {
        percentText(percentage(fraction), locale: locale)
    }

    private static func percentageFraction(_ fraction: Double) -> Double {
        guard !fraction.isNaN else { return 0 }
        return max(0, min(1, fraction))
    }
}

// MARK: - La recette de l'anneau

/// Qui parle dans l'anneau : un seul anneau à la fois autour de la commande.
public nonisolated enum AudioProgressRingVoice: Sendable, Equatable {
    /// L'avancement de la lecture.
    case playback
    /// Le transfert en cours (chargement, téléchargement) : la lecture se tait.
    case transfer
}

/// La porte visible vers le plein écran (#21831) : une seule à la fois.
public nonisolated enum AudioFullscreenDoor: Sendable, Equatable {
    /// Le pourcentage, quand il s'écrit.
    case percent
    /// Le titre, tant que le pourcentage se tait.
    case title
    /// Aucune : pas d'hôte, ou déjà en plein écran.
    case absent
}

/// **La géométrie de l'anneau d'avancement, en VALEURS.** L'anneau entoure le
/// disque sans le couvrir ni déplacer la mise en page : il déborde du cadre du
/// disque, qui reste l'ancre de l'aperçu d'appui long (#11339). Le pourcentage
/// s'écrit en petit juste sous le bouton et MORD sur le trait de l'anneau
/// (`percentTop`, #25948), au point où le parcours commence et finit ; il
/// n'entre pas dans le bouton.
///
/// Deux poses, une seule recette : `resolve` pour un anneau qui DÉBORDE un
/// bouton de verre (la bulle, dont la rangée a sa marge) ; `inscribed` pour un
/// anneau qui tient DANS le cadre d'un disque plein (K35, que sa carte rogne).
public nonisolated struct AudioProgressRingRecipe: Sendable, Equatable {
    /// L'accent atténué au repos, comme l'onde.
    public static let restingTintOpacity: Double = 0.4
    /// L'écart entre le cadre du bouton et le haut des glyphes du pourcentage :
    /// celui du contour, qui déborde les glyphes. Le trait de l'anneau passe
    /// donc derrière eux.
    public static let percentGap: Double = Double(AudioOutlineRule.width)
    /// Le pourcentage s'écrit en petit : la plus petite taille du système.
    public static let percentFontSize: CGFloat = MeeshyFont.microSize
    /// Ce dont la cible du pourcentage déborde ses glyphes, de chaque côté.
    public static let percentTouchInset: CGFloat = 6
    /// La largeur minimale de la cible du pourcentage : celle d'une cible de
    /// toucher, centrée sous le disque.
    public static let percentTouchMinWidth: CGFloat = MeeshyControlSize.tapTarget
    /// Ce dont la cible du pourcentage monte au-dessus de ses glyphes : la
    /// marge de la rangée, où aucun voisin ne prend de toucher.
    /// Le pourcentage est ancré à un disque de taille fixe : il ne grossit pas
    /// avec la taille de texte, sa valeur est dite par le lecteur d'écran.
    public static let percentMaxDynamicTypeSize: DynamicTypeSize = .large
    /// Le pas de la projection d'un avancement : un cinquantième. Le tic du
    /// moteur (20 Hz) ne redessine un anneau qu'au franchissement d'un pas.
    public static let progressStep: Double = 1.0 / 50.0
    static let minimumOverhang = 2
    static let maximumOverhang = 6

    public let discDiameter: Double
    public let ringDiameter: Double
    public let stroke: Double
    public let innerDiameter: Double
    /// Ce dont l'anneau déborde le disque, de chaque côté.
    public let overhang: Double

    /// Le plus petit anneau de K09 dont le cercle intérieur dégage le disque :
    /// l'anneau l'entoure sans jamais mordre sur son glyphe.
    public static func resolve(discDiameter: Double) -> AudioProgressRingRecipe {
        let disc = discDiameter.isFinite ? max(0, discDiameter) : 0
        let overhang = (minimumOverhang...maximumOverhang).first { candidate in
            let ring = disc + 2 * Double(candidate)
            return ring - 2 * MeeshyProgressRingRecipe.strokeWidth(diameter: ring) >= disc
        } ?? maximumOverhang
        let ring = disc + 2 * Double(overhang)
        let stroke = MeeshyProgressRingRecipe.strokeWidth(diameter: ring)
        return AudioProgressRingRecipe(
            discDiameter: disc,
            ringDiameter: ring,
            stroke: stroke,
            innerDiameter: ring - 2 * stroke,
            overhang: Double(overhang)
        )
    }

    /// **L'anneau INSCRIT** : il tient dans le cadre de `frameDiameter`, et le
    /// disque se resserre à son cercle intérieur. Pour un lecteur dont l'hôte
    /// rogne ce qui déborde (une carte) : rien ne sort du cadre.
    public static func inscribed(frameDiameter: Double) -> AudioProgressRingRecipe {
        let frame = frameDiameter.isFinite ? max(0, frameDiameter) : 0
        let stroke = MeeshyProgressRingRecipe.strokeWidth(diameter: frame)
        let inner = max(0, frame - 2 * stroke)
        return AudioProgressRingRecipe(
            discDiameter: inner,
            ringDiameter: frame,
            stroke: stroke,
            innerDiameter: inner,
            overhang: (frame - inner) / 2
        )
    }

    /// **Où repose le pourcentage** (#25948) : juste sous le bouton, centré, par-
    /// dessus le trait de l'anneau à six heures ; le haut de ses glyphes à
    /// `percentTop` du centre du disque. Son contour touche le bouton sans le couvrir.
    public var percentTop: Double {
        discDiameter / 2 + Self.percentGap
    }

    /// Ce dont la cible du pourcentage monte au-dessus de ses glyphes : tout le
    /// débord de l'anneau sous le bouton, jusqu'au cadre du disque, jamais dedans.
    public var percentTouchTopInset: Double {
        percentTop - discDiameter / 2
    }

    /// La hauteur d'une ligne écrite sous l'anneau (pourcentage, taille) :
    /// glyphes contourés compris, mesurée au simulateur (#21889) — à 1,25 le
    /// pourcentage d'une note sans transcription touchait le trait du pied.
    public static let underRingLineHeight: Double = Double(percentFontSize) * 1.5

    /// Ce que le texte sous l'anneau descend sous le cadre du disque : la
    /// cible du pourcentage puis ses `lines` lignes.
    public func percentDepth(lines: Int) -> Double {
        percentTouchTopInset + Double(max(0, lines)) * Self.underRingLineHeight
    }

    /// **La rangée reste compacte (#21889)** : le texte sous l'anneau se pose
    /// dans la marge que l'hôte laisse déjà sous la rangée (`clearance`), et la
    /// rangée ne s'allonge que de ce qui manque : quelques points au plus.
    public func rowBottomReserve(lines: Int, clearance: Double) -> Double {
        max(0, percentDepth(lines: lines) - max(0, clearance))
    }

    public static func voice(isTransferring: Bool, isLoading: Bool) -> AudioProgressRingVoice {
        isTransferring || isLoading ? .transfer : .playback
    }

    /// L'anneau de LECTURE se pose quand la lecture parle et que la forme le veut ; celui d'un transfert est
    /// dessiné par la commande elle-même, dans toutes les formes (#21694).
    public static func showsRing(voice: AudioProgressRingVoice, showsPlaybackRing: Bool) -> Bool {
        voice == .playback && showsPlaybackRing
    }

    /// Le pourcentage sous l'anneau : toujours pendant un transfert ; en lecture, seulement avec l'anneau qu'il commente.
    public static func showsPercent(voice: AudioProgressRingVoice, showsPlaybackRing: Bool) -> Bool {
        voice == .transfer || showsPlaybackRing
    }

    /// Le pourcentage écrit sous l'anneau dit ce qui AVANCE : le transfert quand sa
    /// fraction est connue, sinon la lecture VIVE (en cours ou en pause). Au repos,
    /// rien : la part déjà écoutée teinte l'anneau et l'onde, elle ne s'écrit pas
    /// (« 100 % » sur une note qu'on n'écoute pas ne veut rien dire, #21889). Une
    /// durée inconnue masque tout.
    public static func shownPercent(voice: AudioProgressRingVoice, isLive: Bool, playbackPercent: Int?, transferFraction: Double?) -> Int? {
        guard let playbackPercent else { return nil }
        if voice == .transfer, let transferFraction { return AudioWaveformChipLaw.percentage(transferFraction) }
        return isLive ? playbackPercent : nil
    }

    /// **En plein écran, le pourcentage n'est pas un bouton** (#21831) : il
    /// s'affiche, il ne se touche pas. Hors plein écran, il ouvre le plein écran.
    public static func percentIsInteractive(inFullscreen: Bool) -> Bool {
        !inFullscreen
    }

    /// Le pourcentage n'est un bouton que hors plein écran ET si l'hôte ouvre un
    /// plein écran ; sinon c'est une valeur que les touchers traversent.
    public static func percentIsInteractive(inFullscreen: Bool, hasFullscreen: Bool) -> Bool {
        percentIsInteractive(inFullscreen: inFullscreen) && hasFullscreen
    }

    /// **Une seule porte visible vers le plein écran à la fois** (#21831) : le
    /// pourcentage dès qu'il s'écrit ; tant qu'il se tait (au repos, #21889), le
    /// titre quand la forme en a un qui ouvre. Rien en plein écran ni sans hôte.
    public static func fullscreenDoor(titleCanOpen: Bool, percentIsWritten: Bool,
                                      hasFullscreen: Bool, inFullscreen: Bool) -> AudioFullscreenDoor {
        guard hasFullscreen, !inFullscreen else { return .absent }
        if percentIsWritten { return .percent }
        return titleCanOpen ? .title : .absent
    }

    /// La voix de l'anneau, lue depuis la disponibilité : un téléchargement ou un
    /// chargement d'un audio prêt parlent en transfert.
    public static func voice(availability: AudioAvailability, isLoading: Bool) -> AudioProgressRingVoice {
        let isTransferring: Bool
        if case .downloading = availability { isTransferring = true } else { isTransferring = false }
        return voice(isTransferring: isTransferring, isLoading: availability == .ready && isLoading)
    }

    /// La fraction d'un transfert CONNU : un téléchargement qui a commencé à
    /// compter. Un chargement, ou un téléchargement encore muet, n'en a pas.
    public static func transferFraction(availability: AudioAvailability) -> Double? {
        guard case .downloading(let progress, _, _) = availability, progress > 0 else { return nil }
        return progress
    }

    /// Le pourcentage ÉCRIT sous l'anneau, `nil` quand il se tait : la commande
    /// l'écrit, et l'hôte le lit pour choisir sa porte vers le plein écran.
    public static func writtenPercent(availability: AudioAvailability, isLoading: Bool, isLive: Bool,
                                      percent: Int?, showsPlaybackRing: Bool) -> Int? {
        let ringVoice = Self.voice(availability: availability, isLoading: isLoading)
        guard let percent, showsPercent(voice: ringVoice, showsPlaybackRing: showsPlaybackRing) else { return nil }
        return shownPercent(voice: ringVoice, isLive: isLive, playbackPercent: percent,
                            transferFraction: transferFraction(availability: availability))
    }

    /// La progression qu'une feuille compare : bornée, arrondie au pas.
    public static func quantized(_ progress: Double) -> Double {
        guard progress.isFinite else { return 0 }
        return (min(max(progress, 0), 1) / progressStep).rounded() * progressStep
    }

    public static func tintOpacity(isLive: Bool) -> Double {
        isLive ? 1 : restingTintOpacity
    }
}

// MARK: - La règle du contour

/// **Un texte contouré** se lit sur des barres claires comme sombres : les
/// glyphes sont redessinés autour d'eux-mêmes dans la couleur du contour, puis
/// une fois par-dessus dans l'encre. Ni ombre ni flou.
public nonisolated enum AudioOutlineRule {
    public static let width: CGFloat = 1

    /// Les huit décalages du contour, pour un trait de `width` points.
    public static func offsets(width: CGFloat) -> [CGPoint] {
        let steps: [CGFloat] = [-1, 0, 1]
        return steps.flatMap { x in steps.map { y in CGPoint(x: x * width, y: y * width) } }
            .filter { $0.x != 0 || $0.y != 0 }
    }

    public static func ink(isDark: Bool) -> Color {
        isDark ? Color.white : Color.black
    }

    public static func outline(isDark: Bool) -> Color {
        isDark ? Color.black : Color.white
    }
}
