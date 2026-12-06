import SwiftUI
import MeeshySDK
import MeeshyUI

/// LES ZONES, EN LISTE (#21324, planche « accessibilité ») : ce qu'un lecteur d'écran parcourt à la place de la carte,
/// qui lui est muette. Chaque ligne dit de quoi la zone est surtout faite et à quelle distance elle est de moi ; la
/// toucher ouvre sa feuille. Une zone sous le seuil n'y figure pas. Sous les zones, les publications proches du
/// centre de la vue, chacune ouvrable : sur une vue serrée, la liste n'est jamais vide quand la carte a de quoi la
/// remplir (#21558). Sans zone ni publication, la liste ne se monte pas (#21420). Des valeurs et des closures.
struct UnifiedMapZoneList: View {
    let zones: [UnifiedMapZone]
    let publications: [UnifiedMapZonePublication]
    let enabled: Set<PublicationKind>
    let me: UnifiedMapPoint?
    let onOpen: (UnifiedMapZone) -> Void
    let onOpenPublication: (String) -> Void

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.locale) private var locale

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            if !zones.isEmpty {
                zoneRows
            }
            if !publications.isEmpty {
                publicationRows
            }
        }
        .accessibilityIdentifier("unifiedMap.zones.list")
    }

    private func header(_ text: String) -> some View {
        Text(text)
            .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
            .foregroundStyle(MeeshyColors.textSecondary(isDark: colorScheme == .dark))
            .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder
    private var publicationRows: some View {
        header(UnifiedMapPublicationCopy.tab(.publications))
        ForEach(publications) { publication in
            NearbyPostRow(post: publication.post, distanceMeters: publication.distanceMeters,
                          onOpen: { onOpenPublication(publication.id) })
                .overlay(alignment: .bottomTrailing) {
                    UnifiedMapKindTag(kind: publication.kind)
                        .padding(MeeshySpacing.sm)
                }
        }
    }

    @ViewBuilder
    private var zoneRows: some View {
        header(UnifiedMapPublicationCopy.zonesList)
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

    private func label(of zone: UnifiedMapZone) -> String {
        let headline = UnifiedMapPublicationCopy.headline(UnifiedMapZoneSheetModel.headline(zone.cell, enabled: enabled))
        guard let me else { return headline }
        let meters = LocationMapRules.distanceMeters(fromLatitude: me.latitude, fromLongitude: me.longitude,
                                                     toLatitude: zone.center.latitude, toLongitude: zone.center.longitude)
        return "\(headline) · \(LocationMapCopy.distance(meters, locale: locale))"
    }
}
