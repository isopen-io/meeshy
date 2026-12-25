import SwiftUI

/// **Un glyphe posé dans un disque de cote fixe grandit avec le texte, mais pas au-delà de son disque** (#26174). Aux tailles
/// d'accessibilité il débordait sur le bouton d'à côté : la cible reste de 44 pt, le nom se lit à voix haute.
struct DiscGlyphScale: ViewModifier {
    static let largest = DynamicTypeSize.xxxLarge

    func body(content: Content) -> some View {
        content.dynamicTypeSize(...Self.largest)
    }
}
