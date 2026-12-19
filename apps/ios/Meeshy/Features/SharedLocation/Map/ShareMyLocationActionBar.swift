import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La barre d'action de « Partager ma position »** (#24829) : posée en bas de la feuille, elle reste visible quelle que
/// soit la longueur de la liste. La durée en puces, la capsule qui résume la précision et les options (et ouvre leurs
/// réglages), puis « Partager ». Elle ne garde rien : l'hôte possède chaque valeur.
struct ShareMyLocationActionBar: View {
    let duration: SharedLocationShareTerm
    let opensUntilStopped: Bool
    let summary: String
    let shareTitle: String
    let isPending: Bool
    let disabledReason: String?
    /// « Jusqu'à l'arrivée » (#24709) : la puce, quand elle est proposée.
    var arrival: MeeshyChip<String>? = nil
    let onDuration: (SharedLocationShareTerm) -> Void
    let onSettings: () -> Void
    let onShare: () -> Void
    var onArrival: () -> Void = {}

    @Environment(\.locale) private var locale

    var body: some View {
        VStack(spacing: MeeshySpacing.md) {
            MeeshyChipRow(
                ShareMyLocationDurationChips.terms.map(chip(for:)) + [arrival].compactMap { $0 } + [settingsChip],
                selection: [ShareMyLocationTermRule.id(of: duration)],
                label: ShareLocationWording.durationTitle,
                surface: .theme,
                size: .compact,
                onChange: { _, tapped in
                    guard let term = ShareMyLocationTermRule.term(id: tapped) else { return }
                    onDuration(term)
                },
                onAction: { tapped in
                    if tapped == Self.settingsID { onSettings() }
                    if tapped == ShareMyLocationArrivalChip.id { onArrival() }
                }
            )
            MeeshyButton(shareTitle, systemImage: "location.fill", kind: .accent, width: .fill,
                         isPending: isPending, disabledReason: disabledReason, action: onShare)
                .accessibilityIdentifier("sharedLocation.share.send")
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.vertical, MeeshySpacing.md)
        .background(.bar)
        .overlay(alignment: .top) { Divider() }
        .accessibilityIdentifier("sharedLocation.share.actionBar")
    }

    private func chip(for term: SharedLocationShareTerm) -> MeeshyChip<String> {
        let enabled = ShareMyLocationDurationChips.isEnabled(term, opensUntilStopped: opensUntilStopped)
        return MeeshyChip(
            id: ShareMyLocationTermRule.id(of: term),
            title: ShareMyLocationDurationChips.title(of: term, locale: locale),
            systemImage: term == .untilStopped ? (enabled ? nil : "lock.fill") : nil,
            isEnabled: enabled,
            accessibilityLabel: ShareMyLocationCopy.shareFor(term),
            hint: term == .untilStopped && !enabled ? ShareMyLocationCopy.bloodOnly : nil,
            accessibilityIdentifier: "sharedLocation.share.duration." + ShareMyLocationTermRule.id(of: term)
        )
    }

    private static let settingsID = "settings"

    /// La capsule des réglages : une puce de MENU (elle n'entre jamais dans la sélection), qui résume la précision et
    /// les options, et ouvre leurs réglages.
    private var settingsChip: MeeshyChip<String> {
        MeeshyChip(
            id: Self.settingsID,
            title: summary,
            systemImage: "slider.horizontal.3",
            trailing: .chevron,
            kind: .menu,
            accessibilityLabel: ShareMyLocationCopy.settingsTitle + ", " + summary,
            accessibilityIdentifier: "sharedLocation.share.settings"
        )
    }
}
