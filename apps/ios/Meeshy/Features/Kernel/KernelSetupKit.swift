import MeeshySDK
import MeeshyUI
import SwiftUI

/// La page d'un écran de l'assistant (#26027), une seule grammaire : un visuel, un titre, une phrase, le contenu, et la
/// décision en bas (une seule, plus un renvoi discret). Le contenu occupe toute la hauteur et défile s'il ne tient pas.
struct KernelSetupPage<Visual: View, Content: View>: View {
    let heading: String?
    let sentence: String?
    let fillsHeight: Bool
    let primary: String?
    let isPending: Bool
    /// Rien à valider encore, et l'écran le montre déjà : le bouton se grise sans motif. Sinon, `disabledReason` le dit.
    let isBlocked: Bool
    let disabledReason: String?
    let onPrimary: () -> Void
    let secondary: String?
    let onSecondary: (() -> Void)?
    let visualShare: CGFloat
    let visualFloor: CGFloat
    let visual: Visual
    let content: (CGFloat) -> Content

    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.colorScheme) private var scheme

    init(heading: String? = nil, sentence: String? = nil, fillsHeight: Bool = false, primary: String? = nil, isPending: Bool = false,
         isBlocked: Bool = false, disabledReason: String? = nil, onPrimary: @escaping () -> Void = {}, secondary: String? = nil, onSecondary: (() -> Void)? = nil,
         visualShare: CGFloat = 0.19, visualFloor: CGFloat = 440, @ViewBuilder visual: () -> Visual, @ViewBuilder content: @escaping (CGFloat) -> Content) {
        self.heading = heading
        self.sentence = sentence
        self.fillsHeight = fillsHeight
        self.primary = primary
        self.isPending = isPending
        self.isBlocked = isBlocked
        self.disabledReason = disabledReason
        self.onPrimary = onPrimary
        self.secondary = secondary
        self.onSecondary = onSecondary
        self.visualShare = visualShare
        self.visualFloor = visualFloor
        self.visual = visual()
        self.content = content
    }

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            GeometryReader { proxy in
                ScrollView {
                    page(height: proxy.size.height)
                        .padding(.horizontal, MeeshySpacing.lg)
                        .padding(.vertical, MeeshySpacing.sm)
                        .frame(maxWidth: KernelIntroLayout.readingWidth)
                        .frame(maxWidth: .infinity, minHeight: proxy.size.height)
                }
                .modifier(KernelRestingScroll())
            }
            if let primary {
                MeeshyButton(primary, width: .fill, isPending: isPending, disabledReason: disabledReason, action: onPrimary)
                    .disabled(isBlocked || disabledReason != nil)
                    .padding(.horizontal, MeeshySpacing.lg)
            }
            if let secondary, let onSecondary {
                MeeshyButton(secondary, kind: .text, width: .fill, action: onSecondary)
                    .padding(.horizontal, MeeshySpacing.lg)
            }
        }
        .padding(.bottom, MeeshySpacing.md)
        .meeshyGlassTone(.theme)
    }

    private func page(height: CGFloat) -> some View {
        VStack(spacing: MeeshySpacing.lg) {
            if !fillsHeight { Spacer(minLength: 0) }
            if showsVisual(in: height) {
                visual.frame(height: min(max(height * visualShare, 96), 200)).accessibilityHidden(true)
            }
            if heading != nil || sentence != nil { titles }
            content(height)
            if !fillsHeight { Spacer(minLength: 0) }
        }
    }

    /// Le visuel cède sa place à ce qui se décide sous `visualFloor` : petit iPhone, panneau bas, clavier levé, très grand texte.
    private func showsVisual(in height: CGFloat) -> Bool {
        Visual.self != EmptyView.self && height >= visualFloor && !typeSize.isAccessibilitySize
    }

    private var titles: some View {
        VStack(spacing: MeeshySpacing.xsPlus) {
            if let heading {
                Text(heading)
                    .font(MeeshyFont.relative(MeeshyFont.displaySize, weight: .bold))
                    .foregroundStyle(MeeshyColors.textPrimary(isDark: scheme == .dark))
                    .accessibilityAddTraits(.isHeader)
            }
            if let sentence {
                Text(sentence)
                    .font(MeeshyFont.relative(MeeshyFont.calloutSize))
                    .foregroundStyle(MeeshyColors.textSecondary(isDark: scheme == .dark))
            }
        }
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity)
    }
}

extension KernelSetupPage where Visual == EmptyView {
    init(heading: String? = nil, sentence: String? = nil, fillsHeight: Bool = false, primary: String? = nil, isPending: Bool = false,
         isBlocked: Bool = false, disabledReason: String? = nil, onPrimary: @escaping () -> Void = {}, secondary: String? = nil, onSecondary: (() -> Void)? = nil,
         @ViewBuilder content: @escaping (CGFloat) -> Content) {
        self.init(heading: heading, sentence: sentence, fillsHeight: fillsHeight, primary: primary, isPending: isPending,
                  isBlocked: isBlocked, disabledReason: disabledReason, onPrimary: onPrimary, secondary: secondary, onSecondary: onSecondary, visual: { EmptyView() }, content: content)
    }
}

/// Le coffre, à la taille que la page lui donne.
struct KernelVaultVisual: View {
    var isClosed = true
    var symbol = "lock.fill"

    var body: some View {
        GeometryReader { proxy in
            // Ouverte, la porte dépasse le coffre d'un quart en hauteur et de moitié sur le côté : le dessin lui laisse sa place.
            let side = min(proxy.size.width, proxy.size.height) * (isClosed ? 1 : 0.76)
            KernelVaultArt(side: side, isClosed: isClosed, symbol: symbol)
                .offset(x: isClosed ? 0 : side * 0.24)
                .frame(width: proxy.size.width, height: proxy.size.height)
        }
        .meeshyMotion(.travel, value: isClosed)
    }
}
