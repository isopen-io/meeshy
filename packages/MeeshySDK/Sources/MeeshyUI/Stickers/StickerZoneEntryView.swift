import SwiftUI
import MeeshySDK

/// **La saisie des zones d'un item de pack (#23147)** : un champ par zone, étiqueté par la zone et invitant par son
/// texte par défaut, la longueur bornée à la frappe, et l'aperçu VIVANT du sticker tel qu'il partira, dessiné par
/// `StickerRefView`. « Poser » remet la référence bornée par la loi (`StickerInstalledShelfItem.reference(filling:)`) ;
/// une zone laissée vide montre son texte par défaut.
///
/// Vue FEUILLE : elle ne reçoit que l'item, le prisme, les libellés et deux closures ; aucun singleton observé.
struct StickerZoneEntryView: View {
    let item: StickerInstalledShelfItem
    let prism: [String]
    let labels: StickerRefLabels
    let onPose: (PackStickerRef) -> Void
    let onCancel: () -> Void

    @State private var texts: [String: String] = [:]

    static let previewSide: CGFloat = 160

    private var zones: [StickerPackTextZone] { PackStickerRef.declaredZones(item.item.zones) }

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(spacing: MeeshySpacing.lg) {
                header
                StickerRefView(ref: .pack(item.reference(filling: texts)), prism: prism, labels: labels)
                    .equatable()
                    .frame(width: Self.previewSide, height: Self.previewSide)
                ForEach(zones, id: \.slot) { zone in
                    field(zone)
                }
            }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.vertical, MeeshySpacing.lg)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private var header: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Button(action: onCancel) {
                Text(labels.cancel)
                    .font(MeeshyFont.relative(15, weight: .medium))
                    .foregroundStyle(.secondary)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("sticker.ref.zones.cancel")
            Text(item.title)
                .font(MeeshyFont.relative(15, weight: .semibold, design: .rounded))
                .lineLimit(1)
                .frame(maxWidth: .infinity)
                .accessibilityAddTraits(.isHeader)
            Button {
                HapticFeedback.medium()
                onPose(item.reference(filling: texts))
            } label: {
                Text(labels.pose)
                    .font(MeeshyFont.relative(15, weight: .semibold))
                    .foregroundStyle(MeeshyColors.brandPrimary)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("sticker.ref.zones.pose")
        }
    }

    private func field(_ zone: StickerPackTextZone) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            Text(zone.label)
                .font(MeeshyFont.relative(12, weight: .semibold))
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            TextField(zone.defaultText, text: text(of: zone))
                .font(MeeshyFont.relative(15, weight: .medium, design: .rounded))
                .textFieldStyle(.plain)
                .submitLabel(.done)
                .padding(.horizontal, MeeshySpacing.md)
                .frame(minHeight: 44)
                .background(Capsule().fill(Color.primary.opacity(MeeshyOpacity.subtle)))
                .accessibilityLabel(zone.label)
                .accessibilityIdentifier("sticker.ref.zone.\(zone.slot)")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// La saisie d'une zone, coupée à sa longueur à la frappe ; les blancs autour ne se rognent qu'à la pose.
    private func text(of zone: StickerPackTextZone) -> Binding<String> {
        Binding(
            get: { texts[zone.slot] ?? "" },
            set: { texts[zone.slot] = PackStickerRef.clippedSlotText($0, maxLength: zone.maxLength) }
        )
    }
}
