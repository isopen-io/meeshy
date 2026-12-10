import SwiftUI
import UIKit
import MeeshySDK

// MARK: - La plaque d'un Instant du catalogue (#22816, #23220)

/// **La plaque qu'un dessin du catalogue porte** : la donnée nommée en haut,
/// sa valeur en grand, son compagnon en petit, sur une étiquette blanche posée
/// au bas du dessin. Elle se dessine à la taille de la case : la même vue sert
/// la grille, l'image qui part et la bulle qui la reçoit. Sans valeur, rien.
public struct StickerInstantPlateView: View {
    private let top: String?
    private let value: String?
    private let detail: String?
    private let side: CGFloat

    public init(slots: [String: String], side: CGFloat) {
        let plate = StickerInstantPlate.of(slots)
        top = plate[StickerInstantPlate.top]
        value = plate[StickerInstantPlate.value]
        detail = plate[StickerInstantPlate.detail]
        self.side = side
    }

    public var body: some View {
        if let value {
            VStack(spacing: 0) {
                if let top { line(top.uppercased(), ratio: 0.075, weight: .semibold, opacity: 0.6) }
                line(value, ratio: 0.15, weight: .heavy, opacity: 1)
                if let detail { line(detail, ratio: 0.075, weight: .medium, opacity: 0.7) }
            }
            .padding(.horizontal, side * 0.05)
            .padding(.vertical, side * 0.025)
            .background(RoundedRectangle(cornerRadius: side * 0.08, style: .continuous).fill(Color.white))
            .shadow(color: .black.opacity(0.18), radius: side * 0.02, y: side * 0.01)
            .frame(maxWidth: side * 0.86)
            .frame(width: side, height: side, alignment: .bottom)
            .padding(.bottom, side * 0.04)
            .accessibilityElement(children: .combine)
        }
    }

    /// La plaque fait partie du DESSIN : sa lettre suit la taille du sticker, jamais Dynamic Type, comme
    /// l'image qui part l'incruste.
    private static func artwork(_ size: CGFloat, weight: Font.Weight) -> Font {
        Font.system(size: size, weight: weight, design: .rounded)
    }

    private func line(_ text: String, ratio: CGFloat, weight: Font.Weight, opacity: Double) -> some View {
        Text(text)
            .font(Self.artwork(side * ratio, weight: weight))
            .foregroundStyle(MeeshyColors.indigo950.opacity(opacity))
            .lineLimit(1)
            .minimumScaleFactor(0.5)
    }
}

/// **L'image qui part** porte sa plaque : un lecteur qui ne connaît pas les emplacements voit ce que l'auteur a écrit.
public enum StickerInstantPlateImage {
    @MainActor
    public static func plated(_ image: UIImage, slots: [String: String]) -> UIImage {
        guard !StickerInstantPlate.of(slots).isEmpty else { return image }
        let side = max(image.size.width, image.size.height)
        let renderer = ImageRenderer(content: ZStack {
            Image(uiImage: image).resizable().scaledToFit()
            StickerInstantPlateView(slots: slots, side: side)
        }.frame(width: side, height: side))
        renderer.scale = image.scale
        return renderer.uiImage ?? image
    }
}
