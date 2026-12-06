import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La mini-carte d'un contenu Meeshy, posée sous une légende** (#19363) —
/// vignette 40 pt, type, auteur, une ligne de texte.
///
/// Variante COMPACTE de `ContentLinkCard`, mêmes données et même modèle
/// (`ContentLinkCardViewModel`, `ContentCardStore`) : la carte pleine monte
/// jusqu'à 420 pt de média en portrait, ce qui couvrirait la moitié de la scène
/// d'une story ou d'un réel sur un téléphone. Ici la scène reste visible ; le
/// flux s'ouvre au toucher, où le contenu se montre en entier.
///
/// Le seul geste qu'elle prend est le toucher d'un `Button`, borné à son cadre :
/// glisser, toucher pour avancer, appui long et double toucher restent au
/// lecteur partout ailleurs — et sur le squelette comme sur la ligne
/// « indisponible », qui n'ouvrent rien et laissent passer le doigt.
struct ContentLinkMiniCard: View {
    let phase: ContentLinkCardViewModel.Phase
    let onOpen: () -> Void

    var body: some View {
        switch phase {
        case .loading:
            ContentLinkMiniCardSkeleton()
        case .card(let card):
            Button(action: onOpen) { ContentLinkMiniCardRow(card: card) }
                .buttonStyle(.plain)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(ContentLinkMiniCardCopy.accessibilityLabel(for: card))
                .accessibilityHint(ContentLinkCardCopy.opensHint)
                .accessibilityAddTraits(.isButton)
                .accessibilityIdentifier("caption-content-card")
        case .unavailable(let kind):
            ContentLinkMiniCardUnavailable(kind: kind)
        case .fallback:
            EmptyView()
        }
    }
}

// MARK: - Mesures

enum ContentLinkMiniCardLayout {
    static let thumbnailSide: CGFloat = 40
    static let height: CGFloat = thumbnailSide + 2 * MeeshySpacing.sm
    static let maxWidth: CGFloat = ContentLinkCardLayout.maxWidth

    /// La place que la carte tient sous la légende : la même dans les trois
    /// états visibles, pour que rien ne saute à l'arrivée de la carte.
    static func reservedHeight(for phase: ContentLinkCardViewModel.Phase) -> CGFloat? {
        switch phase {
        case .loading, .card, .unavailable: return height
        case .fallback: return nil
        }
    }
}

// MARK: - Les mots

enum ContentLinkMiniCardCopy {
    /// « Réel · Amani Diallo ».
    static func headline(for card: ContentCard) -> String {
        "\(ContentLinkCardCopy.kind(card.kind)) · \(card.author.name)"
    }

    /// La ligne de texte : celle que le Prisme du lecteur a servie à la carte.
    static func line(for card: ContentCard) -> String? {
        let parts = [card.moodEmoji, card.text].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " ")
    }

    /// « Réel de Amani Diallo. Le coucher de soleil » — type, auteur, texte.
    static func accessibilityLabel(for card: ContentCard) -> String {
        [ContentLinkCardCopy.byAuthor(card.kind, author: card.author.name), line(for: card)]
            .compactMap { $0 }
            .joined(separator: ". ")
    }
}

// MARK: - Surface (sur la scène, jamais un aplat)

private struct ContentLinkMiniCardSurface: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(MeeshySpacing.sm)
            .frame(maxWidth: ContentLinkMiniCardLayout.maxWidth, alignment: .leading)
            .frame(height: ContentLinkMiniCardLayout.height)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)
                    .fill(.ultraThinMaterial)
                    .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)
                        .fill(MeeshyColors.mediaChromeFill))
            )
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous))
    }
}

// MARK: - La carte

private struct ContentLinkMiniCardRow: View {
    let card: ContentCard

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            ContentLinkMiniCardThumbnail(card: card)
            VStack(alignment: .leading, spacing: 2) {
                Text(ContentLinkMiniCardCopy.headline(for: card))
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                    .foregroundStyle(MeeshyColors.mediaChromeForeground)
                if let line = ContentLinkMiniCardCopy.line(for: card) {
                    Text(line)
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                        .foregroundStyle(MeeshyColors.mediaChromeSecondary)
                }
            }
            .lineLimit(1)
            .truncationMode(.tail)
            Spacer(minLength: 0)
            Image(systemName: card.kind.icon)
                .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .semibold))
                .foregroundStyle(MeeshyColors.mediaChromeSecondary)
        }
        .modifier(ContentLinkMiniCardSurface())
        .contentShape(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous))
    }
}

private struct ContentLinkMiniCardThumbnail: View {
    let card: ContentCard
    private let side = ContentLinkMiniCardLayout.thumbnailSide

    var body: some View {
        thumbnail
            .frame(width: side, height: side)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xs, style: .continuous))
    }

    @ViewBuilder
    private var thumbnail: some View {
        if let media = card.media {
            ProgressiveCachedImage(thumbHash: media.thumbHash, thumbnailUrl: nil, fullUrl: media.imageURL,
                                   autoLoad: true, targetSize: CGSize(width: side, height: side)) {
                MeeshyColors.mediaChromeFill
            }
            .aspectRatio(contentMode: .fill)
        } else if let emoji = card.moodEmoji {
            Text(emoji)
                .font(MeeshyFont.relative(MeeshyFont.titleSize))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(MeeshyColors.mediaChromeFill)
        } else {
            Image(systemName: card.kind.icon)
                .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .semibold))
                .foregroundStyle(MeeshyColors.mediaChromeForeground)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(MeeshyColors.mediaChromeFill)
        }
    }
}

// MARK: - Chargement (cache vide seulement) et indisponible

private struct ContentLinkMiniCardSkeleton: View {
    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            SkeletonShape(width: ContentLinkMiniCardLayout.thumbnailSide,
                          height: ContentLinkMiniCardLayout.thumbnailSide, cornerRadius: MeeshyRadius.xs)
            VStack(alignment: .leading, spacing: MeeshySpacing.xsPlus) {
                SkeletonShape(width: 120, height: 10, cornerRadius: MeeshyRadius.xxs)
                SkeletonShape(width: 180, height: 8, cornerRadius: MeeshyRadius.xxs)
            }
            Spacer(minLength: 0)
        }
        .modifier(ContentLinkMiniCardSurface())
        .allowsHitTesting(false)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ContentLinkCardCopy.loading)
    }
}

private struct ContentLinkMiniCardUnavailable: View {
    let kind: PostType?

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: kind?.icon ?? "link")
                .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .semibold))
                .frame(width: ContentLinkMiniCardLayout.thumbnailSide)
                .accessibilityHidden(true)
            Text(ContentLinkCardCopy.unavailable)
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                .lineLimit(1)
            Spacer(minLength: 0)
        }
        .foregroundStyle(MeeshyColors.mediaChromeSecondary)
        .modifier(ContentLinkMiniCardSurface())
        .allowsHitTesting(false)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("caption-content-card-unavailable")
    }
}
