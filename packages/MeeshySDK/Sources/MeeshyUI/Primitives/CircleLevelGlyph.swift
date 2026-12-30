import SwiftUI
import MeeshySDK

// MARK: - La couleur propre d'un cercle (#20532)

/// Ce qu'un niveau peint lui-même : son glyphe, de haut en bas, de la première à la dernière de `colors` ; `plate`, le
/// disque qui le porte sur un avatar ; `tint`, sa couleur en aplat (un nom, une pilule, un bouton).
///
/// **La goutte du Sang est rouge sang, la flamme du Proche va du jaune au rouge en passant par l'orange** : la SEULE
/// source de ces deux couleurs sur iOS. L'avatar, le profil, « Mes cercles », la carte et l'audience la lisent, et
/// l'indigo de marque n'y revient pas. `nil` : le niveau n'a pas de couleur à lui, son glyphe reste à l'encre de l'hôte.
public nonisolated struct CircleLevelPaint: Equatable, Sendable {
    public let colors: [Color]
    public let plate: Color
    public let tint: Color
    public let flickers: Bool

    public static func of(_ level: RelationLevel?) -> CircleLevelPaint? {
        switch level {
        case .blood:
            return CircleLevelPaint(colors: [MeeshyColors.errorStrong], plate: MeeshyColors.surfaceDarkRaised,
                                    tint: MeeshyColors.errorStrong, flickers: false)
        case .close:
            return CircleLevelPaint(colors: [MeeshyColors.warning, MeeshyColors.orange500, MeeshyColors.errorStrong],
                                    plate: MeeshyColors.surfaceDarkRaised, tint: MeeshyColors.orange500, flickers: true)
        case .friend, .acquaintance, .community, .public, .none:
            return nil
        }
    }

    /// L'encre du glyphe : un aplat, ou le dégradé de haut en bas.
    public var ink: LinearGradient {
        LinearGradient(colors: colors.count > 1 ? colors : colors + colors, startPoint: .top, endPoint: .bottom)
    }
}

public extension PostVisibility {
    /// Le cercle dont cette audience porte la couleur ; `nil` pour les autres, qui gardent l'encre de l'hôte.
    nonisolated var paintedCircle: RelationLevel? {
        switch self {
        case .close: return .close
        case .blood: return .blood
        case .public, .community, .acquaintances, .friends, .except, .only, .private: return nil
        }
    }
}

/// Un glyphe de cercle ou d'audience, dans SES couleurs quand il en a, à l'encre `plain` de l'hôte sinon. La taille
/// vient de l'hôte (`font`, ou `side` pour un cadre). La flamme du Proche vacille un instant puis se repose : rien ne
/// tourne entre deux vacillements, ni hors de l'écran, ni en mouvement réduit, ni en économie d'énergie. Décoratif :
/// l'hôte dit le cercle.
public struct CircleLevelGlyph: View {
    private let symbol: String
    private let paint: CircleLevelPaint?
    private let plain: Color
    private let side: CGFloat?

    public init(level: RelationLevel, side: CGFloat? = nil, plain: Color = .white) {
        self.init(symbol: AvatarCircleBadge.glyph(level), paint: .of(level), side: side, plain: plain)
    }

    public init(audience: PostVisibility, side: CGFloat? = nil, plain: Color) {
        self.init(symbol: audience.icon, paint: .of(audience.paintedCircle), side: side, plain: plain)
    }

    private init(symbol: String, paint: CircleLevelPaint?, side: CGFloat?, plain: Color) {
        self.symbol = symbol
        self.paint = paint
        self.side = side
        self.plain = plain
    }

    public var body: some View {
        inked
            .modifier(CircleFlameFlicker(isOn: paint?.flickers ?? false))
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private var inked: some View {
        if let paint {
            sized.foregroundStyle(paint.ink)
        } else {
            sized.foregroundStyle(plain)
        }
    }

    @ViewBuilder
    private var sized: some View {
        if let side {
            Image(meeshySymbol: symbol).resizable().scaledToFit().frame(width: side, height: side)
        } else {
            Image(meeshySymbol: symbol)
        }
    }
}

// MARK: - Le vacillement de la flamme

/// Les valeurs du vacillement, les mêmes que sur Android : 0,9 s de mouvement, puis 2,4 s sans rien peindre.
nonisolated enum CircleFlameFlickerLaw {
    struct Beat: Equatable, Sendable {
        let lean: Double
        let seconds: Double
    }

    static let beats = [Beat(lean: 1, seconds: 0.18), Beat(lean: -0.7, seconds: 0.2), Beat(lean: 0.5, seconds: 0.18),
                        Beat(lean: -0.3, seconds: 0.18), Beat(lean: 0, seconds: 0.16)]
    static let restSeconds = 2.4
    static let maxDegrees = 5.0
    static let stretch = 0.08

    static func runs(isOn: Bool, reduceMotion: Bool, lowPower: Bool) -> Bool {
        isOn && !reduceMotion && !lowPower
    }
}

private struct CircleFlameFlicker: ViewModifier {
    let isOn: Bool

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @State private var lean = 0.0

    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    @ViewBuilder
    func body(content: Content) -> some View {
        if isOn, !reduceMotion {
            content
                .scaleEffect(x: 1, y: 1 + CircleFlameFlickerLaw.stretch * abs(lean), anchor: .bottom)
                .rotationEffect(.degrees(CircleFlameFlickerLaw.maxDegrees * lean), anchor: .bottom)
                .task { await flicker() }
        } else {
            content
        }
    }

    private func flicker() async {
        while !Task.isCancelled {
            if CircleFlameFlickerLaw.runs(isOn: isOn, reduceMotion: reduceMotion,
                                          lowPower: ProcessInfo.processInfo.isLowPowerModeEnabled) {
                for beat in CircleFlameFlickerLaw.beats {
                    withAnimation(.easeInOut(duration: beat.seconds)) { lean = beat.lean }
                    guard await pause(beat.seconds) else { return }
                }
            }
            guard await pause(CircleFlameFlickerLaw.restSeconds) else { return }
        }
    }

    private func pause(_ seconds: Double) async -> Bool {
        do {
            try await Task.sleep(for: .seconds(seconds))
            return true
        } catch {
            return false
        }
    }
}
