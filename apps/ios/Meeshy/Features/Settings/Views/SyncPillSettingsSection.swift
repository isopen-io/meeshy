import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce que la pastille de synchronisation montre** (#25336), réglé famille par
/// famille, et la frappe par destination. Réglage local à l'appareil.
///
/// Les envois qui ont échoué et les alertes de sécurité des proches n'ont pas
/// d'interrupteur : ils demandent une réaction, la note de pied le dit.
struct SyncPillSettingsSection: View {
    @ObservedObject var store: SyncPillPreferencesStore
    private var theme: ThemeManager { ThemeManager.shared }

    private let color = MeeshyColors.brandPrimary

    init(store: SyncPillPreferencesStore = .shared) {
        self.store = store
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            header

            VStack(spacing: 0) {
                row(icon: "ellipsis.bubble.fill", key: "settings.syncPill.typingDirect",
                    title: String(localized: "settings.syncPill.typingDirect", defaultValue: "Frappe dans mes conversations privées", bundle: .main),
                    keyPath: \.typingInDirect)
                row(icon: "person.3.fill", key: "settings.syncPill.typingGroups",
                    title: String(localized: "settings.syncPill.typingGroups", defaultValue: "Frappe dans les groupes", bundle: .main),
                    keyPath: \.typingInGroups)
                row(icon: "megaphone.fill", key: "settings.syncPill.typingCommunities",
                    title: String(localized: "settings.syncPill.typingCommunities", defaultValue: "Frappe dans les communautés et canaux", bundle: .main),
                    keyPath: \.typingInCommunities)
                row(icon: "wifi", key: "settings.syncPill.connection",
                    title: String(localized: "settings.syncPill.connection", defaultValue: "Connexion et hors ligne", bundle: .main),
                    keyPath: \.showsConnection)
                row(icon: "arrow.up.circle.fill", key: "settings.syncPill.outbox",
                    title: String(localized: "settings.syncPill.outbox", defaultValue: "Envois en cours", bundle: .main),
                    keyPath: \.showsOutbox)
                row(icon: "heart.circle.fill", key: "settings.syncPill.closeOnes",
                    title: String(localized: "settings.syncPill.closeOnes", defaultValue: "Annonces de mes proches", bundle: .main),
                    keyPath: \.showsCloseOnes)
                row(icon: "flame.fill", key: "settings.syncPill.game",
                    title: String(localized: "settings.syncPill.game", defaultValue: "Acte du Jeu", bundle: .main),
                    keyPath: \.showsGame)
            }
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                    .fill(theme.surfaceGradient(tint: color))
                    .overlay(
                        RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                            .stroke(theme.border(tint: color), lineWidth: 1)
                    )
            )

            Text(String(localized: "settings.syncPill.footer",
                        defaultValue: "Les envois échoués et les alertes de vos proches s’affichent toujours.",
                        bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.captionSize))
                .foregroundStyle(theme.textMuted)
                .padding(.horizontal, MeeshySpacing.xs)
        }
    }

    private var header: some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            Image(systemName: "capsule.fill")
                .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold))
                .foregroundStyle(color)
                .accessibilityHidden(true)
            Text(String(localized: "settings.syncPill.title", defaultValue: "Pastille de synchronisation", bundle: .main).uppercased())
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .bold, design: .rounded))
                .foregroundStyle(color)
                .tracking(1.2)
        }
        .padding(.leading, MeeshySpacing.xs)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private func row(icon: String, key: String, title: String,
                     keyPath: WritableKeyPath<SyncPillPreferences, Bool>) -> some View {
        HStack(spacing: MeeshySpacing.md) {
            Image(systemName: icon)
                .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .medium))
                .foregroundStyle(color)
                .frame(width: 28, height: 28)
                .background(
                    RoundedRectangle(cornerRadius: MeeshyRadius.xs)
                        .fill(color.opacity(0.12))
                )
                .accessibilityHidden(true)

            Text(title)
                .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .medium))
                .foregroundStyle(theme.textPrimary)

            Spacer()

            Toggle("", isOn: Binding(
                get: { store.preferences[keyPath: keyPath] },
                set: { value in store.update { $0[keyPath: keyPath] = value } }
            ))
            .labelsHidden()
            .tint(color)
            .accessibilityLabel(title)
            .accessibilityIdentifier(key)
        }
        .padding(.horizontal, MeeshySpacing.mdPlus)
        .padding(.vertical, MeeshySpacing.smPlus)
    }
}
