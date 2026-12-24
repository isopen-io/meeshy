import SwiftUI
import MeeshySDK

// MARK: - Les contrôles de la vue Stickers à plat (#23116)

/// **La recherche unique**, en tête de la vue : par le titre et par le sens.
struct StickerFlatSearchField: View {
    @Binding var query: String
    /// L'invite d'un fournisseur qui l'impose (« Search KLIPY ») ; sinon celle des stickers.
    var prompt: String? = nil

    static var stickersPrompt: String {
        String(localized: "sticker.flat.search.prompt", defaultValue: "Chercher : un mot, une humeur", bundle: .module)
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: "magnifyingglass")
                .meeshyScaledFont(13, weight: .semibold)
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            TextField(prompt ?? Self.stickersPrompt, text: $query)
                .meeshyScaledFont(14)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .accessibilityIdentifier(StickerAccessibilityID.catalogueSearchField)
            if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(.secondary)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(String(localized: "sticker.sheet.search.clear",
                                           defaultValue: "Effacer la recherche", bundle: .module))
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .frame(minHeight: 44)
        .background(Color.primary.opacity(MeeshyOpacity.subtle), in: Capsule())
    }
}

/// **Le filtre de catégorie** : un menu, la catégorie choisie dans son titre,
/// à l'accent de l'hôte.
struct StickerCategoryMenu: View {
    let categories: [String]
    let current: String?
    let accent: Color
    let title: (String) -> String
    let onChoose: (String?) -> Void

    private var all: String {
        String(localized: "sticker.flat.filter.all", defaultValue: "Toutes les catégories", bundle: .module)
    }

    var body: some View {
        Menu {
            Button(all) { onChoose(nil) }
            ForEach(categories, id: \.self) { mood in
                Button(title(mood)) { onChoose(mood) }
            }
        } label: {
            HStack(spacing: MeeshySpacing.xs) {
                Image(systemName: "line.3.horizontal.decrease.circle")
                Text(current.map(title) ?? all)
                Image(systemName: "chevron.down").imageScale(.small)
            }
            .font(MeeshyFont.relative(13, weight: .semibold, design: .rounded))
            .foregroundStyle(accent)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .accessibilityLabel(String(localized: "sticker.flat.filter.label", defaultValue: "Catégorie", bundle: .module))
        .accessibilityValue(current.map(title) ?? all)
    }
}

/// **« Plus de stickers »** : une ligne simple en fin de liste, qui ouvre la boutique de l'hôte.
struct StickerShopRow: View {
    let accent: Color
    let onOpen: () -> Void

    var body: some View {
        Button {
            onOpen()
        } label: {
            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: "bag.fill")
                Text(String(localized: "sticker.flat.shop.more", defaultValue: "Plus de stickers", bundle: .module))
                Spacer(minLength: 0)
                Image(systemName: "chevron.forward").imageScale(.small)
            }
            .font(MeeshyFont.relative(14, weight: .semibold, design: .rounded))
            .foregroundStyle(accent)
            .frame(maxWidth: .infinity, minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(StickerAccessibilityID.tab("shop"))
    }
}
