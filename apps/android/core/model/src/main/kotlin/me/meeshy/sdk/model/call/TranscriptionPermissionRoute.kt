package me.meeshy.sdk.model.call

import me.meeshy.sdk.model.speech.TranscriptionPermission

/**
 * #24381 — qui demande l'autorisation de transcrire ma voix, et quand (miroir de `TranscriptionPermissionRoute` d'iOS,
 * #24364). Celui qui ouvre ses propres sous-titres attend la demande système ; celui dont seul l'interlocuteur lit les
 * sous-titres la reçoit d'abord dans LA PLAQUE ([CallPlaque]), en contexte. Un appareil qui ne sait pas transcrire sur
 * place ne demande rien : il ne transcrira jamais (pas de repli serveur pendant un appel privé).
 *
 * Une loi pure, sans écran : le contrôleur la lit à chaque réconciliation.
 */
enum class TranscriptionPermissionRoute {
    Capture,
    Unsupported,
    AskSystem,
    AskInPlaque,
    None,
    ;

    companion object {
        /** L'identifiant de la plaque : une seule demande à la fois, la reposer remplace ses mots. */
        const val PLAQUE_ID = "transcription.permission"

        fun route(permission: TranscriptionPermission, localPanelOpen: Boolean, onDeviceSupported: Boolean): TranscriptionPermissionRoute {
            if (!onDeviceSupported) return if (localPanelOpen) Unsupported else None
            return when (permission) {
                TranscriptionPermission.AUTHORIZED -> Capture
                TranscriptionPermission.DENIED, TranscriptionPermission.RESTRICTED -> None
                TranscriptionPermission.NOT_DETERMINED -> if (localPanelOpen) AskSystem else AskInPlaque
            }
        }
    }
}
