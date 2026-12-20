import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le bloc « Mode fantôme » de Confidentialité (#25125) : l'interrupteur unique, puis les six traces et la position
/// qu'il pose, chacune réglable seule.
///
/// Les rangées lisent l'EFFET (`sharesTrace`), héritages compris : couper la lecture éteint sous les yeux la remise
/// et les médias consultés tant qu'ils n'ont pas été posés. L'interrupteur du haut se lit à l'inverse des rangées —
/// allumé quand toutes sont coupées — et dit « partiel » dès qu'elles ne sont plus d'accord. Son état n'est stocké
/// nulle part : un drapeau à lui mentirait dès qu'un réglage bouge seul.
///
/// Le mode fantôme ne retient aucune trace au Sang (#25217). Masquée, la position est coupée pour tous tant que
/// l'accord au palier du Sang n'est recueilli par aucun client (#20362, #25222) : la rangée le dit.
/// Un refus du serveur défait le geste sur la position, et l'interrupteur le dit par « partiel ».
struct GhostModeSection: View {
    @ObservedObject var prefs: UserPreferencesManager
    @StateObject private var location = LocationGhostModel()
    @Binding var openNoteID: String?
    let accentColor: String

    private let tint = MeeshyColors.tileAmethystHex

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            SettingsSectionHeader(title: GhostModeCopy.title(), icon: "theatermasks.fill", color: tint)
            SettingsSentence(text: GhostModeCopy.orientation())
            SettingsCard(tint: tint) {
                masterRow
                ForEach(TraceKind.allCases, id: \.self) { kind in
                    SettingsSeparator(tint: tint)
                    traceRow(kind)
                }
                SettingsSeparator(tint: tint)
                positionRow
            }
        }
    }

    // MARK: - Rangées

    private var masterRow: some View {
        let traces = prefs.privacy.retainedTraces.count
        let state = GhostModeSwitch.state(retainedTraces: traces, positionMasked: location.isGhost)
        let retained = GhostModeSwitch.retained(traces: traces, positionMasked: location.isGhost)
        let summary = GhostModeCopy.stateSummary(state, retained: retained)
        return SettingsRow(icon: "theatermasks.fill", title: GhostModeCopy.title(), subtitle: summary, color: tint) {
            Toggle("", isOn: Binding(
                get: { state == .on },
                set: { on in
                    prefs.updatePrivacy { $0.setTraceGhost(on) }
                    Task { await location.set(on) }
                }
            ))
            .labelsHidden()
            .tint(Color(hex: accentColor))
            .accessibilityLabel(GhostModeCopy.title())
            .accessibilityValue(summary)
            .accessibilityIdentifier("privacy.ghost.master")
        }
    }

    private var positionRow: some View {
        let title = GhostModeCopy.locationTitle()
        return SettingsRow(icon: "location.fill", title: title, subtitle: GhostModeCopy.locationSummary(), color: tint) {
            Toggle("", isOn: Binding(
                get: { !location.isGhost },
                set: { shares in Task { await location.set(!shares) } }
            ))
            .labelsHidden()
            .tint(Color(hex: accentColor))
            .disabled(location.isBusy)
            .accessibilityLabel(title)
            .accessibilityIdentifier("privacy.ghost.location")
        }
    }

    private func traceRow(_ kind: TraceKind) -> some View {
        let title = GhostModeCopy.title(for: kind)
        return SettingsRow(
            icon: GhostModeCopy.icon(for: kind),
            title: title,
            subtitle: GhostModeCopy.summary(for: kind),
            color: tint,
            note: kind == .read ? SettingsInfoNotes.readReceipts : nil,
            openNoteID: $openNoteID
        ) {
            Toggle("", isOn: Binding(
                get: { prefs.privacy.sharesTrace(kind) },
                set: { shares in prefs.updatePrivacy { $0.setSharesTrace(shares, for: kind) } }
            ))
            .labelsHidden()
            .tint(Color(hex: accentColor))
            .accessibilityLabel(title)
            .accessibilityIdentifier("privacy.ghost.\(kind.rawValue)")
        }
    }
}
