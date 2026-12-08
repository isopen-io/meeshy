import SwiftUI
import MeeshyUI

/// **La carte d'une collection choisie** (écran P2, #22445) : son nom, ses
/// médias, et — quand plusieurs albums portent ce nom — qu'ils sont réunis ici.
struct ComposerGalleryCollectionCard: View {
    let collection: ComposerGalleryCollection
    let total: Int?
    let tint: Color

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
            Text(Self.headline(collection: collection, total: total))
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                .foregroundStyle(Color.primary)
            if collection.identifiers.count > 1 {
                Text(Self.mergedLine(count: collection.identifiers.count, title: collection.title))
                    .font(MeeshyFont.relative(MeeshyFont.smallSize))
                    .foregroundStyle(Color.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(MeeshySpacing.smPlus)
        .background(MeeshyRadius.card(MeeshyRadius.smPlus).fill(MeeshyColors.controlFill(isDark: colorScheme == .dark)))
        .padding(.horizontal, MeeshySpacing.smPlus)
        .padding(.top, MeeshySpacing.sm)
        .accessibilityElement(children: .combine)
    }

    static func headline(collection: ComposerGalleryCollection, total: Int?) -> String {
        guard let total else { return collection.title }
        let items = String(localized: "composer.gallery.items", defaultValue: "\(total) éléments", bundle: .main)
        return "\(collection.title) · \(items)"
    }

    static func mergedLine(count: Int, title: String) -> String {
        String(localized: "composer.gallery.merged", defaultValue: "\(count) albums « \(title) » réunis en une collection", bundle: .main)
    }
}
