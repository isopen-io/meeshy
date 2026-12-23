import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ma charge telle qu'elle partira : la pile, et son niveau en grand.
struct BatteryAskOwnLevel: View {
    let report: BatteryReport
    @Environment(\.colorScheme) private var colorScheme

    private var tint: Color {
        if report.charging { return MeeshyColors.success }
        return report.level > BatteryContract.lowThreshold ? MeeshyColors.success : MeeshyColors.warning
    }

    /// La pile, à l'encre du texte : celle du kit est faite pour les photos, son liseré blanc se perd sur un fond clair.
    private var cell: some View {
        HStack(spacing: MeeshySpacing.xxs) {
            RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                .strokeBorder(.primary, lineWidth: 3)
                .frame(width: 76, height: 38)
                .overlay(alignment: .leading) {
                    RoundedRectangle(cornerRadius: MeeshyRadius.xs)
                        .fill(tint)
                        .frame(width: 66 * MeeshyBatteryLevelIcon.fillFraction(level: report.level), height: 28)
                        .padding(.leading, 5)
                }
                .overlay { if report.charging { Image(systemName: "bolt.fill").font(MeeshyFont.fixedGlyph(18, weight: .bold)) } }
            Capsule().fill(.primary).frame(width: 4, height: 14)
        }
        .accessibilityHidden(true)
    }

    private var percent: String { (Double(report.level) / 100).formatted(.percent.precision(.fractionLength(0))) }

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: MeeshySpacing.lg) { cell; words }
            VStack(spacing: MeeshySpacing.md) { cell; words }
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.vertical, MeeshySpacing.md)
        .background(RoundedRectangle(cornerRadius: MeeshyRadius.xl).fill(MeeshyColors.controlFill(isDark: colorScheme == .dark)))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("battery.ask.own")
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(BatteryAskWording.ownLevel).font(.subheadline)
                .foregroundStyle(MeeshyColors.textSecondary(isDark: colorScheme == .dark))
            Text(percent).font(.system(.largeTitle, design: .rounded).weight(.bold)).monospacedDigit()
        }
    }
}
