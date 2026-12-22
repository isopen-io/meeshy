import SwiftUI
import MeeshySDK

/// **La pastille de couleur des outils de scène** — UN dessin pour le trait et
/// pour le texte. La choisie grossit et prend un anneau blanc ; la rangée qui la
/// porte garde 4 pt de marge pour que cet agrandissement ne soit pas rogné.
struct StoryColorDot: View {
    let hex: String
    let selected: Bool
    let size: CGFloat

    static let selectedScale: CGFloat = 1.1

    var body: some View {
        Circle()
            .fill(Color(hex: hex))
            .frame(width: size, height: size)
            .overlay(Circle().stroke(Color.white, lineWidth: selected ? 3 : 0).padding(1))
            .overlay(Circle().stroke(Color.black.opacity(0.15), lineWidth: 0.5))
            .scaleEffect(selected ? Self.selectedScale : 1)
            .meeshyMotion(.rise, value: selected)
    }
}
