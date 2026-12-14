import SwiftUI
import MeeshySDK

// MARK: - L'horloge vivante (#23432)

/// **Le cadran, sans ce qui bouge** : le fond, les graduations, le lieu en haut
/// et le mot en bas. Il ne dépend que de ce que l'auteur a saisi : l'événement
/// qui fait vivre l'heure ne le redessine pas.
struct StickerVivantDialFace: View, Equatable {
    let values: StickerVivantValues
    let side: CGFloat

    private var dial: CGFloat { side * 0.9 }

    var body: some View {
        ZStack {
            Circle().fill(StickerVivantInk.rgb(0xFFF7E8))
            Circle().strokeBorder(StickerVivantDialInk.ink, lineWidth: dial * 0.06)
            marks
            VStack(spacing: 0) {
                if let lieu = values(.lieu) {
                    StickerVivantLine(text: lieu.uppercased(), size: dial * 0.075, weight: .heavy,
                                      color: StickerVivantDialInk.ink.opacity(0.55))
                }
                Spacer(minLength: 0)
                if let texte = values(.texte) {
                    StickerVivantLine(text: texte, size: dial * 0.085, weight: .bold,
                                      color: StickerVivantDialInk.second, lines: 2)
                }
            }
            .frame(width: dial * 0.56, height: dial * 0.6)
        }
        .frame(width: dial, height: dial)
        .shadow(color: .black.opacity(0.2), radius: side * 0.025, y: side * 0.012)
    }

    private var marks: some View {
        ForEach(0..<12, id: \.self) { index in
            Capsule()
                .fill(StickerVivantDialInk.ink.opacity(index % 3 == 0 ? 1 : 0.45))
                .frame(width: dial * (index % 3 == 0 ? 0.03 : 0.018), height: dial * (index % 3 == 0 ? 0.08 : 0.05))
                .offset(y: -dial * 0.38)
                .rotationEffect(.degrees(Double(index) * 30))
        }
    }
}

/// **Ce que l'événement met à jour** : les aiguilles, et la trotteuse tant
/// que le mouvement est permis. Trois traits : c'est tout ce qui se redessine
/// à chaque seconde.
struct StickerVivantDialHands: View {
    let hands: StickerVivantClock.Hands
    let seconds: Bool
    let side: CGFloat

    private var dial: CGFloat { side * 0.9 }

    var body: some View {
        ZStack {
            hand(angle: hands.hour, length: dial * 0.24, width: dial * 0.05, color: StickerVivantDialInk.ink)
            hand(angle: hands.minute, length: dial * 0.36, width: dial * 0.035, color: StickerVivantDialInk.ink)
            if seconds {
                hand(angle: hands.second, length: dial * 0.4, width: dial * 0.014, color: StickerVivantDialInk.second)
            }
            Circle().fill(StickerVivantDialInk.ink).frame(width: dial * 0.07, height: dial * 0.07)
        }
        .frame(width: side, height: side)
    }

    /// Une aiguille part du centre : décalée de sa demi-longueur, elle tourne autour du centre du cadran.
    private func hand(angle: Double, length: CGFloat, width: CGFloat, color: Color) -> some View {
        Capsule()
            .fill(color)
            .frame(width: width, height: length)
            .offset(y: -length / 2)
            .rotationEffect(.degrees(angle))
    }
}

/// L'encre du cadran : celle des aiguilles, et le rouge de la trotteuse et du mot.
enum StickerVivantDialInk {
    static let ink = StickerVivantInk.rgb(0x1E1B4B)
    static let second = StickerVivantInk.rgb(0xE11D48)
}
