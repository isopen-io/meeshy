import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Le verre d'une personne

/// Le verre des cartes de suggestion de la vue Amis (#21354) : le verre du kit, lavé d'une teinte — celle de la
/// personne. Les amis et les demandes, eux, sont des lignes plates (#22108). Sous « réduire la transparence », le kit
/// le rend plein. À poser en dernier, après la taille.
struct FriendsGlass: ViewModifier {
    let tint: Color
    var cornerRadius: CGFloat = MeeshyRadius.lg

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        content
            .clipShape(shape)
            .meeshyGlass(in: shape, tone: .theme, tint: tint.opacity(MeeshyOpacity.strong))
    }
}

// MARK: - La bannière d'une personne proposée

/// L'en-tête d'une carte de suggestion : la photo de bannière quand elle existe, sinon la bannière de design
/// équipée, sinon le dégradé de la teinte ; le cadre équipé se pose par-dessus. Décorative, rien ne s'y touche.
struct FriendSuggestionBanner: View, Equatable {
    let bannerUrl: String?
    let decor: ServedProfileDecor
    let accentColor: String
    let isDark: Bool
    let height: CGFloat

    static func == (lhs: FriendSuggestionBanner, rhs: FriendSuggestionBanner) -> Bool {
        lhs.bannerUrl == rhs.bannerUrl && lhs.decor == rhs.decor && lhs.accentColor == rhs.accentColor
            && lhs.isDark == rhs.isDark && lhs.height == rhs.height
    }

    var body: some View {
        Color.clear
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .overlay { paint }
            .overlay { equippedFrame }
            .clipped()
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    @ViewBuilder
    private var paint: some View {
        switch ProfileDecorResolver.bannerPaint(photo: bannerUrl, decor: decor.banner) {
        case .photo(let url):
            CachedBannerImage(urlString: url, fallbackColor: accentColor, height: height)
        case .design(let design):
            BannerDesignView(design: design, isDark: isDark, accentHex: accentColor, animates: false)
        case .plain:
            LinearGradient(
                colors: [
                    Color(hex: accentColor).opacity(MeeshyOpacity.intense),
                    Color(hex: accentColor).opacity(MeeshyOpacity.medium)
                ],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
        }
    }

    @ViewBuilder
    private var equippedFrame: some View {
        if let design = ProfileDecorResolver.bannerFrame(decor.bannerFrame) {
            BannerFrameView(design: design, animates: false)
        }
    }
}

// MARK: - Les langues et le pays d'une personne proposée

/// Le drapeau du pays (quand il est servi), deux langues au plus, puis « +n ». Muette pour VoiceOver : l'hôte lit
/// le pays et TOUTES les langues en toutes lettres (`FriendSuggestionDressing.spokenSummary`).
struct FriendSuggestionChips: View, Equatable {
    let dressing: FriendSuggestionDressing

    static func == (lhs: FriendSuggestionChips, rhs: FriendSuggestionChips) -> Bool {
        lhs.dressing == rhs.dressing
    }

    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            if let flag = dressing.flag {
                Text(verbatim: flag)
                    .font(.footnote)
            }
            ForEach(dressing.shownLanguages, id: \.self) { code in
                MeeshyBadge(.code(code), kind: .accent, tint: Color(hex: dressing.accentColor), size: .s18)
            }
            if let overflow = dressing.overflowLabel {
                MeeshyBadge(.label(overflow), size: .s18)
            }
        }
        .lineLimit(1)
        .accessibilityHidden(true)
    }
}
