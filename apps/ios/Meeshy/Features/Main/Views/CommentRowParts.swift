import SwiftUI
import MeeshySDK
import MeeshyUI

/// **The author tier of a comment row** (#24936) — the avatar, then the name
/// with « … » at the trailing edge of the same line, and the meta line (time ·
/// flags · translate) under the name. One layout for the post sheet, the post
/// detail and the story viewer; only the look follows the surface.
struct CommentIdentityLine<Avatar: View, Slot: View, Meta: View>: View {
    let spacing: CGFloat
    @ViewBuilder let avatar: () -> Avatar
    @ViewBuilder let slot: (CommentRowAnatomy.Slot) -> Slot
    @ViewBuilder let meta: () -> Meta

    var body: some View {
        HStack(alignment: .center, spacing: spacing) {
            avatar()
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: MeeshySpacing.xs) {
                    ForEach(CommentRowAnatomy.nameLine, id: \.self) { slot($0) }
                }
                meta()
            }
        }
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

/// **The meta line of a comment** (#24936) — the time, a dot, the language
/// flags drawn close together, then the translate icon LAST, which opens the
/// comment's translation sheet. The flags still switch between the original
/// and the translation in one touch; the sheet picks any other language or
/// asks for it.
struct CommentMetaLine<Time: View>: View {
    let comment: FeedComment
    let readerLanguages: [String]
    @Binding var showOriginal: Bool
    @Binding var chosenLanguage: String?
    let metrics: LanguageFlagChip.Metrics
    let separatorFont: Font
    let separatorColor: Color
    let time: Time
    let onOpenTranslations: (() -> Void)?

    /// Deux drapeaux resserrés : la zone sensible garde sa hauteur, sa largeur
    /// suit le glyphe.
    static var flagHitWidth: CGFloat { 24 }

    var body: some View {
        let origin = comment.originalLanguage.flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
        HStack(spacing: MeeshySpacing.xs) {
            ForEach(CommentRowAnatomy.metaLine(showsFlags: origin != nil, showsTranslate: onOpenTranslations != nil),
                    id: \.self) { slot in
                switch slot {
                case .time: time
                case .dot: MetaSeparator().font(separatorFont).foregroundStyle(separatorColor)
                case .flags: origin.map { flags(origin: $0) }
                case .translate: translateIcon
                default: EmptyView()
                }
            }
        }
    }

    @ViewBuilder
    private func flags(origin: String) -> some View {
        let translated = CommentTranslationChoice.translatedLanguage(of: comment, chosen: chosenLanguage,
                                                                      readerLanguages: readerLanguages)
        HStack(spacing: 0) {
            if let translated {
                LanguageFlagChip(code: origin, isActive: showOriginal, metrics: metrics,
                                 hitWidth: Self.flagHitWidth) { select(original: true) }
                LanguageFlagChip(code: translated, isActive: !showOriginal, metrics: metrics,
                                 hitWidth: Self.flagHitWidth) { select(original: false) }
            } else {
                CommentLanguageFlag(code: origin, metrics: metrics)
            }
        }
        .padding(.vertical, -CommentLine.trim(forHitSide: metrics.hitSide))
    }

    private var translateIcon: some View {
        TranslationsBadge(metrics: metrics, action: onOpenTranslations)
            .padding(.vertical, -CommentLine.trim(forHitSide: metrics.hitSide))
    }

    private func select(original: Bool) {
        withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) { showOriginal = original }
    }
}

/// **The action tier of a comment** (#24936) — the reactions on the leading
/// edge; Reply with its legend, « See » when replies are hidden, then the wand
/// on the trailing edge. At accessibility text sizes the trailing group moves
/// under the reactions instead of squeezing them.
struct CommentActionLine<Slot: View>: View {
    let showsSeeReplies: Bool
    @ViewBuilder let slot: (CommentRowAnatomy.Slot) -> Slot
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 0) {
                leading
                trailing
            }
        } else {
            HStack(spacing: MeeshySpacing.xs) {
                leading
                Spacer(minLength: MeeshySpacing.xs)
                trailing
            }
        }
    }

    private var leading: some View {
        HStack(spacing: 0) {
            ForEach(CommentRowAnatomy.leadingActions, id: \.self) { slot($0) }
        }
    }

    private var trailing: some View {
        HStack(spacing: MeeshySpacing.xs) {
            ForEach(CommentRowAnatomy.trailingActions(showsSeeReplies: showsSeeReplies), id: \.self) { slot($0) }
        }
    }
}

/// **Reply, with its legend** (#24936) — the arrow, the word, and for a root
/// the count of its replies. The host gives the spoken words: a post comment
/// and a story comment do not say it the same way.
struct CommentReplyButton: View {
    let legend: String
    let count: Int?
    let tint: Color
    let glyphSize: CGFloat
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: MeeshySpacing.xxs) {
                Image(systemName: "arrowshape.turn.up.left")
                    .font(MeeshyFont.relative(glyphSize))
                Text(legend)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .medium))
                    .lineLimit(1)
                if let count, count > 0 {
                    Text(LocalizedNumber.exact(count))
                        .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                        .monospacedDigit()
                }
            }
            .fixedSize()
            .foregroundStyle(tint)
            .frame(minHeight: 44)
            .meeshyTouchMargin(horizontal: MeeshySpacing.sm)
        }
        .buttonStyle(.plain)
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
/// story viewer. A reaction of mine wears the accent and a FILLED glyph, with
/// no ring around it (#24943); one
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
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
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
            : BubbleReactionsOverlay.mineAccessibilityLabel(entry.emoji, isMine: entry.isMine))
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
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { onReact(entry.emoji) }
    }
}
