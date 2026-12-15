import SwiftUI
import MeeshySDK
import MeeshyUI

/// Bring dans « Ensemble » sur la face Actions d'un autre (#13936, hiérarchie #19433, planche `Autre-Actions`) :
/// l'action libellée du kit (K32) demande confirmation. Le compte du jour ne s'écrit plus (#24076) : une pastille
/// « 1 » sur l'icône quand il n'en reste qu'un, rien sinon ; VoiceOver garde le compte complet. Épuisé, l'action
/// reste grisée avec son compteur et sa raison. Rien tant que la passerelle ne l'ouvre pas — ni action grisée, ni
/// raison : un blocage ne se devine pas.
struct ProfileBringAction: View {
    @ObservedObject var viewModel: ProfileBringViewModel
    let displayName: String
    let tint: Color
    /// La fiche de la carte retire Bring épuisé (loi 7) ; le profil le garde grisé, avec son compteur.
    var hidesWhenExhausted = false
    /// La fiche de la carte porte l'action dense (disque de 36 pt, #24074).
    var isCompact = false
    @State private var confirming = false
    @Environment(\.locale) private var locale

    private var isShown: Bool {
        guard hidesWhenExhausted else { return viewModel.availability?.available == true }
        return UnifiedMapCardBring.isShown(viewModel.availability, isRinging: viewModel.ringing != nil)
    }

    var body: some View {
        if isShown, let availability = viewModel.availability {
            action(availability)
            .disabled(viewModel.isSending || availability.isExhausted || viewModel.ringing != nil)
            .accessibilityIdentifier("bring.send")
            .confirmationDialog(
                ProfileBringWording.confirmTitle(name: displayName),
                isPresented: $confirming,
                titleVisibility: .visible
            ) {
                Button(ProfileBringWording.confirmSend, role: .destructive) {
                    Task { await viewModel.send(name: displayName) }
                }
                Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main), role: .cancel) {}
            } message: {
                Text(ProfileBringWording.confirmBody(name: displayName))
            }
        }
    }
}

extension ProfileBringAction {
    private static let symbol = "bell.and.waves.left.and.right"

    private func ask() {
        HapticFeedback.medium()
        confirming = true
    }

    /// L'action telle que la loi du reste la sert (`BringRemainingBadge`) : la pastille « 1 » au dernier, le compte
    /// complet à la voix ; épuisée, son compteur discret et sa raison.
    @ViewBuilder
    private func action(_ availability: BringAvailability) -> some View {
        let remaining = BringRemainingBadge.resolve(availability)
        let spokenCount = ProfileBringWording.spokenCount(availability)
        if isCompact {
            UnifiedMapCompactAction(
                title: ProfileBringWording.action, systemImage: Self.symbol, badge: remaining.text(locale: locale),
                tint: tint, label: ProfileBringWording.confirmTitle(name: displayName), value: spokenCount,
                action: { ask() })
        } else {
            MeeshyLabeledAction(
                title: ProfileBringWording.action,
                systemImage: Self.symbol,
                value: remaining == .exhausted ? spokenCount : nil,
                valueKind: .quiet,
                badge: remaining.text(locale: locale),
                badgeLabel: spokenCount,
                isPending: viewModel.isSending,
                tint: tint,
                hint: ProfileBringWording.hint(availability, remaining: remaining, name: displayName),
                label: ProfileBringWording.confirmTitle(name: displayName),
                action: { ask() }
            )
        }
    }
}

/// Sous la grille d'« Ensemble » : la phrase qui dit ce qu'est un Bring (le cas du silencieux derrière un (i)) et,
/// tant que ça sonne chez l'autre, « Annuler le Bring ».
struct ProfileBringRow: View {
    @ObservedObject var viewModel: ProfileBringViewModel
    let displayName: String
    @State private var openNoteID: String?
    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        if viewModel.isOffered {
            VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                MeeshyInfoNoted(note: ProfileBringWording.explainNote, openNoteID: $openNoteID, tint: theme.textSecondary) {
                    Text(ProfileBringWording.explain)
                        .font(.footnote)
                        .foregroundStyle(theme.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if viewModel.ringing != nil {
                    ringingLine
                }
            }
        }
    }

    private var ringingLine: some View {
        HStack(spacing: MeeshySpacing.md) {
            Text("🔔 " + ProfileBringWording.ringing(name: displayName))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(theme.textPrimary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityAddTraits(.updatesFrequently)
            Button(ProfileBringWording.cancel) {
                HapticFeedback.medium()
                viewModel.cancel()
            }
            .font(.footnote.weight(.semibold))
            .foregroundStyle(theme.error)
            .frame(minHeight: MeeshyControlSize.tapTarget)
            .accessibilityIdentifier("bring.cancel")
        }
    }
}
