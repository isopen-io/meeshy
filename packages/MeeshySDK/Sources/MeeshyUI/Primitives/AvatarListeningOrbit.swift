import SwiftUI

// MARK: - Ce qu'une personne écoute, en orbite AUTOUR de son avatar (#19854)
//
// Le bandeau posé en bas du cercle (#16755) couvrait le visage et se lisait mal. L'écoute tourne désormais AUTOUR de
// l'avatar, au-delà de l'anneau de story, sans rien recouvrir : le texte suit un cercle et le cercle tourne lentement.
// Sous Réduire les animations, il reste immobile, le début en haut.

/// Le mouvement de l'orbite et ce qui tient sur son tour. Sa géométrie — la police, le rayon, le carré, la portée, et
/// le seuil sous lequel elle ne tourne pas — vient de la loi des badges d'avatar (`AvatarBadgeLayout`).
public nonisolated enum AvatarListeningOrbitLayout {
    /// Un tour complet, en secondes : assez lent pour se lire en suivant.
    public static let turnDuration: Double = 14
    /// La part du tour laissée vide entre la fin et le début du texte.
    public static let closingGap: CGFloat = 0.12

    /// Les caractères qui tiennent sur le tour, la fin laissée vide ; un texte trop long se termine par « … ».
    public static func fitted(_ characters: [Character], widths: [CGFloat], circumference: CGFloat,
                              ellipsisWidth: CGFloat) -> [Character] {
        let room = circumference * (1 - closingGap)
        guard widths.reduce(0, +) > room else { return characters }
        let kept = zip(characters, widths).reduce(into: (chars: [Character](), used: CGFloat(0))) { acc, pair in
            guard acc.used + pair.1 + ellipsisWidth <= room else { return }
            acc.chars.append(pair.0)
            acc.used += pair.1
        }
        return kept.chars + ["…"]
    }
}

/// L'orbite, posée par-dessus un avatar d'EMPREINTE `avatarSize` (`.overlay`) : elle déborde du cercle sans le couvrir,
/// au-delà de l'anneau de story et de ce qu'une décoration peint (`outerRadius`). Sous le seuil de la loi, elle ne se
/// dessine pas : l'écoute reste DITE à VoiceOver.
public struct AvatarListeningOrbit: View {
    let listening: AvatarListening
    let avatarSize: CGFloat
    let outerRadius: CGFloat?

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @State private var isTurning = false

    public init(listening: AvatarListening, avatarSize: CGFloat, outerRadius: CGFloat? = nil) {
        self.listening = listening
        self.avatarSize = avatarSize
        self.outerRadius = outerRadius
    }

    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    public var body: some View {
        let layout = AvatarBadgeLayout(footprint: avatarSize, outerRadius: outerRadius)
        return Group {
            if layout.drawsOrbit {
                turningRing(layout)
            } else {
                Color.clear
            }
        }
        .frame(width: avatarSize, height: avatarSize)
        .allowsHitTesting(false)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(listening.spoken)
        .accessibilityIdentifier("avatar.listening")
        .transition(.opacity)
    }

    private func turningRing(_ layout: AvatarBadgeLayout) -> some View {
        ring(fontSize: layout.orbitFontSize, radius: layout.orbitRadius)
            .frame(width: layout.orbitSide, height: layout.orbitSide)
            .rotationEffect(.degrees(isTurning ? 360 : 0))
            .animation(reduceMotion ? nil : .linear(duration: AvatarListeningOrbitLayout.turnDuration)
                .repeatForever(autoreverses: false), value: isTurning)
            .onAppear { isTurning = !reduceMotion }
    }

    private func ring(fontSize: CGFloat, radius: CGFloat) -> some View {
        let ink = colorScheme == .dark ? MeeshyColors.indigo100 : MeeshyColors.indigo700
        let text = "\(listening.glyph) \(listening.text)"
        return Canvas { canvas, size in
            let context = canvas
            let font = Font.system(size: fontSize, weight: .semibold, design: .rounded)
            let resolve = { (character: Character) -> GraphicsContext.ResolvedText in
                var glyph = context.resolve(Text(String(character)).font(font))
                glyph.shading = .color(ink)
                return glyph
            }
            let unbounded = CGSize(width: CGFloat.infinity, height: CGFloat.infinity)
            let characters = Array(text)
            let widths = characters.map { resolve($0).measure(in: unbounded).width }
            let shown = AvatarListeningOrbitLayout.fitted(characters, widths: widths, circumference: 2 * .pi * radius,
                                                         ellipsisWidth: resolve("…").measure(in: unbounded).width)
            let center = CGPoint(x: size.width / 2, y: size.height / 2)
            _ = shown.reduce(CGFloat(0)) { travelled, character in
                let glyph = resolve(character)
                let width = glyph.measure(in: unbounded).width
                let angle = (travelled + width / 2) / radius
                var placed = context
                placed.translateBy(x: center.x, y: center.y)
                placed.rotate(by: .radians(Double(angle)))
                placed.draw(glyph, at: CGPoint(x: 0, y: -radius), anchor: .center)
                return travelled + width
            }
        }
    }
}
