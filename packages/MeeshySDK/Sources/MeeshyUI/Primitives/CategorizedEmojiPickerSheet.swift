import SwiftUI

/// Picker de réactions CATÉGORISÉ présenté en `.sheet` — titre « Reactions »,
/// onglets `EmojiCategory` (Reactions / Visages / Gestes / Cœurs / Animaux /
/// Objets) + grille. VOLONTAIREMENT sans bouton « Close » ni champ de recherche
/// (contrairement au picker clavier standard) et verre du kit
/// (`meeshyGlass`). Réutilise le tableau `EmojiCategory` (SSOT des catégories),
/// partagé avec `EmojiFullPickerSheet` / `EmojiKeyboardPanel`. Pensé pour un
/// `.sheet(item:)` avec `presentationDetents` fournis par l'appelant.
public struct CategorizedEmojiPickerSheet: View {
    public enum Style { case dark, light }
    public var style: Style
    public var onReact: ((String) -> Void)?

    @State private var selectedCategory = 0
    @State private var reactedEmoji: String?
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    public init(style: Style = .dark, onReact: ((String) -> Void)? = nil) {
        self.style = style; self.onReact = onReact
    }

    /// Le ton du verre selon le style (#25193) : au ton par défaut (`deep`), le
    /// Liquid Glass se rend en sombre et posait un voile gris sur la feuille
    /// claire. Le style clair suit le thème ; le sombre garde le verre profond.
    static func glassTone(for style: Style) -> MeeshyGlassTone {
        style == .dark ? .deep : .theme
    }

    public var body: some View {
        VStack(spacing: MeeshySpacing.smPlus) {
            // Titre seul — pas de bouton Close (dismiss via drag/detent) ni recherche.
            Text(String(localized: "emoji.picker.title", defaultValue: "Réactions", bundle: .module))
                .font(.system(size: MeeshyFont.bodySize, weight: .semibold))
                .foregroundStyle(style == .dark ? .white.opacity(MeeshyOpacity.intense) : Color.primary)
                .padding(.top, MeeshySpacing.lg)
                .padding(.bottom, MeeshySpacing.xxs)
            categoryTabs
            emojiGrid
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        // Verre du kit — la feuille translucide (`adaptiveSheetGlassBackground`)
        // laisse le verre échantillonner le fond.
        .meeshyGlass(in: Rectangle(), tone: Self.glassTone(for: style))
        .adaptiveSheetGlassBackground()
        .settling($reactedEmoji, to: nil, after: .milliseconds(300), animation: .default)
    }

    private var categoryTabs: some View {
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
                                    : (style == .dark ? .white.opacity(MeeshyOpacity.strong) : .gray))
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
        }.padding(.bottom, MeeshySpacing.xs)
    }

    private var emojiGrid: some View {
        let category = EmojiCategory.all[selectedCategory]
        return ScrollView {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: MeeshySpacing.xxs), count: 8), spacing: MeeshySpacing.smPlus) {
                ForEach(category.emojis, id: \.self) { emoji in
                    Button { selectEmoji(emoji) } label: {
                        Text(emoji).font(.system(size: MeeshyFont.displaySize)).frame(maxWidth: .infinity)
                            .scaleEffect(reactedEmoji == emoji ? 1.35 : 1.0)
                            .meeshyMotion(.morph, value: reactedEmoji)
                    }
                }
            }.padding(.horizontal, MeeshySpacing.smPlus).padding(.vertical, MeeshySpacing.sm)
        }
    }

    private func selectEmoji(_ emoji: String) {
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { reactedEmoji = emoji }
        onReact?(emoji)
    }
}
