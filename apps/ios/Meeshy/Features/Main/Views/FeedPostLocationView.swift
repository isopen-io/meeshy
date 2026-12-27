import SwiftUI
import MapKit
import MeeshySDK
import MeeshyUI

/// Surfaces « position » d'un post ou d'un réel du feed (constat user
/// 2026-07-30 : la position d'un post était décodée puis JETÉE au passage
/// domaine — aucune carte, aucun indicateur nulle part).
///
/// Deux rendus, même véhicule `SharedPlace` que message/commentaire/story :
/// - `FeedPostLocationSticker` — pill compacte (pin + nom), même langage
///   visuel que la pastille de story (`StoryLocationLayer` : pin `error`,
///   fond `indigo50`, texte `indigo900`), cliquable → plein écran.
/// - `FeedPostLocationMapCard` — carte statique pleine largeur pour un post
///   « position seule » : le texte du post s'affiche EN OVERLAY sur la carte
///   et le sticker reste posé dessus pour ouvrir le lieu (directive user
///   2026-07-30). Vignette via `LocationMapThumbnailProviding` — JAMAIS de
///   MKMapView vivante dans une cellule de liste (précédent
///   LocationMessageView, flake Metal résolu par la vignette statique).
///
/// La pastille répond au toucher comme la carte d'une publication (`OpensCard`, #25071) : elle s'enfonce, puis ouvre
/// le lieu au toucher franc, dans un post, un réel, un commentaire de post ou de scène.
struct FeedPostLocationSticker: View {
    let place: SharedPlace
    let onTap: () -> Void

    var body: some View {
        FeedPostLocationStickerFace(place: place)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(FeedPostLocationStickerFace.label(of: place))
            .accessibilityHint(String(
                localized: "feed.location.open.hint",
                defaultValue: "Ouvre le lieu sur la carte",
                bundle: .main
            ))
            .contentShape(Capsule())
            .modifier(OpensCard(onOpen: onTap))
            .modifier(MediaZoomSource.place(place, cornerRadius: MeeshyRadius.lg))
    }
}

/// Le visage de la pastille, sans toucher : la carte pleine le pose sur sa vignette, qui ouvre déjà le même lieu.
struct FeedPostLocationStickerFace: View {
    let place: SharedPlace

    var body: some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            Image(meeshySymbol: MeeshySymbol.pin)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(MeeshyColors.error)
            Text(Self.label(of: place))
                .font(.footnote.weight(.semibold))
                .foregroundStyle(MeeshyColors.indigo900)
                .lineLimit(1)
        }
        .padding(.horizontal, MeeshySpacing.smPlus)
        .padding(.vertical, MeeshySpacing.xsPlus)
        .meeshyGlass(in: Capsule(), tone: .onLight, tint: MeeshyColors.indigo50)
    }

    static func label(of place: SharedPlace) -> String {
        if let name = place.name, !name.isEmpty { return name }
        if let address = place.address, !address.isEmpty { return address }
        return String(localized: "feed.location.shared", defaultValue: "Position partagée", bundle: .main)
    }
}

struct FeedPostLocationMapCard: View {
    let place: SharedPlace
    /// Texte du post posé en overlay bas sur la carte (post « position
    /// seule ») — déjà résolu par le Prisme (`displayContent`/équivalent).
    let overlayText: String?
    var overlayLanguage: String? = nil
    let onOpen: () -> Void
    var thumbnailProvider: any LocationMapThumbnailProviding = LocationMapThumbnailProvider()

    @Environment(\.colorScheme) private var colorScheme
    @State private var thumbnail: UIImage?

    private static let cardHeight: CGFloat = 190

    var body: some View {
        // La vignette (640 pt de large) vit en OVERLAY d'une base flexible :
        // en enfant direct, son `.scaledToFill()` gonflait la largeur de la
        // carte au-delà du conteneur dès que celui-ci était plus étroit que
        // 640 pt (volet feed iPad : tout le post débordait hors écran).
        Color.clear
            .frame(height: Self.cardHeight)
            .frame(maxWidth: .infinity)
            .overlay { mapLayer }
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous))
            .overlay(alignment: .bottomLeading) {
                if let overlayText, !overlayText.isEmpty {
                    textScrim(overlayText)
                }
            }
            .overlay(alignment: .topLeading) {
                FeedPostLocationStickerFace(place: place)
                    .padding(MeeshySpacing.smPlus)
            }
            .contentShape(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous))
            .accessibilityElement(children: .combine)
            .accessibilityHint(String(
                localized: "feed.location.open.hint",
                defaultValue: "Ouvre le lieu sur la carte",
                bundle: .main
            ))
            .modifier(OpensCard(onOpen: onOpen))
            .modifier(MediaZoomSource.place(place, cornerRadius: MeeshyRadius.md))
            .task(id: colorScheme) {
                thumbnail = await thumbnailProvider.thumbnail(
                    coordinate: place.clLocationCoordinate,
                    size: CGSize(width: 640, height: Self.cardHeight),
                    isDark: colorScheme == .dark
                )
            }
    }

    @ViewBuilder
    private var mapLayer: some View {
        if let thumbnail {
            Image(uiImage: thumbnail)
                .resizable()
                .scaledToFill()
        } else {
            // Placeholder shimmer-free : fond teinté + pin — la vignette
            // arrive du cache NSCache en un aller sur les cellules déjà vues.
            ZStack {
                MeeshyColors.indigo100.opacity(colorScheme == .dark ? 0.15 : 1)
                Image(meeshySymbol: MeeshySymbol.pin)
                    .font(.title2)
                    .foregroundStyle(MeeshyColors.indigo400)
            }
        }
    }

    private func textScrim(_ text: String) -> some View {
        Text(text)
            .font(.subheadline.weight(.medium))
            .foregroundStyle(Color.white)
            .modifier(SpokenLanguage(overlayLanguage))
            .lineLimit(4)
            .multilineTextAlignment(.leading)
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.smPlus)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                LinearGradient(
                    colors: [.black.opacity(0), .black.opacity(0.55)],
                    startPoint: .top, endPoint: .bottom
                )
            )
    }
}
