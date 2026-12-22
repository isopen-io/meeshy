import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

struct SupportView: View {
    @Environment(\.dismiss) private var dismiss
    /// Un bouton explicite « Noter l'app » ouvre la page d'avis de l'App
    /// Store : `requestReview` reste soumis aux heuristiques d'iOS (environ
    /// trois fois par an, jamais en TestFlight) et laissait le toucher sans
    /// effet une fois le quota atteint.
    @Environment(\.openURL) private var openURL
    private var theme: ThemeManager { ThemeManager.shared }

    private let accentColor = MeeshyColors.successHex

    private var appVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0.0"
    }

    private var buildNumber: String {
        Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
    }

    var body: some View {
        ZStack {
            theme.backgroundGradient.ignoresSafeArea()

            CollapsibleHeaderPage(
                title: String(localized: "support.title", defaultValue: "Aide et support", bundle: .main),
                onBack: { dismiss() },
                titleColor: theme.textPrimary,
                backArrowColor: Color(hex: accentColor),
                backgroundColor: theme.backgroundPrimary,
                content: { pageContent }
            )
        }
    }

    // MARK: - Content

    private var pageContent: some View {
        VStack(spacing: MeeshySpacing.xl) {
            helpSection
            contactSection
            reportSection
            infoSection
            Spacer().frame(height: 40)
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.lg)
    }

    // MARK: - Help Section

    private var helpSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SettingsSectionHeader(title: String(localized: "support.help.title", defaultValue: "Obtenir de l'aide", bundle: .main), icon: "lifepreserver.fill", color: accentColor)

            SettingsCard(tint: accentColor) {
                supportLink(icon: "book.fill", title: String(localized: "support.help.center", defaultValue: "Centre d'aide", bundle: .main), url: "https://meeshy.me/help", color: accentColor)
                SettingsSeparator(tint: accentColor)
                supportLink(icon: "questionmark.circle.fill", title: String(localized: "support.help.faq", defaultValue: "FAQ", bundle: .main), url: "https://meeshy.me/faq", color: accentColor)
                SettingsSeparator(tint: accentColor)
                supportButton(icon: "star.fill", title: String(localized: "support.help.rate", defaultValue: "Noter l'app", bundle: .main), color: accentColor) {
                    openURL(SupportReviewLink.url)
                }
            }
        }
    }

    // MARK: - Contact Section

    private var contactSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SettingsSectionHeader(title: String(localized: "support.contact.title", defaultValue: "Nous contacter", bundle: .main), icon: "envelope.fill", color: MeeshyColors.infoHex)

            SettingsCard(tint: MeeshyColors.infoHex) {
                supportLink(icon: "envelope.fill", title: String(localized: "support.contact.email", defaultValue: "E-mail du support", bundle: .main), url: "mailto:support@meeshy.me", color: MeeshyColors.infoHex)
                SettingsSeparator(tint: MeeshyColors.infoHex)
                supportLink(icon: "at", title: String(localized: "support.contact.twitter", defaultValue: "Twitter / X", bundle: .main), url: "https://twitter.com/meeshy", color: MeeshyColors.infoHex)
            }
        }
    }

    // MARK: - Report Section

    private var reportSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SettingsSectionHeader(title: String(localized: "support.report.title", defaultValue: "Signaler un problème", bundle: .main), icon: "exclamationmark.bubble.fill", color: MeeshyColors.warningHex)

            SettingsCard(tint: MeeshyColors.warningHex) {
                supportLink(icon: "ladybug.fill", title: String(localized: "support.report.bug", defaultValue: "Signaler un bug", bundle: .main), url: "mailto:bugs@meeshy.me?subject=Bug%20Report%20-%20Meeshy%20iOS", color: MeeshyColors.warningHex)
                SettingsSeparator(tint: MeeshyColors.warningHex)
                supportLink(icon: "lightbulb.fill", title: String(localized: "support.report.feature", defaultValue: "Suggérer une fonctionnalité", bundle: .main), url: "mailto:features@meeshy.me?subject=Feature%20Suggestion%20-%20Meeshy%20iOS", color: MeeshyColors.warningHex)
            }
        }
    }

    // MARK: - Info Section

    private var infoSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SettingsSectionHeader(title: String(localized: "support.info.title", defaultValue: "Informations", bundle: .main), icon: "info.circle", color: MeeshyColors.neutral500Hex)

            SettingsCard(tint: MeeshyColors.neutral500Hex) {
                infoRow(icon: "sparkles", title: String(localized: "support.info.version", defaultValue: "Version", bundle: .main), value: appVersion, color: MeeshyColors.neutral500Hex)
                SettingsSeparator(tint: MeeshyColors.neutral500Hex)
                infoRow(icon: "hammer.fill", title: String(localized: "support.info.build", defaultValue: "Build", bundle: .main), value: buildNumber, color: MeeshyColors.neutral500Hex)
                SettingsSeparator(tint: MeeshyColors.neutral500Hex)
                infoRow(icon: "apple.logo", title: String(localized: "support.info.platform", defaultValue: "Plateforme", bundle: .main), value: "iOS \(UIDevice.current.systemVersion)", color: MeeshyColors.neutral500Hex)
            }
        }
    }

    // MARK: - Helpers

    /// Le nom de ce qu'ouvre un lien : le format du catalogue porte la place
    /// du titre, jamais une valeur interpolée sous une clé explicite.
    static func opensHint(_ title: String) -> String {
        String(format: String(localized: "support.a11y.opens", defaultValue: "Ouvre %@", bundle: .main), title)
    }

    @ViewBuilder
    private func supportLink(icon: String, title: String, url: String, color: String) -> some View {
        if let destination = URL(string: url) {
            Link(destination: destination) {
                SettingsRow(icon: icon, title: title, color: color) {
                    Image(systemName: "arrow.up.right")
                        .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold))
                        .foregroundStyle(Color(hex: color))
                        .accessibilityHidden(true)
                }
            }
            .accessibilityLabel(title)
            .accessibilityHint(Self.opensHint(title))
        }
    }

    private func supportButton(icon: String, title: String, color: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            SettingsRow(icon: icon, title: title, color: color) {
                SettingsRowChevron()
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
    }

    private func infoRow(icon: String, title: String, value: String, color: String) -> some View {
        SettingsRow(icon: icon, title: title, color: color) {
            Text(value)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                .foregroundStyle(theme.textMuted)
                .textSelection(.enabled)
        }
        .accessibilityElement(children: .combine)
    }
}

/// La page « Écrire un avis » de Meeshy sur l'App Store, dérivée de la fiche
/// que l'invite de mise à jour ouvre déjà : un seul identifiant d'app.
enum SupportReviewLink {
    static var url: URL {
        var components = URLComponents(url: UpgradeGateView.defaultStoreURL, resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "action", value: "write-review")]
        return components?.url ?? UpgradeGateView.defaultStoreURL
    }
}
