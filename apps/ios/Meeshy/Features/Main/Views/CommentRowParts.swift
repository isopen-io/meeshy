import SwiftUI
import MeeshySDK
import MeeshyUI

/// **The header of a comment row** — author, translation, time — one layout
/// for the post sheet, the post detail and the story viewer (#13133). A served
/// translation shows the original / translated chip pair; otherwise the host
/// may offer "Translate". Only the look (author styling, separators, time
/// format) follows the surface.
struct CommentAuthorHeader<Author: View, Offer: View, Time: View>: View {
    let comment: FeedComment
    let readerLanguages: [String]
    @Binding var showOriginal: Bool
    let metrics: LanguageFlagChip.Metrics
    let spacing: CGFloat
    let separatorFont: Font
    let separatorColor: Color
    let time: Time
    /// La ligne ne prend que la hauteur de son texte (#24713) : les puces de
    /// langue et « Traduire » gardent leur zone de toucher, qui déborde sans
    /// pousser le texte du commentaire.
    var hugsText = false
    /// Les langues suivent l'auteur (défaut). La rangée du fil les pose AVANT
    /// les réactions (#24827) et passe `false` : l'en-tête ne garde alors que
    /// l'auteur et l'heure.
    var showsLanguages = true
    @ViewBuilder let author: () -> Author
    @ViewBuilder let translationOffer: () -> Offer

    var body: some View {
        HStack(spacing: spacing) {
            author()
            if showsLanguages {
                CommentLanguageBlock(comment: comment, readerLanguages: readerLanguages, showOriginal: $showOriginal,
                                     metrics: metrics, hugsText: hugsText,
                                     leadingSeparator: { separator }, translationOffer: translationOffer)
            }
            separator
            time
        }
    }

    private var separator: some View {
        MetaSeparator().font(separatorFont).foregroundStyle(separatorColor)
    }

}

/// La ligne fine d'un commentaire (#24713) : ce qu'une zone de toucher de
/// `hitSide` rend à la ligne, de chaque côté, pour ne garder que la hauteur
/// d'une ligne de légende.
enum CommentLine {
    nonisolated static func trim(forHitSide hitSide: CGFloat) -> CGFloat {
        max(0, (hitSide - 20) / 2)
    }
}

/// **Le bloc des langues d'un commentaire** (#13133, #24827) — la paire de
/// puces quand une traduction est servie, sinon le drapeau d'origine et
/// « Traduire ». UNE loi, que l'en-tête pose après l'auteur et que la rangée du
/// fil pose juste avant les réactions.
struct CommentLanguageBlock<Separator: View, Offer: View>: View {
    let comment: FeedComment
    let readerLanguages: [String]
    @Binding var showOriginal: Bool
    let metrics: LanguageFlagChip.Metrics
    var hugsText = false
    @ViewBuilder let leadingSeparator: () -> Separator
    @ViewBuilder let translationOffer: () -> Offer

    var body: some View {
        if comment.hasServedTranslation {
            leadingSeparator()
            HStack(spacing: MeeshySpacing.xs) {
                CommentTranslationToggle(comment: comment, readerLanguages: readerLanguages,
                                         showOriginal: $showOriginal, metrics: metrics)
            }
            .padding(.vertical, hugsText ? -CommentLine.trim(forHitSide: metrics.hitSide) : 0)
        } else {
            if let origin = comment.originalLanguage, !origin.isEmpty {
                leadingSeparator()
                CommentLanguageFlag(code: origin, metrics: metrics)
            }
            translationOffer()
                .padding(.vertical, hugsText ? -CommentLine.trim(forHitSide: MeeshyControlSize.tapTarget) : 0)
        }
    }
}

/// **The language a comment is served in, when nothing translates it** (#16541)
/// — the Prism flag stays on every comment, as on a message bubble. Nothing to
/// switch to, so it is a label, not a control: the pair of chips takes over as
/// soon as a translation is served.
struct CommentLanguageFlag: View {
    let code: String
    let metrics: LanguageFlagChip.Metrics

    var body: some View {
        Text(LanguageFlagChip.flag(for: code))
            .font(metrics.flagFont(isActive: true))
            .accessibilityLabel(LanguageFlagChip.spokenName(for: code))
    }
}

/// **La taille du texte d'un commentaire** (#24744, #24745) — une loi pour la
/// feuille, le détail et le lecteur de story. Le palier de taille posé à l'envoi
/// s'applique à DEMI-ÉCART (`MessageTextScale.commentFactor`), et des emojis seuls
/// (quatre au plus) grossissent moitié moins que dans une bulle de message.
enum CommentTextLaw {
    static func fontSize(base: CGFloat, text: String, effectFlags: Int) -> CGFloat {
        let step = MessageEffectFlags(rawValue: UInt32(clamping: max(0, effectFlags))).textScaleStep
        let factor = CGFloat(MessageTextScale.commentFactor(step))
        let emojiSize = EmojiDetector.analyze(text).fontSize.map { max(base, $0 / 2) }
        return (emojiSize ?? base) * factor
    }
}

/// **The reactions of a comment** — four tight reactions (#24713), drawn as
/// GLYPHS (#24746), one control for the post sheet, the post detail and the
/// story viewer. A reaction of mine wears the accent and a FILLED glyph; one
/// nobody used stays discreet. The value that travels is still the emoji. The
/// heart keeps the like's vocabulary: the ACTION is its name ("Like" /
/// "Unlike"), the COUNT its value. A reaction locks while its tap is in flight,
/// and its glyph bounces when tapped; only the look follows the surface.
struct CommentReactionBar: View {
    struct Look {
        let accentColor: String
        let countColor: Color
        let glyphSize: CGFloat
        var shadowed = false
    }

    /// Ce que la rangée d'actions rend au-dessus et au-dessous d'elle : ses
    /// contrôles gardent leurs 44 pt de toucher, la ligne n'en occupe que 28.
    static let rowTrim: CGFloat = MeeshySpacing.sm

    let reactions: CommentReactionTally
    let look: Look
    let onReact: (String) -> Void

    var body: some View {
        HStack(spacing: 0) {
            ForEach(reactions.entries) { entry in
                CommentReactionChip(entry: entry, look: look, onReact: onReact)
            }
        }
        .fixedSize()
    }
}

/// **Quel glyphe dessine une réaction de commentaire** (#24746, directive
/// porteur) : un SF Symbol, plein quand la réaction est la mienne — la
/// forme change, pas seulement la couleur. `nil` : une réaction hors des quatre
/// garde son emoji.
nonisolated enum CommentReactionGlyph {
    private static let symbols: [String: (outline: String, filled: String)] = [
        MeeshyQuickReactions.heart: ("heart", "heart.fill"),
        "🤣": ("face.smiling", "face.smiling.inverse"),
        "👍": ("hand.thumbsup", "hand.thumbsup.fill"),
        "👎": ("hand.thumbsdown", "hand.thumbsdown.fill"),
    ]

    static func symbol(for emoji: String, isMine: Bool) -> String? {
        symbols[emoji].map { isMine ? $0.filled : $0.outline }
    }

    /// Le contour se dessine aussi appuyé que le cœur pour ❤️ 🤣 👍 ; le pouce
    /// négatif reste DISCRET (#24827) : il a un vrai effet sur le commentaire,
    /// et on ne le touche pas par mégarde.
    static func isDiscreet(_ emoji: String) -> Bool { emoji == "👎" }
}

/// Une réaction : son glyphe, son compte, et le rebond qui répond au doigt.
private struct CommentReactionChip: View {
    let entry: CommentReactionTally.Entry
    let look: CommentReactionBar.Look
    let onReact: (String) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Chaque toucher fait rebondir le glyphe une fois — l'effet de symbole se tait seul sous « Réduire les animations ».
    @State private var taps = 0

    var body: some View {
        let accent = Color(hex: look.accentColor)
        let isHeart = entry.emoji == MeeshyQuickReactions.heart
        return Button(action: react) {
            HStack(spacing: MeeshySpacing.xxs) {
                glyph(accent: accent)
                    .scaleEffect(entry.isMine ? 1.1 : 1.0)
                if entry.count > 0 {
                    Text(LocalizedNumber.exact(entry.count))
                        .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                        .monospacedDigit()
                        .foregroundColor(entry.isMine ? accent : look.countColor)
                        .contentTransition(.numericText())
                }
            }
            .padding(.horizontal, MeeshySpacing.xs)
            .padding(.vertical, MeeshySpacing.xxs)
            .background(Capsule(style: .continuous).fill(accent.opacity(entry.isMine ? MeeshyOpacity.light : 0)))
            .overlay(Capsule(style: .continuous).strokeBorder(accent.opacity(entry.isMine ? MeeshyOpacity.strong : 0), lineWidth: 1))
            .opacity(entry.isMine || entry.count > 0 || !CommentReactionGlyph.isDiscreet(entry.emoji) ? 1 : MeeshyOpacity.strong)
            .shadow(color: .black.opacity(look.shadowed ? MeeshyOpacity.medium : 0), radius: 2)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(entry.isInFlight)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(entry.isMine ? [.isButton, .isSelected] : .isButton)
        .accessibilityLabel(isHeart
            ? (entry.isMine
                ? String(localized: "a11y.comment.unlike", defaultValue: "Je n'aime plus", bundle: .main)
                : String(localized: "a11y.comment.like", defaultValue: "J'aime", bundle: .main))
            : entry.emoji)
        .accessibilityValue(LocalizedNumber.exact(entry.count))
        .accessibilityHint(isHeart ? String(localized: "a11y.comment.like.hint", defaultValue: "Aimer ce commentaire", bundle: .main) : "")
    }

    @ViewBuilder
    private func glyph(accent: Color) -> some View {
        if let symbol = CommentReactionGlyph.symbol(for: entry.emoji, isMine: entry.isMine) {
            Image(systemName: symbol)
                .font(MeeshyFont.relative(look.glyphSize, weight: CommentReactionGlyph.isDiscreet(entry.emoji) ? .regular : .bold))
                .foregroundStyle(entry.isMine ? accent : look.countColor)
                .adaptiveSymbolBounce(value: taps)
        } else {
            Text(entry.emoji)
                .font(MeeshyFont.relative(look.glyphSize))
        }
    }

    private func react() {
        taps += 1
        withAnimation(reduceMotion ? nil : .spring(response: 0.3, dampingFraction: 0.6)) { onReact(entry.emoji) }
    }
}
