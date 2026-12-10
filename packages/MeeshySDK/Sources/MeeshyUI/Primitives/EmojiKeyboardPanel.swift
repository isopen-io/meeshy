import SwiftUI

/// La grille d'emojis du clavier. `showsBackground: false` la pose sur la
/// surface d'un hôte qui a déjà son fond (le tiroir du (+), #22112). Ses
/// mouvements lisent les deux interrupteurs de mouvement réduit, et la taille
/// de ses emojis suit Dynamic Type.
public struct EmojiKeyboardPanel: View {
    public enum Style { case dark, light }
    public var style: Style
    public var showsBackground: Bool
    public var onSelect: ((String) -> Void)?

    @State private var selectedCategory = 0
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    public init(style: Style = .dark, showsBackground: Bool = true, onSelect: ((String) -> Void)? = nil) {
        self.style = style; self.showsBackground = showsBackground; self.onSelect = onSelect
    }

    public var body: some View {
        VStack(spacing: 0) {
            Rectangle().fill(style == .dark ? Color.white.opacity(MeeshyOpacity.subtle) : Color.gray.opacity(MeeshyOpacity.light)).frame(height: 0.5)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: MeeshySpacing.xxs) {
                    ForEach(Array(EmojiCategory.all.enumerated()), id: \.element.id) { index, category in
                        Button {
                            meeshyWithMotion(.morph, reduceMotion: reduceMotion) { selectedCategory = index }
                        } label: {
                            VStack(spacing: MeeshySpacing.xxs) {
                                Text(category.icon).font(MeeshyFont.relative(MeeshyFont.title3Size))
                                Text(category.name)
                                    .meeshyScaledFont(MeeshyFont.microSize, weight: .medium)
                                    .foregroundColor(selectedCategory == index
                                        ? (style == .dark ? .white : MeeshyColors.brandPrimary)
                                        : (style == .dark ? .white.opacity(0.4) : .gray))
                            }
                            .padding(.horizontal, MeeshySpacing.smPlus).padding(.vertical, MeeshySpacing.xsPlus)
                            .background(
                                RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                                    .fill(selectedCategory == index
                                        ? (style == .dark ? Color.white.opacity(MeeshyOpacity.light) : MeeshyColors.brandPrimary.opacity(MeeshyOpacity.light))
                                        : Color.clear)
                            )
                        }
                    }
                }.padding(.horizontal, MeeshySpacing.md)
            }.padding(.vertical, MeeshySpacing.xsPlus)
            EmojiGridPage(emojis: EmojiCategory.all[selectedCategory].emojis) { onSelect?($0) }
        }
        .background(Group {
            if !showsBackground {
                Color.clear
            } else if style == .dark {
                Rectangle().fill(.ultraThinMaterial).overlay(Rectangle().fill(Color.black.opacity(MeeshyOpacity.strong)))
            } else {
                Rectangle().fill(.regularMaterial)
            }
        })
    }
}

/// **La grille d'emojis** du clavier et de l'onglet Emoji du panneau d'ajout
/// (écran P5, #22112) : huit colonnes, l'emoji touché rebondit, sa taille suit
/// Dynamic Type et son mouvement lit les deux interrupteurs de mouvement réduit.
/// L'hôte choisit ce qu'elle montre (une catégorie, les récents) ; elle ne garde
/// que le rebond.
public struct EmojiGridPage: View {
    public let emojis: [String]
    public let onSelect: (String) -> Void

    @State private var tappedEmoji: String?
    @ScaledMetric(relativeTo: .largeTitle) private var emojiSize: CGFloat = MeeshyFont.displaySize
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    public init(emojis: [String], onSelect: @escaping (String) -> Void) {
        self.emojis = emojis
        self.onSelect = onSelect
    }

    public var body: some View {
        ScrollView {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: MeeshySpacing.xxs), count: 8), spacing: MeeshySpacing.sm) {
                ForEach(emojis, id: \.self) { emoji in
                    Button {
                        HapticFeedback.light()
                        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { tappedEmoji = emoji }
                        onSelect(emoji)
                    } label: {
                        Text(emoji).font(.system(size: emojiSize)).frame(maxWidth: .infinity, minHeight: 44)
                            .scaleEffect(tappedEmoji == emoji ? 1.3 : 1.0)
                            .meeshyMotion(.morph, value: tappedEmoji)
                    }
                    .accessibilityLabel(emoji)
                }
            }.padding(.horizontal, MeeshySpacing.smPlus).padding(.vertical, MeeshySpacing.xs)
        }
        .settling($tappedEmoji, to: nil, after: .milliseconds(150), animation: .default)
    }
}
