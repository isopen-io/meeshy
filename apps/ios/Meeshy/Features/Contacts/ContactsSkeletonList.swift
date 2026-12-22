import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le squelette d'une ligne du hub Contacts (avatar et deux lignes), composé des atomes de K38
/// (`MeeshySkeleton`) : leur reflet unique suit K26 et s'arrête sous « Réduire les animations ».
/// Mêmes mesures que la ligne vivante, pour que le rythme vertical survive à l'échange.
private struct ContactsSkeletonRow: View {
    private let accentColor: String
    private var theme: ThemeManager { ThemeManager.shared }

    init(accentColor: String) {
        self.accentColor = accentColor
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.md) {
            MeeshySkeleton(shape: .circle(diameter: Double(MeeshyControlSize.tapTarget)))
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                MeeshySkeleton(shape: .line(widthRatio: 0.55))
                MeeshySkeleton(shape: .line(widthRatio: 0.35))
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.sm)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.md)
                .fill(theme.surfaceGradient(tint: accentColor))
        )
        .accessibilityHidden(true)
    }
}

/// Cold-start skeleton for the Contacts hub — replaces the full-screen
/// `ProgressView()` on an empty cache (`loadState == .loading && items.isEmpty`)
/// across `ContactsListTab`, `CallsTab`, and `BlockedTab`. Per the Instant App
/// bible: skeleton rows on an empty cache, never a bare spinner.
///
/// `accentColor` defaults to the brand indigo — the same tint every one of
/// these tabs already uses for its `ProgressView().tint(...)`.
struct ContactsSkeletonList: View {
    private let count: Int
    private let accentColor: String

    init(count: Int = 5, accentColor: String = MeeshyColors.brandPrimaryHex) {
        self.count = count
        self.accentColor = accentColor
    }

    var body: some View {
        VStack(spacing: MeeshySpacing.md) {
            ForEach(0..<count, id: \.self) { _ in
                ContactsSkeletonRow(accentColor: accentColor)
            }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.lg)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(String(localized: "contacts.skeleton.loading", defaultValue: "Chargement en cours", bundle: .main))
    }
}

#if DEBUG
struct ContactsSkeletonList_Previews: PreviewProvider {
    static var previews: some View {
        Group {
            ContactsSkeletonList()
                .preferredColorScheme(.light)
            ContactsSkeletonList()
                .preferredColorScheme(.dark)
        }
    }
}
#endif
