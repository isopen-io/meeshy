import MeeshySDK
import MeeshyUI
import SwiftUI

/// Page 1 : les contenus viennent se ranger, puis la porte se ferme. Un message et les liens gardés entrent ensemble, au
/// croisement des quatre dossiers : la place que le coffre leur donne.
struct KernelPurposeScene: View {
    static func beats(keepsMessages: Bool) -> Int { KernelIntroKind.folders.count + (keepsMessages ? 3 : 2) }
    let beat: Int
    let keepsMessages: Bool

    private static let side: CGFloat = 164
    private static let origins = [CGSize(width: -126, height: -78), CGSize(width: 122, height: -88),
                                  CGSize(width: -120, height: 82), CGSize(width: 128, height: 74)]
    private static let keptOrigins = [CGSize(width: 134, height: -8), CGSize(width: -134, height: 2), CGSize(width: 2, height: -106)]

    var body: some View {
        ZStack {
            Circle().fill(MeeshyColors.indigo500.opacity(isClosed ? 0.22 : 0.1)).frame(width: 236, height: 236)
                .scaleEffect(isClosed ? 1 : 0.86)
            KernelVaultArt(side: Self.side, filled: isClosed ? KernelCategory.allCases.count : 0, isClosed: isClosed,
                          holdsConversations: isClosed && keepsMessages)
            if !isClosed {
                Group {
                    ForEach(Array(KernelCategory.allCases.enumerated()), id: \.offset) { index, category in
                        tile(category, index: index)
                    }
                    if keepsMessages {
                        ForEach(Array(KernelIntroKind.kept.enumerated()), id: \.element) { index, kind in kept(kind, index: index) }
                    }
                }
                .transition(.identity)
            }
        }
    }

    private var isClosed: Bool { beat >= Self.beats(keepsMessages: keepsMessages) - 1 }

    private func tile(_ category: KernelCategory, index: Int) -> some View {
        let isStored = beat > index
        return MeeshyRadius.card(Self.side * 0.09)
            .fill(KernelCategoryLabel.tint(category))
            .overlay(Image(systemName: KernelCategoryLabel.icon(category)).font(MeeshyFont.relative(Self.side * 0.14, weight: .semibold)).foregroundStyle(.white))
            .frame(width: Self.side * 0.32, height: Self.side * 0.32)
            .shadow(color: .black.opacity(isStored ? 0 : 0.22), radius: 8, y: 5)
            .scaleEffect(isStored ? 1 : 1.18)
            .rotationEffect(.degrees(isStored ? 0 : (index.isMultiple(of: 2) ? -9 : 8)))
            .offset(isStored ? KernelVaultArt.slotOffset(index, side: Self.side) : Self.origins[index])
    }

    /// Le même rond que celui du coffre : quand la porte se ferme, rien ne saute.
    private func kept(_ kind: KernelIntroKind, index: Int) -> some View {
        let isStored = beat > KernelIntroKind.folders.count
        return KernelKeptDisc(kind: kind, side: Self.side)
            .shadow(color: .black.opacity(isStored ? 0 : 0.22), radius: 8, y: 5)
            .offset(isStored ? .zero : Self.keptOrigins[index])
    }
}

/// Page 2 : le vrai geste. Appui long sur une photo, « Ajouter au Kernel », et elle est gardée.
struct KernelAddingScene: View {
    static let beats = 5
    let beat: Int
    @Environment(\.colorScheme) private var scheme

    private var isDark: Bool { scheme == .dark }
    private var isMenuOpen: Bool { beat >= 2 }
    private var isChosen: Bool { beat >= 3 }
    private var isKept: Bool { beat >= 4 }

    var body: some View {
        ZStack {
            KernelPhotoGrid(scramble: 0, cell: 34)
                .clipShape(MeeshyRadius.card(MeeshyRadius.xl))
                .overlay(MeeshyRadius.card(MeeshyRadius.xl).strokeBorder(MeeshyColors.brandPrimary, lineWidth: beat >= 1 ? 3 : 0))
                .scaleEffect(beat >= 1 ? 0.94 : 1)
                .offset(x: isMenuOpen ? -82 : 0, y: -26)
            menu.offset(x: 72, y: -26)
                .scaleEffect(isMenuOpen ? 1 : 0.6, anchor: .center)
                .opacity(isMenuOpen ? 1 : 0)
            finger
            kept.offset(y: isKept ? 98 : 128).opacity(isKept ? 1 : 0)
        }
    }

    private var menu: some View {
        VStack(alignment: .leading, spacing: 0) {
            placeholder(width: 92)
            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: MessageActionVerb.keepInKernel.symbol).font(MeeshyFont.relative(15, weight: .semibold))
                Text(MessageActionVerb.keepInKernel.label).font(MeeshyFont.relative(14, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.6)
            }
            .foregroundStyle(isChosen ? .white : MeeshyColors.textPrimary(isDark: isDark))
            .padding(.horizontal, MeeshySpacing.md)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .background(isChosen ? MeeshyColors.brandPrimary : .clear)
            placeholder(width: 70)
        }
        .frame(width: 170)
        .background(MeeshyColors.backgroundSecondary(isDark: isDark))
        .clipShape(MeeshyRadius.card(MeeshyRadius.lg))
        .shadow(color: .black.opacity(0.2), radius: 14, y: 8)
    }

    /// Les autres actions du menu : une forme, jamais un mot qui promettrait autre chose.
    private func placeholder(width: CGFloat) -> some View {
        HStack(spacing: MeeshySpacing.sm) {
            Circle().frame(width: 15, height: 15)
            Capsule().frame(width: width, height: 8)
        }
        .foregroundStyle(MeeshyColors.textMuted(isDark: isDark).opacity(0.35))
        .padding(.horizontal, MeeshySpacing.md)
        .frame(height: 38)
    }

    private var finger: some View {
        Circle().fill(MeeshyColors.brandPrimary.opacity(0.28))
            .overlay(Circle().strokeBorder(.white.opacity(0.9), lineWidth: 2))
            .frame(width: 44, height: 44)
            .scaleEffect(beat == 1 || beat == 3 ? 1 : 1.5)
            .opacity(beat == 1 || beat == 2 || beat == 3 ? 1 : 0)
            .offset(x: beat >= 3 ? 122 : (beat == 2 ? -82 : 0), y: beat >= 3 ? -23 : -14)
    }

    private var kept: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: "checkmark.circle.fill").foregroundStyle(MeeshyColors.success)
            Text(KernelKeepCopy.kept(in: .image)).foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
        }
        .font(MeeshyFont.relative(14, weight: .semibold))
        .padding(.horizontal, MeeshySpacing.lg)
        .frame(height: 42)
        .background(Capsule().fill(MeeshyColors.backgroundSecondary(isDark: isDark)).shadow(color: .black.opacity(0.18), radius: 10, y: 5))
    }
}

/// Page 3 : la photo reste lisible sur le téléphone ; ce qui part vers Meeshy est brouillé, et le code ne part pas.
struct KernelPrivacyScene: View {
    static let beats = 4
    let beat: Int
    @Environment(\.colorScheme) private var scheme

    private var isDark: Bool { scheme == .dark }

    var body: some View {
        ZStack {
            path
            phone.offset(x: -90)
            server.offset(x: 94)
            KernelPhotoGrid(scramble: beat >= 1 ? 1 : 0, cell: 20)
                .clipShape(MeeshyRadius.card(MeeshyRadius.sm))
                .overlay(alignment: .center) { courierLock }
                .offset(x: courierX, y: beat == 1 ? -30 : -24)
                .scaleEffect(beat == 1 ? 1.12 : 1)
        }
    }

    private var courierX: CGFloat {
        switch beat {
        case 0: return -90
        case 1: return 2
        default: return 94
        }
    }

    private var courierLock: some View {
        Image(systemName: beat >= 3 ? "eye.slash.fill" : "lock.fill")
            .font(MeeshyFont.relative(17, weight: .bold)).foregroundStyle(MeeshyColors.indigo600)
            .frame(width: 38, height: 38)
            .background(Circle().fill(.white))
            .opacity(beat >= 1 ? 1 : 0)
    }

    private var path: some View {
        HStack(spacing: 7) {
            ForEach(0..<4, id: \.self) { index in
                Circle().fill(MeeshyColors.brandPrimary.opacity(beat >= 1 ? 0.9 : 0.25)).frame(width: 6, height: 6)
                    .opacity(beat == 1 ? 0 : 1).id(index)
            }
        }
        .offset(y: -24)
    }

    private var phone: some View {
        frame(height: 204, radius: MeeshyRadius.xxl) {
            KernelPhotoGrid(scramble: 0, cell: 20).clipShape(MeeshyRadius.card(MeeshyRadius.sm))
            codeRow
        }
    }

    /// Le code, sur le téléphone : il y reste du premier au dernier battement.
    private var codeRow: some View {
        HStack(spacing: 5) {
            Image(systemName: "key.fill").font(MeeshyFont.relative(13, weight: .bold)).foregroundStyle(MeeshyColors.warning)
            ForEach(0..<4, id: \.self) { _ in Circle().fill(.white).frame(width: 7, height: 7) }
        }
        .padding(.horizontal, MeeshySpacing.smPlus)
        .frame(height: 30)
        .background(Capsule().fill(MeeshyColors.indigo600))
        .scaleEffect(beat >= 3 ? 1.14 : 1)
    }

    private var server: some View {
        frame(height: 164, radius: MeeshyRadius.xxl) {
            MeeshyRadius.card(MeeshyRadius.sm).fill(MeeshyColors.brandPrimary.opacity(0.14)).frame(width: 80, height: 100)
            Text(verbatim: "Meeshy").font(MeeshyFont.relative(13, weight: .bold)).foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
        }
    }

    private func frame<Content: View>(height: CGFloat, radius: CGFloat, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(spacing: MeeshySpacing.md) { content() }
            .frame(width: 108, height: height)
            .background(MeeshyRadius.card(radius).fill(MeeshyColors.backgroundSecondary(isDark: isDark)))
            .overlay(MeeshyRadius.card(radius).strokeBorder(MeeshyColors.brandPrimary.opacity(0.45), lineWidth: 2))
    }
}

/// Page 4 : l'échelle des échecs, jusqu'à la destruction. Tout ce qui s'y lit vient de `KernelAttemptLadder`.
struct KernelDefenseScene: View {
    /// Les échecs montrés, un par battement : l'entrée et la fin de chaque palier.
    nonisolated static let failures: [Int] = Set([0] + KernelAttemptLadder.rungs.flatMap { [$0.first, $0.last] }).sorted()

    let beat: Int
    let alertsByMail: Bool
    @Environment(\.colorScheme) private var scheme

    private static let pitch: CGFloat = 29
    private static let side: CGFloat = 122

    private var isDark: Bool { scheme == .dark }
    private var count: Int { Self.failures[min(beat, Self.failures.count - 1)] }
    private var rung: KernelAttemptLadder.Rung? { KernelAttemptLadder.reached(after: count) }
    private var isDestroyed: Bool { rung?.destroys == true }

    var body: some View {
        ZStack {
            vault.offset(y: -54)
            verdict.offset(x: 104, y: -92)
            if alertsByMail { mail.offset(x: -108, y: rung == nil ? -54 : -92) }
            dots.offset(y: 44)
            rungs.offset(y: 86)
        }
    }

    private var vault: some View {
        ZStack {
            ForEach(0..<4, id: \.self) { index in
                KernelVaultArt(side: Self.side, filled: isDestroyed ? 0 : KernelCategory.allCases.count)
                    .mask(alignment: quadrant(index)) { Rectangle().frame(width: Self.side / 2 + 0.5, height: Self.side / 2 + 0.5) }
                    .rotationEffect(.degrees(isDestroyed ? (index.isMultiple(of: 2) ? -16 : 14) : 0))
                    .offset(x: isDestroyed ? (index.isMultiple(of: 2) ? -17 : 17) : 0, y: isDestroyed ? (index < 2 ? -9 : 15) : 0)
            }
        }
        .saturation(isDestroyed ? 0.15 : 1)
        .opacity(isDestroyed ? 0.62 : 1)
        .offset(x: count > 0 && !isDestroyed ? (beat.isMultiple(of: 2) ? 5 : -5) : 0)
    }

    private func quadrant(_ index: Int) -> Alignment {
        [Alignment(horizontal: .leading, vertical: .top), Alignment(horizontal: .trailing, vertical: .top),
         Alignment(horizontal: .leading, vertical: .bottom), Alignment(horizontal: .trailing, vertical: .bottom)][index]
    }

    /// Ce que le dernier échec a déclenché : une pause, ou la fin.
    private var verdict: some View {
        VStack(spacing: 3) {
            Image(systemName: isDestroyed ? "trash.fill" : "hourglass").font(MeeshyFont.relative(17, weight: .bold))
            Text(rung.map(KernelIntroCopy.pause) ?? "").font(MeeshyFont.relative(14, weight: .bold)).lineLimit(1).minimumScaleFactor(0.6)
        }
        .foregroundStyle(.white)
        .frame(width: 66, height: 58)
        .background(MeeshyRadius.card(MeeshyRadius.lg).fill(isDestroyed ? MeeshyColors.errorStrong : MeeshyColors.warningInk))
        .scaleEffect(rung == nil ? 0.4 : 1)
        .opacity(rung == nil ? 0 : 1)
    }

    private var mail: some View {
        Image(systemName: "envelope.fill").font(MeeshyFont.relative(21, weight: .semibold)).foregroundStyle(.white)
            .frame(width: 58, height: 44)
            .background(MeeshyRadius.card(MeeshyRadius.md).fill(MeeshyColors.brandPrimary))
            .overlay(alignment: .topTrailing) {
                Circle().fill(MeeshyColors.errorStrong).frame(width: 14, height: 14).offset(x: 4, y: -4)
            }
            .rotationEffect(.degrees(-8))
            .scaleEffect(rung == nil ? 0.4 : 1)
            .opacity(rung == nil ? 0 : 1)
    }

    private func position(_ attempt: CGFloat) -> CGFloat {
        (attempt - CGFloat(KernelAttemptPolicy.destroyAt + 1) / 2) * Self.pitch
    }

    private var dots: some View {
        ZStack {
            Capsule().fill(MeeshyColors.textMuted(isDark: isDark).opacity(0.2))
                .frame(width: Self.pitch * CGFloat(KernelAttemptPolicy.destroyAt), height: 26)
            ForEach(1...KernelAttemptPolicy.destroyAt, id: \.self) { attempt in
                dot(attempt).offset(x: position(CGFloat(attempt)))
            }
        }
    }

    private func dot(_ attempt: Int) -> some View {
        let isSpent = attempt <= count
        let isLast = attempt == KernelAttemptPolicy.destroyAt
        return Circle()
            .fill(isSpent ? (isLast ? MeeshyColors.errorStrong : MeeshyColors.warning) : MeeshyColors.backgroundSecondary(isDark: isDark))
            .overlay {
                if isSpent { Image(systemName: "xmark").font(MeeshyFont.relative(9, weight: .heavy)).foregroundStyle(isLast ? .white : MeeshyColors.indigo950) }
            }
            .frame(width: 20, height: 20)
            .scaleEffect(attempt == count ? 1.25 : 1)
    }

    private var rungs: some View {
        ZStack {
            ForEach(KernelAttemptLadder.rungs) { item in
                let isReached = count >= item.first
                VStack(spacing: 2) {
                    Capsule().frame(width: max(8, Self.pitch * CGFloat(item.last - item.first) + 20), height: 3)
                    Text(KernelIntroCopy.pause(item)).font(MeeshyFont.relative(13, weight: .bold)).lineLimit(1).fixedSize()
                }
                .foregroundStyle(isReached
                                    ? (item.destroys ? MeeshyColors.errorStrong : MeeshyColors.warningText(isDark: isDark))
                                    : MeeshyColors.textMuted(isDark: isDark))
                .offset(x: position(CGFloat(item.first + item.last) / 2))
            }
        }
    }
}

private extension MeeshyColors {
    static func warningText(isDark: Bool) -> Color { isDark ? warning : warningInk }
}

/// Une photo en vingt cases : un ciel, un soleil, une colline. Brouillée, il n'en reste que du bruit.
struct KernelPhotoGrid: View {
    /// 0 : la photo ; 1 : ce que Meeshy reçoit.
    let scramble: CGFloat
    let cell: CGFloat

    private static let columns = 4
    private static let rows = 5
    private static let sky = [MeeshyColors.tileSky, MeeshyColors.indigo200, MeeshyColors.tileSaffron]
    private static let noise = [MeeshyColors.indigo300, MeeshyColors.indigo600, MeeshyColors.indigo900,
                                MeeshyColors.indigo500, MeeshyColors.indigo200]

    var body: some View {
        VStack(spacing: 0) {
            ForEach(0..<Self.rows, id: \.self) { row in
                HStack(spacing: 0) {
                    ForEach(0..<Self.columns, id: \.self) { column in
                        ZStack {
                            Self.photo(row: row, column: column)
                            Self.noise[(row * 7 + column * 3 + row * column) % Self.noise.count].opacity(scramble)
                        }
                        .frame(width: cell, height: cell)
                    }
                }
            }
        }
        .overlay { landscape.opacity(1 - scramble) }
    }

    private static func photo(row: Int, column: Int) -> Color { sky[min(row / 2, sky.count - 1)] }

    private var landscape: some View {
        ZStack {
            LinearGradient(colors: Self.sky, startPoint: .top, endPoint: .bottom)
            Circle().fill(MeeshyColors.tileCoral).frame(width: cell * 1.1).offset(x: cell * 0.7, y: -cell * 0.6)
            Ellipse().fill(MeeshyColors.tileEmerald).frame(width: cell * 5, height: cell * 2.6).offset(x: -cell * 1.2, y: cell * 2.1)
            Ellipse().fill(MeeshyColors.successInk).frame(width: cell * 5, height: cell * 2.2).offset(x: cell * 1.4, y: cell * 2.5)
        }
        .frame(width: cell * CGFloat(Self.columns), height: cell * CGFloat(Self.rows))
        .clipped()
    }
}
