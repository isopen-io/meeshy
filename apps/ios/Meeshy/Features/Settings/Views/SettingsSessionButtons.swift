import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Les gestes de session des réglages
//
// Sortis de `SettingsView.swift` : les boutons du pied et le voile de
// déconnexion, sans état propre — l'écran garde ses présentations et passe le geste.

/// **Changer de compte sans rien perdre (#8286).**
///
/// Deux gestes distincts : celui-ci GARDE les sessions et ouvre la liste
/// des comptes de l'appareil (`AccountSwitcherSheet`) ; « Déconnexion »,
/// juste dessous, ferme celle du compte actuel. D'où un habit neutre, et non
/// celui de la destruction : rien n'est perdu.
struct SettingsSwitchAccountButton: View {
    let isDisabled: Bool
    let action: () -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        MeeshyButton(String(localized: "settings.switchAccount.title",
                            defaultValue: "Changer de compte", bundle: .main),
                     systemImage: "person.2.arrow.trianglehead.counterclockwise",
                     kind: .outline, width: .fill, tint: theme.textPrimary, action: action)
            .disabled(isDisabled)
            .accessibilityHint(String(localized: "settings.switchAccount.message",
                                      defaultValue: "Passez d’un compte à l’autre sans vous déconnecter.",
                                      bundle: .main))
    }
}

/// « Déconnexion » : ferme la session du compte actuel, après confirmation.
struct SettingsLogoutButton: View {
    let isDisabled: Bool
    let action: () -> Void

    var body: some View {
        // Le libellé reste statique : le voile de `SettingsView` montre l'attente,
        // et le `.disabled` ci-dessous empêche le double toucher.
        MeeshyButton(String(localized: "settings.logout.title", bundle: .main),
                     systemImage: "rectangle.portrait.and.arrow.forward",
                     kind: .danger, width: .fill, action: {
            HapticFeedback.heavy()
            action()
        })
        .disabled(isDisabled)
        .accessibilityLabel(String(localized: "settings.logout.a11y", bundle: .main))
        .accessibilityHint(String(localized: "settings.logout.hint", bundle: .main))
    }
}

/// « Supprimer le compte », seul et en dernier (#18589) : un geste qu'on fait
/// une fois ne voisine pas avec les réglages de tous les jours. La feuille
/// qu'il ouvre demande encore la confirmation.
struct SettingsDeleteAccountButton: View {
    let isDisabled: Bool
    let action: () -> Void

    /// Un contour rouge : `.outline` peint son encre de la teinte, et
    /// `isDestructive` ne rougit pas un contour.
    var body: some View {
        MeeshyButton(String(localized: "settings.delete_account", bundle: .main),
                     systemImage: "person.crop.circle.badge.minus",
                     kind: .outline, width: .fill, tint: MeeshyColors.error, action: {
            HapticFeedback.heavy()
            action()
        })
        .disabled(isDisabled)
        .accessibilityLabel(String(localized: "settings.delete_account", bundle: .main))
        .accessibilityHint(String(localized: "settings.delete_account.hint", bundle: .main))
    }
}

/// **Le voile « Déconnexion en cours »** pendant `await authManager.logout()`
/// (quiesce puis purge, 300 à 800 ms). L'alerte système ne porte pas de
/// progression sur son bouton : le voile la montre et absorbe les touchers,
/// pour qu'aucun n'ouvre une navigation orpheline pendant la purge. Son fondu
/// est porté par le conteneur, qui observe la valeur : posé sur la vue
/// insérée, il ne jouait jamais.
struct SettingsLogoutVeil: View {
    let isVisible: Bool

    var body: some View {
        ZStack {
            if isVisible {
                veil.transition(.opacity)
            }
        }
        .meeshyMotion(.rise, value: isVisible)
    }

    private var veil: some View {
        ZStack {
            Color.black.opacity(MeeshyOpacity.strong).ignoresSafeArea()
            VStack(spacing: MeeshySpacing.md + 2) {
                ProgressView()
                    .progressViewStyle(.circular)
                    .controlSize(.large)
                    .tint(.white)
                Text(String(localized: "settings.logout.inprogress", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .medium))
                    .foregroundStyle(.white)
            }
            .padding(.horizontal, MeeshySpacing.xxxl)
            .padding(.vertical, MeeshySpacing.xxl)
            .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg), tone: .deep)
        }
        .accessibilityElement(children: .combine)
    }
}
