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
    @ViewBuilder let author: () -> Author
    @ViewBuilder let translationOffer: () -> Offer

    var body: some View {
        HStack(spacing: spacing) {
            author()
            if comment.hasServedTranslation {
                separator
                HStack(spacing: MeeshySpacing.xs) {
                    CommentTranslationToggle(comment: comment, readerLanguages: readerLanguages,
                                             showOriginal: $showOriginal, metrics: metrics)
                }
                .padding(.vertical, hugsText ? -Self.trim(forHitSide: metrics.hitSide) : 0)
            } else {
                if let origin = comment.originalLanguage, !origin.isEmpty {
                    separator
                    CommentLanguageFlag(code: origin, metrics: metrics)
                }
                translationOffer()
                    .padding(.vertical, hugsText ? -Self.trim(forHitSide: MeeshyControlSize.tapTarget) : 0)
            }
            separator
            time
        }
    }

    private var separator: some View {
        MetaSeparator().font(separatorFont).foregroundStyle(separatorColor)
    }

    /// Ce qu'une zone de toucher de `hitSide` rend à la ligne, de chaque côté,
    /// pour ne garder que la hauteur d'une ligne de légende.
    nonisolated static func trim(forHitSide hitSide: CGFloat) -> CGFloat {
        max(0, (hitSide - 20) / 2)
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
/// and bounces when tapped; only the look follows the surface.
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

/// **Quel glyphe dessine une réaction de commentaire** (#24746, directive porteur
/// du 2026-12-19) : un SF Symbol, plein quand la réaction est la mienne — la
/// forme change, pas seulement la couleur. `nil` : une réaction hors des quatre
/// garde son emoji.
enum CommentReactionGlyph {
    private static let symbols: [String: (outline: String, filled: String)] = [
        MeeshyQuickReactions.heart: ("heart", "heart.fill"),
        "🤣": ("face.smiling", "face.smiling.inverse"),
        "👍": ("hand.thumbsup", "hand.thumbsup.fill"),
        "👎": ("hand.thumbsdown", "hand.thumbsdown.fill"),
    ]

    static func symbol(for emoji: String, isMine: Bool) -> String? {
        symbols[emoji].map { isMine ? $0.filled : $0.outline }
    }

    /// L'échelle au sommet du rebond qui suit un toucher ; aucune sous « Réduire les animations ».
    static func bouncePeak(reduceMotion: Bool) -> CGFloat { reduceMotion ? 1 : 1.4 }
}

/// Une réaction : son glyphe, son compte, et le rebond qui répond au doigt.
private struct CommentReactionChip: View {
    let entry: CommentReactionTally.Entry
    let look: CommentReactionBar.Look
    let onReact: (String) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var bounceScale: CGFloat = 1

    var body: some View {
        let accent = Color(hex: look.accentColor)
        let isHeart = entry.emoji == MeeshyQuickReactions.heart
        return Button(action: react) {
            HStack(spacing: MeeshySpacing.xxs) {
                glyph(accent: accent)
                    .scaleEffect(bounceScale * (entry.isMine ? 1.1 : 1.0))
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
            .opacity(entry.isMine || entry.count > 0 ? 1 : MeeshyOpacity.strong)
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
                .font(MeeshyFont.relative(look.glyphSize, weight: .semibold))
                .foregroundColor(entry.isMine ? accent : look.countColor)
        } else {
            Text(entry.emoji)
                .font(MeeshyFont.relative(look.glyphSize))
        }
    }

    private func react() {
        let peak = CommentReactionGlyph.bouncePeak(reduceMotion: reduceMotion)
        withAnimation(reduceMotion ? nil : .spring(response: 0.3, dampingFraction: 0.6)) { onReact(entry.emoji) }
        guard peak > 1 else { return }
        withAnimation(.spring(response: 0.16, dampingFraction: 0.5)) { bounceScale = peak }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.14) {
            withAnimation(.spring(response: 0.38, dampingFraction: 0.45)) { bounceScale = 1 }
        }
    }
}
