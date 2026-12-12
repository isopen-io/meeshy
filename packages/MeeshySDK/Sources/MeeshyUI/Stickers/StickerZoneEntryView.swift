import SwiftUI
import MeeshySDK

/// **La saisie des zones d'un item de pack (#23147)** : un champ par zone, étiqueté par la zone et invitant par son
/// texte par défaut, la longueur bornée à la frappe, et l'aperçu VIVANT du sticker tel qu'il partira, dessiné par
/// `StickerRefView`. « Poser » remet la référence bornée par la loi (`StickerInstalledShelfItem.reference(filling:)`) ;
/// une zone laissée vide montre son texte par défaut.
///
/// **La saisie se juge par la loi de la passerelle** (`PackStickerRef.fits(zones:)`, qui rejoue `stickerRefFitsItem`) :
/// un texte que la mise en page de sa zone ne pose pas entier ferait refuser la scène ENTIÈRE à l'envoi. Tant qu'il ne
/// tient pas, « Poser » est grisé et la vue le dit ; rien n'est coupé en silence pour le faire tenir.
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
        let reference = item.reference(filling: texts)
        let fits = reference.fits(zones: item.item.zones)
        ScrollView(.vertical, showsIndicators: false) {
            VStack(spacing: MeeshySpacing.lg) {
                header(reference: reference, fits: fits)
                StickerRefView(ref: .pack(reference), prism: prism, labels: labels)
                    .equatable()
                    .frame(width: Self.previewSide, height: Self.previewSide)
                if !fits { tooLongNotice }
                ForEach(zones, id: \.slot) { zone in
                    field(zone)
                }
            }
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.vertical, MeeshySpacing.lg)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private func header(reference: PackStickerRef, fits: Bool) -> some View {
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
                onPose(reference)
            } label: {
                Text(labels.pose)
                    .font(MeeshyFont.relative(15, weight: .semibold))
                    .foregroundStyle(fits ? MeeshyColors.brandPrimary : Color.secondary)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!fits)
            .accessibilityHint(fits ? "" : labels.tooLong)
            .accessibilityIdentifier("sticker.ref.zones.pose")
        }
    }

    private var tooLongNotice: some View {
        Label(labels.tooLong, systemImage: "exclamationmark.triangle.fill")
            .font(MeeshyFont.relative(13, weight: .medium))
            .foregroundStyle(MeeshyColors.error)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("sticker.ref.zones.tooLong")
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

    /// La saisie d'une zone, coupée à sa LONGUEUR à la frappe (le champ montre ce qui partira) ; les blancs autour
    /// ne se rognent qu'à la pose. La LARGEUR ne coupe rien : elle grise « Poser ».
    private func text(of zone: StickerPackTextZone) -> Binding<String> {
        Binding(
            get: { texts[zone.slot] ?? "" },
            set: { texts[zone.slot] = PackStickerRef.clippedSlotText($0, maxLength: zone.maxLength) }
        )
    }
}
