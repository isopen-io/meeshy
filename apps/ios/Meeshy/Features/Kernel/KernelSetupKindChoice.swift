import MeeshySDK
import MeeshyUI
import SwiftUI

/// N1a — le type du code (#26027) : deux grands choix qui se partagent l'écran. Chacun tape son code au même rythme :
/// on VOIT lequel est le plus court, et la jauge dit lequel est le plus difficile à trouver.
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
    /// Sous la première, les deux cartes se resserrent pour se voir ensemble ; au-dessus de la seconde, elles respirent.
    private static let tightHeight: CGFloat = 540
    private static let roomyHeight: CGFloat = 670

    var body: some View {
        KernelSetupPage(heading: KernelSetupCopy.kindTitle, sentence: KernelSetupCopy.kindSentence, fillsHeight: true,
                        primary: KernelSetupCopy.continueLabel, onPrimary: onContinue) { height in
            VStack(spacing: MeeshySpacing.smPlus) {
                option(.alphanumeric, height: height)
                option(.digits, height: height)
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

    private func option(_ value: KernelCodeKind, height: CGFloat) -> some View {
        let isChosen = kind == value
        return MeeshyGroupCard(surface: isChosen ? .accent : .raised, tint: MeeshyColors.brandPrimary, isFeatured: isChosen,
                               label: KernelSetupCopy.kindSpoken(value),
                               onPress: { meeshyWithMotion(.morph, reduceMotion: reduceMotion) { choose(value) } },
                               accessory: { EmptyView() }, media: { EmptyView() }, emblem: { EmptyView() },
                               content: { KernelCodeKindCard(kind: value, isChosen: isChosen, typed: shownKeys,
                                                             isTight: height < Self.tightHeight, isRoomy: height >= Self.roomyHeight) },
                               footer: { EmptyView() })
            .accessibilityAddTraits(isChosen ? .isSelected : [])
    }
}

/// Le contenu d'un choix : ce que l'on tape, ce que ça change, sa solidité.
private struct KernelCodeKindCard: View {
    let kind: KernelCodeKind
    let isChosen: Bool
    let typed: Int
    let isTight: Bool
    let isRoomy: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dynamicTypeSize) private var typeSize

    private var isDark: Bool { scheme == .dark }

    var body: some View {
        VStack(alignment: .leading, spacing: isRoomy ? MeeshySpacing.sm : MeeshySpacing.xsPlus) {
            title
            Text(KernelSetupCopy.kindDetail(kind))
                .font(MeeshyFont.relative(MeeshyFont.labelSize))
                .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
            Spacer(minLength: 0)
            KernelCodePreview(kind: kind, typed: typed, keyHeight: isTight ? 32 : 44)
            if kind == .alphanumeric {
                Text(KernelSetupCopy.ruleLength)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                    .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
                    .frame(maxWidth: .infinity)
            }
            Spacer(minLength: 0)
            MeeshyMeter(value: Double(kind.sampleStrength), total: 4, label: KernelSetupCopy.strength,
                        spokenValue: KernelSetupCopy.strengthLabel(kind.sampleStrength), form: .stepped(count: 4),
                        kind: kind == .alphanumeric ? .ok : .warn, size: .s8,
                        title: KernelSetupCopy.strength, valueText: KernelSetupCopy.strengthLabel(kind.sampleStrength))
        }
        .padding(isRoomy ? MeeshySpacing.lg : (isTight ? MeeshySpacing.md : MeeshySpacing.mdPlus))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    @ViewBuilder
    private var title: some View {
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) { marks; name }
        } else {
            HStack(spacing: MeeshySpacing.xsPlus) {
                name.lineLimit(1).minimumScaleFactor(0.75)
                Spacer(minLength: 0)
                marks.fixedSize()
            }
        }
    }

    private var name: some View {
        Text(KernelSetupCopy.kindName(kind)).font(MeeshyFont.relative(isTight ? MeeshyFont.headlineSize : MeeshyFont.subtitleSize, weight: .bold))
    }

    private var marks: some View {
        HStack(spacing: MeeshySpacing.sm) {
            if kind == .alphanumeric { MeeshyBadge(.label(KernelSetupCopy.recommended), kind: .accent) }
            Image(systemName: isChosen ? "checkmark.circle.fill" : "circle")
                .font(MeeshyFont.relative(MeeshyFont.title3Size, weight: .semibold))
                .foregroundStyle(isChosen ? MeeshyColors.brandPrimary : MeeshyColors.textMuted(isDark: isDark))
        }
    }
}

/// L'aperçu de saisie : une case par caractère, remplie au rythme des frappes. Un code se lit toujours de gauche à droite.
private struct KernelCodePreview: View {
    let kind: KernelCodeKind
    let typed: Int
    let keyHeight: CGFloat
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
            .frame(maxWidth: 48).frame(height: keyHeight)
    }
}
