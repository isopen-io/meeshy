import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La rangée « Partager ma position en direct »** du sélecteur de lieu (#23886) : le titre, puis une puce par durée.
/// Toucher une durée démarre le partage et referme le sélecteur ; c'est le chemin nominal, en deux gestes.
struct LiveLocationShareOfferRow: View {
    let accentColor: String
    let onChoose: (Int) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.colorScheme) private var scheme

    /// Trois puces par ligne ; deux aux tailles d'accessibilité, où une troisième couperait les mots.
    static func rows(isAccessibilitySize: Bool) -> [[Int]] {
        let perRow = isAccessibilitySize ? 2 : 3
        let all = LiveLocationShareOffer.durations
        return stride(from: 0, to: all.count, by: perRow).map { Array(all[$0..<min($0 + perRow, all.count)]) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Label {
                Text(LiveLocationShareCopy.title)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                    .foregroundStyle(Color.primary)
            } icon: {
                Image(systemName: "location.fill.viewfinder")
                    .foregroundStyle(Color(hex: accentColor))
                    .accessibilityHidden(true)
            }
            .accessibilityAddTraits(.isHeader)
            .accessibilityHint(LiveLocationShareCopy.hint)

            VStack(spacing: MeeshySpacing.sm) {
                ForEach(Self.rows(isAccessibilitySize: typeSize.isAccessibilitySize), id: \.self) { row in
                    HStack(spacing: MeeshySpacing.sm) {
                        ForEach(row, id: \.self) { chip(minutes: $0) }
                    }
                }
            }
        }
        .padding(MeeshySpacing.md)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous), tone: .theme)
        .padding(.horizontal, MeeshySpacing.md)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("location.live")
    }

    private func chip(minutes: Int) -> some View {
        Button {
            onChoose(minutes)
        } label: {
            Text(LiveLocationShareCopy.duration(minutes: minutes))
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                // Sur sa propre teinte, l'accent ne se lit pas : l'encre du thème l'en rapproche jusqu'à 4,5:1.
                .foregroundStyle(Color(hex: AuthorInk.hex(accentColor, for: scheme == .dark ? .dark : .light)))
                .padding(.horizontal, MeeshySpacing.sm)
                .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget)
                .background(Capsule().fill(Color(hex: accentColor).opacity(MeeshyOpacity.light)))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(LiveLocationShareCopy.durationAccessibility(minutes: minutes))
        .accessibilityHint(LiveLocationShareCopy.title)
        .accessibilityIdentifier("location.live.duration.\(minutes)")
    }
}
