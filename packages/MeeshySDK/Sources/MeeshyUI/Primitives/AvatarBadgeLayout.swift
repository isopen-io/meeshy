import SwiftUI
import MeeshySDK

// MARK: - Ce que porte un avatar, en points (#22622)
//
// La loi `AvatarAdornments` (cible MeeshySDK, générée depuis `packages/shared/utils/avatar-adornments.ts`) dit la
// taille et l'ancre de chaque badge d'un avatar à partir d'UNE grandeur : son EMPREINTE, la taille que l'hôte demande.
// Ce fichier en est la projection SwiftUI, et le seul endroit où un badge apprend sa taille et sa place : aucun
// composant ne garde de ratio ni de cote à lui (garde : `AvatarBadgeLawSourceGuardTests`).

/// Le coin de l'empreinte où se pose un glyphe d'état. La loi donne le débord du coin haut, côté début ; les trois
/// autres coins en sont le miroir.
public nonisolated enum AvatarBadgeCorner: Equatable, Sendable {
    case topLeading, topTrailing, bottomLeading, bottomTrailing

    var alignment: Alignment {
        switch self {
        case .topLeading: return .topLeading
        case .topTrailing: return .topTrailing
        case .bottomLeading: return .bottomLeading
        case .bottomTrailing: return .bottomTrailing
        }
    }

    var horizontalSign: CGFloat {
        switch self {
        case .topLeading, .bottomLeading: return 1
        case .topTrailing, .bottomTrailing: return -1
        }
    }

    var verticalSign: CGFloat {
        switch self {
        case .topLeading, .topTrailing: return 1
        case .bottomLeading, .bottomTrailing: return -1
        }
    }
}

/// OÙ ET À QUELLE TAILLE SE POSE CHAQUE BADGE D'UN AVATAR : la projection, en points, de `AvatarAdornments.resolve`
/// sur l'EMPREINTE — jamais sur le visage tel qu'il est peint. Un anneau de story, un contour ou un cadre illustré ne
/// changent donc ni la taille ni la place d'un badge. Les points partent du coin haut, côté DÉBUT de ligne ; le miroir
/// RTL se fait une fois, par `avatarBadge(centeredAt:footprint:)` et `avatarBadge(in:of:)`.
///
/// `outerRadius` est le rayon de ce qu'une décoration peint au-delà de l'empreinte : seule l'orbite s'en écarte.
public nonisolated struct AvatarBadgeLayout: Equatable, Sendable {
    public let footprint: CGFloat
    private let outerRadius: CGFloat?
    private let law: AvatarAdornments

    public init(footprint: CGFloat, outerRadius: CGFloat? = nil) {
        self.footprint = footprint
        self.outerRadius = outerRadius
        self.law = AvatarAdornments.resolve(nominal: Double(footprint), outerRadius: outerRadius.map { Double($0) })
    }

    /// La loi à son PLAFOND, pour ce qui montre un badge HORS d'un avatar (la carte de détail d'une batterie, d'un
    /// téléphone injoignable) : la plus petite empreinte où chaque badge borné a atteint sa taille maximale.
    public static let legend = AvatarBadgeLayout(footprint: legendFootprint)

    static var legendFootprint: CGFloat {
        let scale = max(
            AvatarAdornments.Law.batteryMaxWidth / AvatarAdornments.Law.batteryWidthRatio,
            AvatarAdornments.Law.phoneMaxGlyph / AvatarAdornments.Law.phoneRatio,
            AvatarAdornments.Law.circleMaxDiameter / AvatarAdornments.Law.circleRatio,
            AvatarAdornments.Law.peekMaxDiameter / AvatarAdornments.Law.peekRatio,
            AvatarAdornments.Law.rimMax / AvatarAdornments.Law.rimRatio
        )
        let beyondKnee = max(0, scale - AvatarAdornments.Law.scaleKnee) / AvatarAdornments.Law.scaleSlopeBeyond
        return CGFloat(AvatarAdornments.Law.scaleKnee + beyondKnee)
    }

    /// Le liseré qui détache un badge du visage : peint AUTOUR du badge, il n'entame pas son diamètre.
    public var rim: CGFloat { CGFloat(law.rim) }

    // MARK: Présence et humeur — bas, côté fin

    /// Le diamètre du point : la pastille de présence, ou le point « ici », un peu plus gros.
    public func presenceDiameter(here: Bool = false) -> CGFloat {
        guard here else { return CGFloat(law.presence.diameter) }
        let hereLaw = AvatarAdornments.resolve(nominal: Double(footprint), outerRadius: outerRadius.map { Double($0) },
                                               here: true)
        return CGFloat(hereLaw.presence.diameter)
    }

    /// Le centre du point : sur le cercle de l'empreinte, à 45°.
    public var presenceCenter: CGPoint { Self.point(law.presence.center) }

    public var moodSide: CGFloat { CGFloat(law.mood.side) }

    public var moodGlyph: CGFloat { CGFloat(law.mood.glyph) }

    /// L'humeur prend le coin du point : son angle bas, côté fin, déborde l'empreinte de `mood.overhang`.
    public var moodCenter: CGPoint {
        let centre = footprint + CGFloat(law.mood.overhang) - moodSide / 2
        return CGPoint(x: centre, y: centre)
    }

    // MARK: Pastille de cercle — bas, côté début

    /// Sous le seuil de la loi, la pastille ne se peint pas : l'avatar DIT quand même le cercle.
    public var drawsCircle: Bool { law.circle.drawn }

    public var circleDiameter: CGFloat { CGFloat(law.circle.diameter) }

    public var circleGlyph: CGFloat { CGFloat(law.circle.glyph) }

    public var circleCenter: CGPoint { Self.point(law.circle.center) }

    // MARK: Épiage 👀 — haut, côté fin

    /// Sous le seuil de la loi, 👀 ne se peint pas : la ligne le DIT quand même.
    public var drawsPeek: Bool { law.peek.drawn }

    public var peekDiameter: CGFloat { CGFloat(law.peek.diameter) }

    public var peekGlyph: CGFloat { CGFloat(law.peek.glyph) }

    /// Le centre de 👀 : sur le cercle de l'empreinte, à 45° — le coin que la pastille de cercle regarde.
    public var peekCenter: CGPoint { Self.point(law.peek.center) }

    // MARK: Batterie et glyphes d'état — les coins

    /// Sous le seuil de la loi, ni la batterie ni un glyphe d'état ne se peignent : ils se DISENT quand même.
    public var drawsCornerBadge: Bool { law.battery.drawn }

    public var batteryIconWidth: CGFloat { CGFloat(law.battery.iconWidth) }

    public var batteryIconHeight: CGFloat { CGFloat(law.battery.iconHeight) }

    /// Le niveau s'écrit dans la batterie seulement quand elle est assez large pour qu'il se lise.
    public var batteryShowsLevel: Bool { law.battery.showsLevel }

    /// Le côté de l'icône d'un glyphe d'état (téléphone injoignable, appel, chute, inactivité).
    public var cornerGlyph: CGFloat { CGFloat(law.phone.glyph) }

    /// Le débord d'un badge de coin hors de l'empreinte, en écriture gauche-à-droite : vers l'extérieur du coin.
    public func overhang(at corner: AvatarBadgeCorner) -> CGSize {
        CGSize(width: CGFloat(law.battery.offset.x) * corner.horizontalSign,
               height: CGFloat(law.battery.offset.y) * corner.verticalSign)
    }

    // MARK: Orbite « en écoute » — au-delà de l'anneau de story et de la décoration

    /// Sous le seuil de la loi, l'orbite ne tourne pas : l'écoute se DIT quand même.
    public var drawsOrbit: Bool { law.orbit.drawn }

    public var orbitFontSize: CGFloat { CGFloat(law.orbit.fontSize) }

    /// Le rayon où se centrent les lettres.
    public var orbitRadius: CGFloat { CGFloat(law.orbit.radius) }

    /// Le côté du carré qui contient l'orbite et le haut de ses lettres.
    public var orbitSide: CGFloat { CGFloat(law.orbit.side) }

    /// Ce que l'orbite peint au-delà de l'empreinte, de chaque côté : la marge qu'une ligne lui réserve.
    public var orbitReach: CGFloat { CGFloat(law.orbit.reach) }

    private static func point(_ point: AvatarAdornmentPoint) -> CGPoint {
        CGPoint(x: CGFloat(point.x), y: CGFloat(point.y))
    }
}

public extension AvatarBadgeLayout {
    /// Le rayon de ce qu'un contour équipé peint autour d'un avatar : `nil` sans contour. L'orbite s'en écarte.
    @MainActor
    static func decoratedOuterRadius(ring: AvatarRingDesign?, footprint: CGFloat) -> CGFloat? {
        guard let ring else { return nil }
        return AvatarRingLayout.make(ring, avatarSize: footprint).paintedSide / 2
    }
}

// MARK: - La pose d'un badge sur l'empreinte

public extension View {
    /// Pose un badge CENTRÉ sur un point de l'empreinte (`AvatarBadgeLayout.presenceCenter`, `moodCenter`,
    /// `circleCenter`). À monter dans un `.overlay { }` de l'avatar : la boîte, du côté de l'empreinte, s'y centre —
    /// le badge tombe donc au même endroit que l'avatar porte ou non un anneau de story, un contour ou un cadre.
    func avatarBadge(centeredAt center: CGPoint, footprint: CGFloat) -> some View {
        modifier(AvatarBadgeCenterPlacement(center: center, footprint: footprint))
    }

    /// Pose un badge dans un COIN de l'empreinte, en léger débord (`AvatarBadgeLayout.overhang(at:)`). À monter dans
    /// un `.overlay { }` de l'avatar, comme `avatarBadge(centeredAt:footprint:)`.
    func avatarBadge(in corner: AvatarBadgeCorner, of layout: AvatarBadgeLayout) -> some View {
        modifier(AvatarBadgeCornerPlacement(corner: corner, layout: layout))
    }

    /// Le liseré d'un badge rond : un disque de la couleur du fond, plus grand que lui de `width` de chaque côté.
    func avatarBadgeRim(_ color: Color, width: CGFloat) -> some View {
        background(Circle().fill(color).padding(-width))
    }

    /// La DÉCOUPE d'un avatar posé sur une bannière ou dans une pile (#25388) : un aplat de la couleur du fond, plus
    /// grand que l'empreinte de `width` de chaque côté, peint DERRIÈRE l'avatar. Un contour posé en `.overlay` se peint
    /// APRÈS l'avatar, donc par-dessus le point, l'humeur, la pastille de cercle et la batterie ; la découpe se peint
    /// avant, et les badges restent au-dessus. Ne jamais rogner un avatar (`.clipShape`) : il rogne déjà son visage.
    func avatarCutout(_ color: Color, width: CGFloat) -> some View {
        avatarCutout(color, width: width, shape: Circle())
    }

    /// La découpe d'un avatar d'ENTITÉ, dans sa forme (un carré arrondi pour une communauté).
    func avatarCutout<S: Shape>(_ color: Color, width: CGFloat, shape: S) -> some View {
        background(shape.fill(color).padding(-width))
    }
}

struct AvatarBadgeCenterPlacement: ViewModifier {
    let center: CGPoint
    let footprint: CGFloat

    func body(content: Content) -> some View {
        content
            .frame(width: footprint, height: footprint)
            .padding(AvatarBadgeShift.insets(x: center.x - footprint / 2, y: center.y - footprint / 2))
    }
}

struct AvatarBadgeCornerPlacement: ViewModifier {
    let corner: AvatarBadgeCorner
    let layout: AvatarBadgeLayout

    func body(content: Content) -> some View {
        content
            .frame(width: layout.footprint, height: layout.footprint, alignment: corner.alignment)
            .padding(AvatarBadgeShift.insets(x: layout.overhang(at: corner).width, y: layout.overhang(at: corner).height))
    }
}

/// Le décalage d'un badge, dit en marges de DÉBUT et de FIN de ligne : elles se mirent d'elles-mêmes en lecture de droite
/// à gauche, et leur somme nulle laisse la boîte à la taille de l'empreinte. Un `offset` retourné à la main laissait le
/// badge du côté gauche-à-droite (`ConversationPeekOverlayTests.test_face_mirrorsInRightToLeft`).
nonisolated enum AvatarBadgeShift {
    static func insets(x: CGFloat, y: CGFloat) -> EdgeInsets {
        EdgeInsets(top: y, leading: x, bottom: -y, trailing: -x)
    }
}

// MARK: - Les badges de coin

/// Ce qu'il reste d'un badge que la loi ne dessine pas à cette taille : un point sans couleur, pour que l'hôte y
/// accroche ce qu'il DIT à VoiceOver.
public struct AvatarUndrawnBadge: View {
    public init() {}

    public var body: some View {
        Color.clear.frame(width: AvatarBadgeInk.spokenOnlySide, height: AvatarBadgeInk.spokenOnlySide)
    }
}

/// Le disque sombre qui détache un glyphe d'état du visage. L'icône prend le côté de la loi, le disque l'entoure du
/// liseré : l'hôte ne fournit que le dessin. Sous le seuil de la loi, rien ne se peint (`AvatarUndrawnBadge`).
public struct AvatarCornerDisc<Glyph: View>: View {
    private let layout: AvatarBadgeLayout
    private let glyph: Glyph

    public init(layout: AvatarBadgeLayout, @ViewBuilder glyph: () -> Glyph) {
        self.layout = layout
        self.glyph = glyph()
    }

    public var body: some View {
        if layout.drawsCornerBadge {
            glyph
                .frame(width: layout.cornerGlyph, height: layout.cornerGlyph)
                .padding(layout.rim)
                .background(Circle().fill(AvatarBadgeInk.plate))
        } else {
            AvatarUndrawnBadge()
        }
    }
}

/// La batterie d'une personne dans sa capsule sombre : la largeur, la hauteur et la présence du chiffre viennent de la
/// loi. Muette pour VoiceOver : l'hôte dit le niveau.
public struct AvatarBatteryBadge: View, Equatable {
    public let level: Int
    public let charging: Bool
    public let tint: Color
    public let layout: AvatarBadgeLayout

    public init(level: Int, charging: Bool, tint: Color, layout: AvatarBadgeLayout) {
        self.level = level
        self.charging = charging
        self.tint = tint
        self.layout = layout
    }

    public var body: some View {
        MeeshyBatteryLevelIcon(level: level, charging: charging, tint: tint, height: layout.batteryIconHeight,
                               showsNumber: layout.batteryShowsLevel)
            .equatable()
            .avatarBatteryPlate(layout)
    }
}

public extension View {
    /// La capsule sombre d'une batterie posée sur un avatar, autour d'un dessin de la hauteur de la loi.
    func avatarBatteryPlate(_ layout: AvatarBadgeLayout) -> some View {
        self
            .frame(height: layout.batteryIconHeight)
            .padding(.vertical, layout.rim)
            .padding(.horizontal, layout.rim + layout.rim / 2)
            .background(Capsule().fill(AvatarBadgeInk.plate))
    }
}

/// Le fond sombre des badges de coin : lisible sur une photo claire comme sur une photo sombre.
enum AvatarBadgeInk {
    static let plateOpacity: Double = 0.55
    static var plate: Color { Color.black.opacity(plateOpacity) }
    /// Le côté du point sans couleur qui porte le libellé d'un badge que la loi ne dessine pas.
    static let spokenOnlySide: CGFloat = 1
}
