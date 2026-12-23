import Foundation
import MeeshyCore
import UserNotifications
import os

/// Applique les préférences de notification au moment de la LIVRAISON (app
/// tuée ou backgroundée) — la NSE tourne dans son propre process et lit le
/// miroir App Group écrit par `UserPreferencesManager.persist`.
///
/// Défense en profondeur par rapport au gating serveur : couvre le lag de
/// sync (préférence changée offline, PATCH encore en outbox) et le fail-open
/// serveur. Sans l'entitlement `com.apple.developer.usernotifications.filtering`
/// la NSE ne peut pas SUPPRIMER une notification — le mieux possible est la
/// livraison passive (`interruptionLevel = .passive`) : pas de bannière, pas
/// de son, pas d'allumage d'écran ; la notification atterrit silencieusement
/// dans la liste.
enum NSEPreferencesGate {

    /// `data.type` du push qui fait sonner un Bring (`BRING_PUSH_TYPES.RING`).
    static let bringRingType = "bring"

    /// Les pushes qui SONNENT quoi qu'il arrive : le Bring et le SOS (`isBringPushDataType`, côté serveur).
    static let ringingTypes: Set<String> = [bringRingType, "sos_alert", "sos_ended", "sos_ack", "sos_emergency_number"]

    /// Les alertes de sécurité que le serveur a DÉJÀ jugées (push coupé, « Ne pas déranger », urgence, #26126) : arrivée
    /// ici, l'alerte devait passer. Le client ne connaît pas l'urgence ; la rejuger tairait une chute détectée. Le son,
    /// la pastille et le regroupement restent ceux de la personne.
    static let serverJudgedTypes: Set<String> = ["safety_alert", "safety_alert_cleared", "circle_signal", "circle_signal_cleared"]

    /// Miroir absent (première installation, jamais de sync) → `nil` ; les
    /// appelants retombent sur `.defaults` (tout activé = comportement
    /// historique).
    static func loadPreferences(
        defaults: UserDefaults? = UserDefaults(suiteName: AppGroupPreferences.suiteName)
    ) -> UserNotificationPreferences? {
        guard let data = defaults?.data(forKey: AppGroupPreferences.notificationPreferencesKey) else {
            return nil
        }
        // Sans préférences lisibles, la gate laisse passer la notification
        // (comportement par défaut) : mieux vaut une notif de trop qu'une notif
        // manquée, mais l'incident doit être traçable.
        //
        // Le `do`/`catch` est inline plutôt que factorisé : ce fichier est aussi
        // compilé dans le bundle de tests (cf. project.yml), qui n'embarque pas
        // les helpers de `NSEDataSync`.
        do {
            return try JSONDecoder().decode(UserNotificationPreferences.self, from: data)
        } catch {
            MeeshyLog.logger(.nsePrefsGate)
                .error("Notification preferences unreadable, delivering with defaults: \(error.localizedDescription, privacy: .public)")
            return nil
        }
    }

    static func apply(
        preferences: UserNotificationPreferences,
        to content: UNMutableNotificationContent,
        rawType: String?,
        now: Date = Date()
    ) {
        // #13936 — le Bring (et le SOS, #26126) est une catégorie de livraison À PART, comme la sonnerie d'appel (décision D-3) : il
        // PASSE Ne pas déranger, le push coupé et les sons coupés. Le serveur l'a déjà jugé (niveau, quota, blocage,
        // interrupteur `notification.bringEnabled`) ; l'abaisser ici en `passive` taierait une urgence.
        if let rawType, Self.ringingTypes.contains(rawType) { return }
        if !preferences.soundEnabled {
            content.sound = nil
        }
        if !preferences.notificationBadgeEnabled {
            // 0 (et non nil) : efface aussi un badge résiduel — même règle que
            // le serveur (aps.badge → 0) et que NotificationCoordinator.
            content.badge = 0
        }
        if !preferences.groupNotifications {
            // applyThreading (re-dérivé de conversationId) tourne AVANT cette
            // porte : on annule ici pour que « Group notifications » off soit
            // effectif même quand le serveur a laissé passer un threadId.
            content.threadIdentifier = ""
        }

        if let rawType, Self.serverJudgedTypes.contains(rawType) { return }

        // Même coercition que le décodage SDK : type inconnu → `.system`.
        let type = rawType.flatMap(MeeshyNotificationType.init(rawValue:)) ?? .system
        let allowed = preferences.pushEnabled
            && !preferences.isInDoNotDisturbWindow(now: now)
            && preferences.isTypeEnabled(type)
        if !allowed {
            content.interruptionLevel = .passive
            content.sound = nil
        }
    }
}
