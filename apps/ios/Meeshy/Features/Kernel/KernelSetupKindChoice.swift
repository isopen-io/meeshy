import MeeshySDK
import MeeshyUI
import SwiftUI

/// N1a — le type du code (#26027) : deux grands choix qui se partagent l'écran. Chacun tape son code au même rythme :
/// on VOIT lequel est le plus court ; ce qui se compare est compté (`KernelCodeKind`), jamais affirmé.
struct KernelSetupKindChoice: View {
    let kind: KernelCodeKind
    let choose: (KernelCodeKind) -> Void
    let onContinue: () -> Void

    @State private var typed = 0
    @Environment(\.kernelSceneBeat) private var frozenBeat
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    private static let longest = KernelCodeKind.alphanumeric.minimumLength
    /// De quoi montrer solidité, nombre de codes et nombre de touches dans chaque carte.
    private static let roomyHeight: CGFloat = 670

    var body: some View {
        KernelSetupPage(heading: KernelSetupCopy.kindTitle, sentence: KernelSetupCopy.kindSentence, fillsHeight: true,
                        primary: KernelSetupCopy.continueLabel, onPrimary: onContinue) { height in
            VStack(spacing: MeeshySpacing.smPlus) {
                option(.alphanumeric, isRoomy: height >= Self.roomyHeight)
                option(.digits, isRoomy: height >= Self.roomyHeight)
            }
        }
        .task(id: isPlaying) { await play() }
    }

    private var isPlaying: Bool {
        frozenBeat == nil && KernelSceneClock.plays(isCurrent: true, isActive: scenePhase == .active, reduceMotion: reduceMotion)
    }

    private var shownKeys: Int { frozenBeat ?? (reduceMotion ? Self.longest : typed) }

    private func play() async {
        guard isPlaying else { return }
        typed = 0
        while true {
            guard await KernelSceneClock.waited(.milliseconds(typed == Self.longest ? 2_800 : 330)) else { return }
            meeshyWithMotion(.morph, reduceMotion: false) { typed = typed == Self.longest ? 0 : typed + 1 }
        }
    }

    private func option(_ value: KernelCodeKind, isRoomy: Bool) -> some View {
        let isChosen = kind == value
        return MeeshyGroupCard(surface: isChosen ? .accent : .raised, tint: MeeshyColors.brandPrimary, isFeatured: isChosen,
                               label: KernelSetupCopy.kindSpoken(value),
                               onPress: { meeshyWithMotion(.morph, reduceMotion: reduceMotion) { choose(value) } },
                               accessory: { EmptyView() }, media: { EmptyView() }, emblem: { EmptyView() },
                               content: { KernelCodeKindCard(kind: value, isChosen: isChosen, typed: shownKeys, isRoomy: isRoomy) },
                               footer: { EmptyView() })
            .accessibilityAddTraits(isChosen ? .isSelected : [])
    }
}

/// Le contenu d'un choix : ce que l'on tape, combien de codes il faudrait essayer, sa solidité.
private struct KernelCodeKindCard: View {
    let kind: KernelCodeKind
    let isChosen: Bool
    let typed: Int
    let isRoomy: Bool
    @Environment(\.colorScheme) private var scheme

    private var isDark: Bool { scheme == .dark }

    var body: some View {
        VStack(alignment: .leading, spacing: isRoomy ? MeeshySpacing.sm : MeeshySpacing.xsPlus) {
            title
            Text(KernelSetupCopy.kindDetail(kind))
                .font(MeeshyFont.relative(MeeshyFont.labelSize))
                .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
            Spacer(minLength: 0)
            KernelCodePreview(kind: kind, typed: typed)
            Spacer(minLength: 0)
            combinations
            MeeshyMeter(value: Double(kind.sampleStrength), total: 4, label: KernelSetupCopy.strength,
                        spokenValue: KernelSetupCopy.strengthLabel(kind.sampleStrength), form: .stepped(count: 4),
                        kind: kind == .alphanumeric ? .ok : .warn, size: .s8,
                        title: KernelSetupCopy.strength, valueText: KernelSetupCopy.strengthLabel(kind.sampleStrength))
            if isRoomy {
                Label(KernelSetupCopy.kindSpeed(kind), systemImage: kind == .alphanumeric ? "keyboard" : "circle.grid.3x3.fill")
                    .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .medium))
                    .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
            }
        }
        .padding(isRoomy ? MeeshySpacing.lg : MeeshySpacing.mdPlus)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var title: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: MeeshySpacing.xsPlus) { name.lineLimit(1); Spacer(minLength: 0); marks }
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) { marks; name }
        }
    }

    private var name: some View {
        Text(KernelSetupCopy.kindName(kind)).font(MeeshyFont.relative(MeeshyFont.subtitleSize, weight: .bold))
    }

    private var marks: some View {
        HStack(spacing: MeeshySpacing.sm) {
            if kind == .alphanumeric { MeeshyBadge(.label(KernelSetupCopy.recommended), kind: .accent) }
            Image(systemName: isChosen ? "checkmark.circle.fill" : "circle")
                .font(MeeshyFont.relative(MeeshyFont.title3Size, weight: .semibold))
                .foregroundStyle(isChosen ? MeeshyColors.brandPrimary : MeeshyColors.textMuted(isDark: isDark))
        }
    }

    private var combinations: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(kind.announcedCombinations.formatted())
                .font(MeeshyFont.relative(MeeshyFont.title3Size, weight: .heavy, design: .rounded)).monospacedDigit()
                .lineLimit(1).minimumScaleFactor(0.5)
            Text(KernelSetupCopy.kindCombinations(kind))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
        }
    }
}

/// L'aperçu de saisie : une case par caractère, remplie au rythme des frappes. Un code se lit toujours de gauche à droite.
private struct KernelCodePreview: View {
    let kind: KernelCodeKind
    let typed: Int
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            ForEach(Array(kind.sample.enumerated()), id: \.offset) { index, character in
                cell(character, isTyped: index < typed, isNext: index == typed)
            }
        }
        .frame(maxWidth: .infinity)
        .environment(\.layoutDirection, .leftToRight)
        .dynamicTypeSize(.large)
    }

    private func cell(_ character: Character, isTyped: Bool, isNext: Bool) -> some View {
        MeeshyRadius.card(MeeshyRadius.smPlus)
            .fill(isTyped ? MeeshyColors.brandPrimary : MeeshyColors.textMuted(isDark: scheme == .dark).opacity(0.14))
            .overlay(MeeshyRadius.card(MeeshyRadius.smPlus).strokeBorder(MeeshyColors.brandPrimary, lineWidth: isNext ? 2 : 0))
            .overlay {
                Text(String(character).uppercased()).font(MeeshyFont.relative(20, weight: .bold, design: .rounded)).foregroundStyle(.white)
                    .opacity(isTyped ? 1 : 0).scaleEffect(isTyped ? 1 : 0.4)
            }
            .frame(maxWidth: 48).frame(height: 40)
    }
}
