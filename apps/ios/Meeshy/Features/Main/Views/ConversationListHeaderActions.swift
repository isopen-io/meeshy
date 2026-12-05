import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Les actions de l'en-tête de la liste

/// Extraites de `ConversationListHeaderOverlay` pour que l'en-tête choisisse,
/// par `ViewThatFits`, l'espacement qui TIENT dans la colonne — le volet gauche
/// d'un iPad peut descendre à ~200 pt.
extension ConversationListHeaderOverlay {
    /// `secondaryChrome` : la cloche et la roue de l'iPad passent en glyphes nus
    /// (toujours 44 pt de toucher) quand la colonne ne tient plus six disques.
    @ViewBuilder
    func headerActions(spacing: CGFloat, onFriendsMap: @escaping () -> Void,
                       secondaryChrome: HeaderActionButton.Chrome = .glass) -> some View {
        HStack(spacing: spacing) {
            primaryActions(spacing: spacing, onFriendsMap: onFriendsMap)
            if let onNotificationsTap {
                // Le compteur d'alertes non lues (pastille rouge) portait
                // l'information par la seule couleur/badge — muet pour
                // VoiceOver. Exposé en `accessibilityValue` (pluriel géré).
                // #4328 — UNE clé : le catalogue porte le pluriel des sept langues (l'arabe en a six catégories), le ternaire d'avant le tenait en Swift sur deux clés absentes.
                let unreadA11yValue: String? = iPadNotificationCount <= 0
                    ? nil
                    : String(localized: "conversation.list.notifications.unread.a11y",
                             defaultValue: "\(iPadNotificationCount) non lues", bundle: .main)
                HeaderActionButton(
                    systemImage: "bell.fill",
                    label: String(localized: "conversation.list.notifications", defaultValue: "Notifications", bundle: .main),
                    value: unreadA11yValue,
                    badgeCount: iPadNotificationCount,
                    chrome: secondaryChrome,
                    action: onNotificationsTap
                )
            }
            if let onSettingsTap {
                HeaderActionButton(
                    systemImage: "gearshape.fill",
                    label: String(localized: "conversation.list.settings", defaultValue: "Réglages", bundle: .main),
                    chrome: secondaryChrome,
                    action: onSettingsTap
                )
            }
        }
    }

    /// Les actions en disques de verre, groupées pour que les disques se fondent : la carte des amis et des
    /// proches, la vue Amis et sa pastille de demandes reçues (#21316), puis « + ». Créer un lien de partage
    /// est rare : il vit dans le menu du « + » (appui long, clic droit, rotor VoiceOver) et dans le menu
    /// d'avatar de chaque rangée (#21692).
    func primaryActions(spacing: CGFloat, onFriendsMap: @escaping () -> Void) -> some View {
        MeeshyGlassGroup(spacing: MeeshySpacing.smPlus) {
            HStack(spacing: spacing) {
                FriendsMapHeaderButton(chrome: .glass, action: onFriendsMap)
                FriendsHeaderButton(chrome: .glass)
                HeaderActionButton(
                    systemImage: "plus",
                    label: String(localized: "conversation.list.new_conversation", defaultValue: "Nouvelle conversation", bundle: .main),
                    chrome: .glass,
                    action: { onNewConversation?() }
                )
                .modifier(ListChromeZoomSource(.plus))
                .contextMenu {
                    Button {
                        showShareLinkSheet = true
                    } label: {
                        Label(String(localized: "conversation.list.create_share_link", defaultValue: "Créer un lien de partage", bundle: .main),
                              systemImage: "link.badge.plus")
                    }
                }
            }
        }
    }
}
