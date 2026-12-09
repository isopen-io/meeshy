import SwiftUI
import MeeshySDK

/// **La case d'un sticker de pack dans la feuille** (#9190, #23048) : sa
/// vignette, le geste qui le remet à l'hôte, et ce que le lecteur d'écran en
/// dit. Un complément de la moitié reçue porte le signe des stickers à deux :
/// c'est lui qui explique pourquoi la case est en tête de son pack.
struct StickerPackCell: View {
    let pack: StickerPack
    let item: StickerPackItem
    let side: CGFloat
    let completes: Bool
    let onPick: () -> Void

    var body: some View {
        Button {
            HapticFeedback.medium()
            onPick()
        } label: {
            StickerPackCellArtwork(item: item, side: side)
                .frame(width: side, height: side)
                .overlay(alignment: .topTrailing) {
                    if completes { StickerPairSign() }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(item.title)
        .accessibilityValue(completes ? Self.completesValue : "")
        .accessibilityIdentifier(StickerAccessibilityID.pack(pack.slug, item: item.id))
    }

    private static var completesValue: String {
        String(localized: "sticker.sheet.pack.completes", defaultValue: "Complète le sticker reçu", bundle: .module)
    }
}

/// **La vignette d'un sticker de pack dans la feuille** (#9210, #22862).
///
/// Trois formes, de la plus vivante à la plus simple : le FILM que son
/// créateur a déposé, joué par `StickerPackFilmView` ; le fichier ANIMÉ d'un
/// sticker cinématique, décodé hors du fil principal et borné à la case ;
/// l'IMAGE fixe. L'image tient la case dans les trois cas, le temps que le
/// film ou l'animation arrive : la case n'est jamais vide. L'état décodé vit
/// dans la case, et part avec elle au défilement et à la fermeture de la
/// feuille.
struct StickerPackCellArtwork: View {
    let item: StickerPackItem
    let side: CGFloat

    var body: some View {
        if let film = item.film {
            StickerPackFilmView(film: film) { still }
        } else if item.isAnimated {
            AnimatedCachedImage(urlString: MeeshyConfig.resolveMediaURL(item.fileUrl)?.absoluteString ?? item.fileUrl,
                                pointSize: side) {
                still
            }
        } else {
            still
        }
    }

    private var still: some View {
        CachedAsyncImage(url: item.fileUrl,
                         targetSize: CGSize(width: side, height: side),
                         showsStatusOverlays: false,
                         autoLoad: true) {
            Text(item.emoji).font(.system(size: 40))
        }
        .scaledToFit()
    }
}
