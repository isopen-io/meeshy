import SwiftUI
import MeeshySDK
import MeeshyUI

/// LES ZONES, EN LISTE (#21324, planche « accessibilité ») : ce qu'un lecteur d'écran parcourt à la place de la carte,
/// qui lui est muette. Chaque ligne dit de quoi la zone est surtout faite et à quelle distance elle est de moi ; la
/// toucher ouvre sa feuille. Une zone sous le seuil n'y figure pas ; sans zone, la liste dit pourquoi (#21397). Des
/// valeurs et une closure.
struct UnifiedMapZoneList: View {
    let zones: [UnifiedMapZone]
    let enabled: Set<PublicationKind>
    let me: UnifiedMapPoint?
    /// Ce que la liste dit quand le cadre n'a aucune zone à ouvrir.
    let emptyText: String
    let onOpen: (UnifiedMapZone) -> Void

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.locale) private var locale

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            Text(UnifiedMapPublicationCopy.zonesList)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                .foregroundStyle(MeeshyColors.textSecondary(isDark: colorScheme == .dark))
                .accessibilityAddTraits(.isHeader)
            if zones.isEmpty {
                Text(emptyText)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                    .foregroundStyle(MeeshyColors.textMuted(isDark: colorScheme == .dark))
                    .frame(maxWidth: .infinity, minHeight: UnifiedMapKindChip.minimumTarget, alignment: .leading)
                    .accessibilityIdentifier("unifiedMap.zones.empty")
            }
            ForEach(Array(zones.enumerated()), id: \.offset) { _, zone in
                Button(action: { onOpen(zone) }) {
                    Text(label(of: zone))
                        .font(MeeshyFont.relative(MeeshyFont.bodySize))
                        .foregroundStyle(MeeshyColors.textPrimary(isDark: colorScheme == .dark))
                        .frame(maxWidth: .infinity, minHeight: UnifiedMapKindChip.minimumTarget, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .accessibilityIdentifier("unifiedMap.zones.list")
    }

    private func label(of zone: UnifiedMapZone) -> String {
        let headline = UnifiedMapPublicationCopy.headline(UnifiedMapZoneSheetModel.headline(zone.cell, enabled: enabled))
        guard let me else { return headline }
        let meters = LocationMapRules.distanceMeters(fromLatitude: me.latitude, fromLongitude: me.longitude,
                                                     toLatitude: zone.center.latitude, toLongitude: zone.center.longitude)
        return "\(headline) · \(LocationMapCopy.distance(meters, locale: locale))"
    }
}
