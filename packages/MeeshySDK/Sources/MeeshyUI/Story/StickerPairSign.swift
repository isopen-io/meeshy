import SwiftUI

/// **Le signe discret d'un sticker qui se joue à deux** (#22810, #23048,
/// `docs/product/stickers-a-deux.md`).
///
/// Posé au coin d'une case : sur une moitié du catalogue, il dit qu'elle
/// appelle sa complémentaire ; sur un sticker de pack placé en tête, il dit
/// qu'il complète la moitié reçue. Un seul dessin pour les deux pages : le
/// même signe, le même sens. Le lecteur d'écran lit la valeur de la case, pas
/// ce signe.
public struct StickerPairSign: View {
    public init() {}

    public var body: some View {
        Image(systemName: "person.2.fill")
            .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
            .foregroundStyle(.secondary)
            .padding(MeeshySpacing.xs)
            .accessibilityHidden(true)
    }
}
