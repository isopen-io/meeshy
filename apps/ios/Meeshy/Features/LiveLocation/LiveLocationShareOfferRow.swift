import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La rangée « Partager ma position en direct »** du sélecteur de lieu (#23886) : le titre, puis une puce par durée.
/// Toucher une durée démarre le partage et referme le sélecteur ; c'est le chemin nominal, en deux gestes.
struct LiveLocationShareOfferRow: View {
    let accentColor: String
    let onChoose: (Int) -> Void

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

            HStack(spacing: MeeshySpacing.sm) {
                ForEach(LiveLocationShareOffer.durations, id: \.self) { minutes in
                    Button {
                        HapticFeedback.light()
                        onChoose(minutes)
                    } label: {
                        Text(LiveLocationShareCopy.duration(minutes: minutes))
                            .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                            .foregroundStyle(Color(hex: accentColor))
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(
                                Capsule().fill(Color(hex: accentColor).opacity(MeeshyOpacity.light))
                            )
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(LiveLocationShareCopy.durationAccessibility(minutes: minutes))
                    .accessibilityHint(LiveLocationShareCopy.title)
                    .accessibilityIdentifier("location.live.duration.\(minutes)")
                }
            }
        }
        .padding(MeeshySpacing.md)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous))
        .padding(.horizontal, MeeshySpacing.md)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("location.live")
    }
}
