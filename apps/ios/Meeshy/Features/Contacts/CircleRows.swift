import SwiftUI
import MeeshySDK
import MeeshyUI

/// La ligne d'un lien (#13938) : la personne, son niveau, ce qui manque pour monter, et l'action de montée quand la loi
/// de demande la laisse proposer. Toucher la ligne ouvre la fiche du lien ; un appui long, où que le doigt se pose,
/// ouvre l'aperçu de la personne et son menu (vue Amis v3, K1).
struct CircleRowView: View {
    @ObservedObject var viewModel: CirclesViewModel
    let row: CirclesViewModel.Row
    /// Voir le profil de la personne, depuis le menu de son aperçu ; `nil` : l'hôte ne sait pas l'ouvrir.
    var onProfile: (() -> Void)?
    let onOpen: () -> Void
    private var theme: ThemeManager { ThemeManager.shared }

    private var name: String { viewModel.name(of: row.id, fallback: row.person?.name) }
    private var summary: CircleProgressSummary { CircleProgressSummary.make(row.link) }

    var body: some View {
        HStack(spacing: MeeshySpacing.mdPlus) {
            Button(action: onOpen) {
                HStack(spacing: MeeshySpacing.mdPlus) {
                    LivePresence { MeeshyAvatar(
                        name: name,
                        context: .userListItem,
                        accentColor: DynamicColorGenerator.colorForName(name),
                        avatarURL: row.person?.avatarURL,
                        presenceState: PresenceManager.shared.knownPresenceState(for: row.id),
                        ring: row.person?.ring
                    ) }
                    .accessibilityHidden(true)
                    texts
                    Spacer(minLength: MeeshySpacing.sm)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(accessibilityDescription)
            .accessibilityAddTraits(.isButton)

            trailing
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.vertical, MeeshySpacing.md)
        .modifier(CirclePersonPreview(person: row.person, name: name, circle: row.link.effectiveLevel, onOpen: onProfile))
        .animation(.easeOut(duration: 0.2), value: viewModel.pendingLevel(for: row.id))
    }

    private var texts: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
            Text(name)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(theme.textPrimary)
                .lineLimit(1)
            if let line = summary.text(levelTitle: { viewModel.title(of: $0) }) {
                Text(line)
                    .font(.footnote)
                    .foregroundStyle(theme.textSecondary)
                    .lineLimit(2)
            }
        }
    }

    @ViewBuilder
    private var trailing: some View {
        if let waiting = viewModel.pendingLevel(for: row.id) {
            Text(String(format: String(localized: "circles.pending", defaultValue: "Demande envoyée · %@", bundle: .main), viewModel.title(of: waiting)))
                .font(.caption.weight(.semibold))
                .foregroundStyle(theme.textMuted)
                .multilineTextAlignment(.trailing)
                .frame(maxWidth: 120, alignment: .trailing)
        } else if case .available(let target) = row.link.raiseOffer() {
            let targetTitle = viewModel.title(of: target)
            Button {
                Task { await viewModel.requestRaise(row.link) }
            } label: {
                Text(String(format: String(localized: "circles.action.request", defaultValue: "Demander %@", bundle: .main), targetTitle))
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, MeeshySpacing.md)
                    .frame(minHeight: MeeshyControlSize.tapTarget)
                    .background(Capsule().fill(CircleLevelColor.color(for: target)))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(String(format: String(localized: "circles.action.request.a11y", defaultValue: "Demander le niveau %1$@ à %2$@", bundle: .main), targetTitle, name))
        }
    }

    private var accessibilityDescription: String {
        [name, viewModel.title(of: row.link.effectiveLevel), summary.text(levelTitle: { viewModel.title(of: $0) })]
            .compactMap { $0 }
            .joined(separator: ", ")
    }
}
