import SwiftUI
import MeeshyUI

/// LE TITRE DE LIEU, IMPRIMÉ SUR LA CARTE (#24074) : le nom de ce que la carte montre, posé à même le fond — ni
/// capsule, ni matériau. Un contour fin et une ombre le gardent lisible sur le plan comme sur le satellite. Il ne
/// prend pas le doigt ; VoiceOver le lit comme l'en-tête de la carte. Changer de lieu le fond d'un nom à l'autre.
struct UnifiedMapPlaceTitleView: View {
    let title: UnifiedMapPlaceTitle?
    /// Le fond est une image (satellite) : le titre s'écrit en clair quel que soit le thème.
    let isOverImagery: Bool

    @Environment(\.colorScheme) private var colorScheme

    static let fontSize: CGFloat = MeeshyFont.title3Size
    static let haloRadius: CGFloat = 1
    static let shadowRadius: CGFloat = 4
    static let minimumScale: CGFloat = 0.7

    var body: some View {
        ZStack {
            if let title {
                Text(verbatim: title.text)
                    .font(MeeshyFont.relative(Self.fontSize, weight: .heavy))
                    .foregroundStyle(ink)
                    .lineLimit(1)
                    .minimumScaleFactor(Self.minimumScale)
                    .shadow(color: halo, radius: Self.haloRadius)
                    .shadow(color: halo, radius: Self.haloRadius)
                    .shadow(color: halo.opacity(MeeshyOpacity.heavy), radius: Self.shadowRadius)
                    .id(title.text)
                    .transition(.opacity)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("unifiedMap.placeTitle")
            }
        }
        .frame(maxWidth: .infinity)
        .meeshyAnimation(.easeInOut(duration: UnifiedMapChrome.titleFade), reduced: nil, value: title)
        .allowsHitTesting(false)
    }

    private var writesLight: Bool { isOverImagery || colorScheme == .dark }

    private var ink: Color {
        writesLight ? MeeshyColors.onMedia : MeeshyColors.textPrimary(isDark: false)
    }

    private var halo: Color {
        writesLight ? MeeshyColors.plateauNoir : MeeshyColors.onMedia
    }
}
