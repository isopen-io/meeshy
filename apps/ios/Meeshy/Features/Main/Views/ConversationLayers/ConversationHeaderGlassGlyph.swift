import SwiftUI
import MeeshyUI

// MARK: - Le glyphe des icônes de l'en-tête de conversation (#17095)

/// LE gabarit de toute icône de l'en-tête : un cercle de verre INTERACTIF de
/// 28 pt teinté à l'accent de la conversation, sur une cible de 44 pt. C'est le
/// gabarit du bouton d'appel, extrait pour que l'appel, la loupe, la porte de
/// l'aperçu, le partage et la fermeture de l'invité répondent au doigt de la
/// même façon : le verre réagit dès le toucher (iOS 26), la surbrillance du
/// `Button` ou du `Menu` qui le porte fait le reste en deçà.
///
/// Struct NOMINALE : le type structurel du glyphe (opaques `meeshyGlass` +
/// `meeshyTapTarget`) reste scopé à ce body au lieu de gonfler le mangled name
/// du bouton hôte — dont le décodage récursif a déjà débordé la pile du main
/// thread au premier rendu sur appareil.
///
/// Les capsules de l'en-tête (retour, puce de mode) posent la MÊME surface par
/// `ConversationHeaderGlassSurface` : le verre du kit (#21691), à 28 pt
/// — taille que le kit n'a pas, d'où ce gabarit plutôt qu'un `MeeshyGlassButton`,
/// qui est un `Button` et ne peut pas servir de libellé au `Menu` de l'appel.
struct ConversationHeaderGlassGlyph: View {
    static let diameter: CGFloat = MeeshyControlSize.small
    static let glassTintOpacity: Double = 0.4
    static let isGlassInteractive = true

    let systemName: String
    let accentColor: String
    let secondaryColor: String

    var body: some View {
        Image(systemName: systemName)
            .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold))
            .modifier(DiscGlyphScale())
            .foregroundStyle(
                LinearGradient(
                    colors: [Color(hex: accentColor), Color(hex: secondaryColor)],
                    startPoint: .topLeading, endPoint: .bottomTrailing
                )
            )
            // Le verre DOIT précéder `.meeshyTapTarget()` : il est
            // un Circle dimensionné aux bornes COURANTES de la vue — appliqué
            // après le `.frame(minWidth: 44…)` de la cible, il se dessinerait à 44 pt.
            .frame(width: Self.diameter, height: Self.diameter)
            .modifier(ConversationHeaderGlassSurface(shape: Circle(), accentHex: accentColor))
            .meeshyTapTarget()
    }
}

/// La surface de verre de l'en-tête : le verre du kit, interactif, teinté à
/// l'accent de la conversation. Un seul site pour le glyphe, le retour et la
/// puce de mode.
struct ConversationHeaderGlassSurface<S: Shape>: ViewModifier {
    let shape: S
    let accentHex: String

    func body(content: Content) -> some View {
        content.meeshyGlass(in: shape, tone: .theme, tint: Color(hex: accentHex).opacity(ConversationHeaderGlassGlyph.glassTintOpacity), isInteractive: ConversationHeaderGlassGlyph.isGlassInteractive)
    }
}
