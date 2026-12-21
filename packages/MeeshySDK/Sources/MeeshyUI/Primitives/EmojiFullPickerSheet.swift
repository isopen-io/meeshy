import SwiftUI

public struct EmojiFullPickerSheet: View {
    public enum Style { case dark, light }
    public var style: Style
    public var onReact: ((String) -> Void)?
    public var onDismiss: (() -> Void)?

    @State private var selectedCategory = 0
    @State private var reactedEmoji: String?
    @State private var sheetHeight: CGFloat = 340
    @State private var dragOffset: CGFloat = 0
    @State private var dismissal: Task<Void, Never>?
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }
    /// Dernière hauteur du conteneur lue dans le `GeometryReader` du body.
    /// Captée ici parce que `sheetDragGesture` et `dismiss()` tournent en
    /// dehors du scope du `GeometryReader` (computed properties) et ont
    /// besoin de `maxHeight(for: containerHeight)` pour borner `sheetHeight`
    /// / `dragOffset` proprement sur iPhone comme iPad.
    @State private var containerHeight: CGFloat = 340

    private let minHeight: CGFloat = 340

    public init(style: Style = .dark, onReact: ((String) -> Void)? = nil, onDismiss: (() -> Void)? = nil) {
        self.style = style; self.onReact = onReact; self.onDismiss = onDismiss
    }

    private func maxHeight(for containerHeight: CGFloat) -> CGFloat {
        // On large screens (iPad) cap the picker to avoid towering above
        // the message it reacts to.
        min(containerHeight * 0.85, 620)
    }

    private func currentHeight(for containerHeight: CGFloat) -> CGFloat {
        min(max(sheetHeight - dragOffset, minHeight), maxHeight(for: containerHeight))
    }

    public var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .bottom) {
                Color.black.opacity(0.4).ignoresSafeArea().meeshyTapAction(label: String(localized: "common.close", bundle: .module)) { dismiss() }
                VStack(spacing: 0) {
                    dragHandle
                    categoryTabs
                    emojiGrid
                }
                .frame(height: currentHeight(for: geo.size.height))
                .frame(maxWidth: min(geo.size.width, 560))
                .background(sheetBackground)
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous))
                .gesture(sheetDragGesture)
                .transition(.move(edge: .bottom))
            }
            .frame(maxWidth: .infinity)
            .onAppear { containerHeight = geo.size.height }
            .adaptiveOnChange(of: geo.size.height) { _, newValue in
                containerHeight = newValue
            }
        }
        .ignoresSafeArea()
        .settling($reactedEmoji, to: nil, after: .milliseconds(300), animation: .default)
    }

    private var dragHandle: some View {
        VStack(spacing: MeeshySpacing.sm) {
            Capsule()
                .fill(style == .dark ? Color.white.opacity(MeeshyOpacity.medium) : Color.gray.opacity(MeeshyOpacity.medium))
                .frame(width: 36, height: 4).padding(.top, MeeshySpacing.smPlus)
            Text(String(localized: "emoji.picker.title", defaultValue: "Réactions", bundle: .module))
                .font(.system(size: MeeshyFont.bodySize, weight: .semibold))
                .foregroundStyle(style == .dark ? .white.opacity(MeeshyOpacity.intense) : Color.primary)
                .padding(.bottom, MeeshySpacing.xs)
        }
    }

    private var categoryTabs: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MeeshySpacing.xxs) {
                ForEach(Array(EmojiCategory.all.enumerated()), id: \.element.id) { index, category in
                    Button {
                        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { selectedCategory = index }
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
        }.padding(.bottom, MeeshySpacing.xsPlus)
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

    private var sheetBackground: some View {
        Group {
            if style == .dark {
                RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous).fill(.ultraThinMaterial)
                    .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous).fill(Color.black.opacity(MeeshyOpacity.strong)))
                    .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous).stroke(Color.white.opacity(MeeshyOpacity.subtle), lineWidth: MeeshyBorder.hairline))
            } else {
                RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous).fill(.regularMaterial)
                    .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous).stroke(Color.gray.opacity(MeeshyOpacity.subtle), lineWidth: MeeshyBorder.hairline))
                    .shadow(color: .black.opacity(MeeshyOpacity.light), radius: 20, y: -5)
            }
        }
    }

    private var sheetDragGesture: some Gesture {
        DragGesture()
            .onChanged { value in dragOffset = value.translation.height }
            .onEnded { value in
                let dy = value.translation.height
                let velocity = value.predictedEndTranslation.height
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                    if dy > 100 || velocity > 300 {
                        if sheetHeight > minHeight + 50 { sheetHeight = minHeight }
                        else { dismiss(); return }
                    } else if dy < -80 || velocity < -300 { sheetHeight = maxHeight(for: containerHeight) }
                    dragOffset = 0
                }
            }
    }

    private func selectEmoji(_ emoji: String) {
        meeshyWithMotion(.morph, reduceMotion: reduceMotion) { reactedEmoji = emoji }
        onReact?(emoji)
    }

    private func dismiss() {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { dragOffset = maxHeight(for: containerHeight) }
        dismissal = Task { await DelayedUI.perform(after: .milliseconds(300)) { onDismiss?() } }
    }
}
