import CoreGraphics

/// **La loi de zoom d'une image plein écran — une seule** (#21858).
///
/// Échelle et décalage CUMULÉS d'un geste à l'autre (un pincement rend un
/// facteur RELATIF : sans l'échelle acquise, le second repartait de 1 et
/// l'image sautait), double tap 1 ↔ 2,5, retour posé quand l'échelle revient à
/// 1, plafond 5. La galerie et l'image plein écran du profil la jouent toutes
/// deux : le même geste a le même effet.
///
/// Valeur immuable, sans vue : chaque geste rend l'état suivant. L'animation
/// appartient à l'hôte (jetons de `MeeshyMotion`).
public nonisolated enum MediaZoomRule {
    public static let maxScale: CGFloat = 5
    public static let doubleTapScale: CGFloat = 2.5
}

public nonisolated struct MediaZoomState: Equatable, Sendable {

    public let scale: CGFloat
    public let offset: CGSize
    private let committedScale: CGFloat
    private let committedOffset: CGSize

    public init() {
        self.init(scale: 1, offset: .zero, committedScale: 1, committedOffset: .zero)
    }

    private init(scale: CGFloat, offset: CGSize, committedScale: CGFloat, committedOffset: CGSize) {
        self.scale = scale
        self.offset = offset
        self.committedScale = committedScale
        self.committedOffset = committedOffset
    }

    /// Le zoom ACQUIS, écrit en fin de pincement : c'est lui qui arme le
    /// panoramique (l'armer au milieu d'un pincement le ferait arbitrer contre
    /// la magnification à chaque image).
    public var isZoomed: Bool { committedScale > 1 }

    /// Transformée MAINTENANT, pincement en cours compris : l'appui long et le
    /// glissement de fermeture lui cèdent le doigt.
    public var isTransformed: Bool { scale > 1 || committedScale > 1 }

    /// Pendant le pincement : l'échelle acquise multipliée par le facteur du geste.
    public func pinching(_ magnification: CGFloat) -> MediaZoomState {
        MediaZoomState(scale: Self.clamped(committedScale * magnification), offset: offset,
                       committedScale: committedScale, committedOffset: committedOffset)
    }

    /// Fin du pincement : l'échelle est acquise ; revenue à 1, l'image se recentre.
    public func pinchEnded() -> MediaZoomState {
        let settled = Self.clamped(scale)
        let settledOffset = settled <= 1 ? CGSize.zero : offset
        return MediaZoomState(scale: settled, offset: settledOffset,
                              committedScale: settled, committedOffset: settledOffset)
    }

    /// Pendant le panoramique : le décalage acquis plus la course du geste.
    public func panning(_ translation: CGSize) -> MediaZoomState {
        let moved = CGSize(width: committedOffset.width + translation.width,
                           height: committedOffset.height + translation.height)
        return MediaZoomState(scale: scale, offset: moved,
                              committedScale: committedScale, committedOffset: committedOffset)
    }

    /// Fin du panoramique : le décalage est acquis.
    public func panEnded() -> MediaZoomState {
        MediaZoomState(scale: scale, offset: offset, committedScale: committedScale, committedOffset: offset)
    }

    /// Double tap : agrandie, elle revient au repos ; au repos, elle s'agrandit à 2,5.
    public func doubleTapped() -> MediaZoomState {
        guard committedScale <= 1 else { return MediaZoomState() }
        let target = MediaZoomRule.doubleTapScale
        return MediaZoomState(scale: target, offset: .zero, committedScale: target, committedOffset: .zero)
    }

    private static func clamped(_ value: CGFloat) -> CGFloat {
        min(MediaZoomRule.maxScale, max(1, value))
    }
}
