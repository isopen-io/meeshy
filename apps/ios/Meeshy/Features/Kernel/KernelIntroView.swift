import MeeshySDK
import MeeshyUI
import SwiftUI

/// La présentation du Kernel (#26027) : quatre pages que l'on balaie, une scène qui bouge et une phrase chacune.
/// La même vue précède la création et se revoit depuis les réglages du Kernel.
struct KernelIntroView: View {
    let page: KernelIntroPage
    /// Le compte a une adresse e-mail : la présentation ne promet le mail d'alerte que dans ce cas.
    let alertsByMail: Bool
    /// Le bouton de la dernière page : créer, ou refermer quand on la revoit.
    let finalLabel: String
    let onSelect: (KernelIntroPage) -> Void
    let onContinue: () -> Void
    /// Ce serveur garde les messages et les liens : la présentation ne les annonce que dans ce cas.
    var keepsMessages = KernelKeptAvailability.shared.verdict() == .served

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    var body: some View {
        VStack(spacing: MeeshySpacing.md) {
            TabView(selection: Binding(get: { page }, set: { onSelect($0) })) {
                ForEach(KernelIntroPage.allCases) { item in
                    KernelIntroPageView(page: item, isCurrent: item == page, alertsByMail: alertsByMail, keepsMessages: keepsMessages).tag(item)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            KernelIntroDots(page: page) { turn(to: $0) }
            MeeshyButton(page.next == nil ? finalLabel : KernelSetupCopy.continueLabel, width: .fill) {
                meeshyWithMotion(.travel, reduceMotion: reduceMotion) { onContinue() }
            }
            .padding(.horizontal, MeeshySpacing.lg)
        }
        .padding(.bottom, MeeshySpacing.md)
    }

    private func turn(to target: KernelIntroPage) {
        meeshyWithMotion(.travel, reduceMotion: reduceMotion) { onSelect(target) }
    }
}

/// Où l'on en est : la page courante s'étire. VoiceOver la lit et la change d'un balayage vertical.
private struct KernelIntroDots: View {
    let page: KernelIntroPage
    let onSelect: (KernelIntroPage) -> Void

    var body: some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            ForEach(KernelIntroPage.allCases) { item in
                Capsule()
                    .fill(item == page ? MeeshyColors.brandPrimary : MeeshyColors.brandPrimary.opacity(0.28))
                    .frame(width: item == page ? 26 : 8, height: 8)
            }
        }
        .meeshyMotion(.morph, value: page)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(KernelIntroCopy.pageOf(page))
        .accessibilityAdjustableAction { direction in
            let target = direction == .increment ? page.next : page.previous
            target.map(onSelect)
        }
    }
}

/// Une page : la scène prend la place libre, le titre et la phrase la suivent. Elle défile quand le texte est très grand.
struct KernelIntroPageView: View {
    let page: KernelIntroPage
    let isCurrent: Bool
    let alertsByMail: Bool
    let keepsMessages: Bool
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        GeometryReader { proxy in
            ScrollView {
                if KernelIntroLayout.isCompact(height: proxy.size.height, isAccessibilitySize: typeSize.isAccessibilitySize) {
                    compact.frame(minHeight: proxy.size.height)
                } else {
                    tall(height: proxy.size.height)
                }
            }
            .modifier(KernelRestingScroll())
        }
    }

    /// Le panneau d'ajout, au ras du clavier : la scène à côté de son texte, tout se lit d'un coup.
    private var compact: some View {
        HStack(spacing: MeeshySpacing.lg) {
            scene.frame(width: 148, height: 116).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                Text(KernelIntroCopy.title(page))
                    .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .bold))
                    .foregroundStyle(MeeshyColors.textPrimary(isDark: scheme == .dark))
                    .accessibilityAddTraits(.isHeader)
                Text(sentence)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                    .foregroundStyle(MeeshyColors.textSecondary(isDark: scheme == .dark))
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, MeeshySpacing.lg)
    }

    private func tall(height: CGFloat) -> some View {
        VStack(spacing: MeeshySpacing.md) {
            Spacer(minLength: 0)
            scene.frame(height: sceneHeight(in: height)).accessibilityHidden(true)
            Text(KernelIntroCopy.title(page))
                .font(MeeshyFont.relative(MeeshyFont.displaySize, weight: .bold))
                .foregroundStyle(MeeshyColors.textPrimary(isDark: scheme == .dark))
                .accessibilityAddTraits(.isHeader)
            Text(sentence)
                .font(MeeshyFont.relative(MeeshyFont.headlineSize))
                .foregroundStyle(MeeshyColors.textSecondary(isDark: scheme == .dark))
            if page == .adding, height >= KernelIntroLayout.roomyHeight { KernelIntroKinds(rows: kinds) }
            Spacer(minLength: 0)
        }
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: KernelIntroLayout.readingWidth)
        .padding(.horizontal, MeeshySpacing.xxl)
        .frame(maxWidth: .infinity, minHeight: height)
    }

    private func sceneHeight(in height: CGFloat) -> CGFloat {
        KernelIntroLayout.sceneHeight(in: height, isAccessibilitySize: typeSize.isAccessibilitySize, kindRows: page == .adding ? kinds.count : 0)
    }

    private var kinds: [[KernelIntroKind]] { KernelIntroKind.rows(keepsMessages: keepsMessages) }
    private var sentence: String { KernelIntroCopy.body(page, alertsByMail: alertsByMail, keepsMessages: keepsMessages) }

    @ViewBuilder private var scene: some View {
        switch page {
        case .purpose:
            KernelScenePlayer(beats: KernelPurposeScene.beats(keepsMessages: keepsMessages), isCurrent: isCurrent) {
                KernelPurposeScene(beat: $0, keepsMessages: keepsMessages)
            }
        case .adding: KernelScenePlayer(beats: KernelAddingScene.beats, isCurrent: isCurrent) { KernelAddingScene(beat: $0) }
        case .privacy: KernelScenePlayer(beats: KernelPrivacyScene.beats, isCurrent: isCurrent) { KernelPrivacyScene(beat: $0) }
        case .defense:
            KernelScenePlayer(beats: KernelDefenseScene.failures.count, isCurrent: isCurrent) {
                KernelDefenseScene(beat: $0, alertsByMail: alertsByMail)
            }
        }
    }
}

/// La place de la scène : la moitié de la page, jamais au détriment du texte.
nonisolated enum KernelIntroLayout {
    static let readingWidth: CGFloat = 520
    static let roomyHeight: CGFloat = 480

    static func isCompact(height: CGFloat, isAccessibilitySize: Bool) -> Bool { height < 300 && !isAccessibilitySize }

    static func sceneHeight(in height: CGFloat, isAccessibilitySize: Bool, kindRows: Int) -> CGFloat {
        guard !isAccessibilitySize else { return 170 }
        let share = height * (height < roomyHeight ? 0.52 : [0.52, 0.44, 0.36][min(kindRows, 2)])
        // Deux rangées de tuiles, titre et phrase prennent 360 points : sur un petit iPhone, le dessin leur cède la place.
        let room = kindRows > 1 && height >= roomyHeight ? height - 360 : share
        return min(max(min(share, room), 130), 380)
    }
}

/// Les sortes de contenu, telles que le Kernel les range.
private struct KernelIntroKinds: View {
    let rows: [[KernelIntroKind]]
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: MeeshySpacing.sm))
            : AnyLayout(HStackLayout(alignment: .top, spacing: MeeshySpacing.sm))
        VStack(spacing: MeeshySpacing.md) {
            ForEach(rows, id: \.self) { row in
                layout { ForEach(row) { tile($0) } }
            }
        }
        .padding(.top, MeeshySpacing.xs)
    }

    private func tile(_ kind: KernelIntroKind) -> some View {
        VStack(spacing: MeeshySpacing.xsPlus) {
            MeeshyMedallion(systemImage: kind.symbol, tint: kind.tint, shape: .squircle, size: .s44, label: nil)
            Text(kind.title)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                .foregroundStyle(MeeshyColors.textSecondary(isDark: scheme == .dark))
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }
}

/// Revoir la présentation : la même, sans rien créer. Le dernier bouton la referme.
struct KernelIntroReplaySheet: View {
    let alertsByMail: Bool
    @State private var page: KernelIntroPage = .purpose
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        KernelIntroView(page: page, alertsByMail: alertsByMail, finalLabel: KernelIntroCopy.done,
                        onSelect: { page = $0 }) {
            guard let next = KernelIntroReplay.nextPage(after: page) else { dismiss(); return }
            page = next
        }
        .padding(.top, MeeshySpacing.xxl)
        .presentationDragIndicator(.visible)
    }
}

/// Une page qui tient ne rebondit pas (iOS 16.4 et plus).
struct KernelRestingScroll: ViewModifier {
    @ViewBuilder func body(content: Content) -> some View {
        if #available(iOS 16.4, *) { content.scrollBounceBehavior(.basedOnSize) } else { content }
    }
}
