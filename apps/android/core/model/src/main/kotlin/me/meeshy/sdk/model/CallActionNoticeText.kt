package me.meeshy.sdk.model

import me.meeshy.sdk.model.CallActionNoticeMetadata.Action

/**
 * **La phrase d'un avis d'action d'appel pour UN lecteur** (#24124), dans sa langue. Miroir de
 * `callActionNoticeText` (`packages/shared/utils/call-action-notice.ts`, `TEMPLATES` recopiés mot
 * pour mot) : mêmes sept langues, langue hors catalogue ⇒ français, nom de l'acteur nettoyé des
 * contrôles de direction ([SystemNoticeText.sanitizedName]).
 */
object CallActionNoticeText {

    private val templates: Map<String, Map<Action, String>> = mapOf(
        "fr" to mapOf(
            Action.SCREENSHOT to "{actor} a fait une capture d’écran de l’appel",
            Action.SCREEN_RECORDING to "{actor} a lancé un enregistrement d’écran de l’appel",
            Action.SCREEN_RECORDING_STOPPED to "{actor} a arrêté l’enregistrement d’écran de l’appel",
            Action.SCREEN_SHARE to "{actor} a partagé son écran",
            Action.SCREEN_SHARE_STOPPED to "{actor} a arrêté le partage d’écran",
            Action.CALL_RECORDING_STARTED to "{actor} a lancé l’enregistrement de l’appel",
            Action.CALL_RECORDING_STOPPED to "{actor} a arrêté l’enregistrement de l’appel",
        ),
        "en" to mapOf(
            Action.SCREENSHOT to "{actor} took a screenshot of the call",
            Action.SCREEN_RECORDING to "{actor} started a screen recording of the call",
            Action.SCREEN_RECORDING_STOPPED to "{actor} stopped the screen recording of the call",
            Action.SCREEN_SHARE to "{actor} shared their screen",
            Action.SCREEN_SHARE_STOPPED to "{actor} stopped sharing their screen",
            Action.CALL_RECORDING_STARTED to "{actor} started recording the call",
            Action.CALL_RECORDING_STOPPED to "{actor} stopped recording the call",
        ),
        "es" to mapOf(
            Action.SCREENSHOT to "{actor} hizo una captura de pantalla de la llamada",
            Action.SCREEN_RECORDING to "{actor} inició una grabación de pantalla de la llamada",
            Action.SCREEN_RECORDING_STOPPED to "{actor} detuvo la grabación de pantalla de la llamada",
            Action.SCREEN_SHARE to "{actor} compartió su pantalla",
            Action.SCREEN_SHARE_STOPPED to "{actor} dejó de compartir su pantalla",
            Action.CALL_RECORDING_STARTED to "{actor} empezó a grabar la llamada",
            Action.CALL_RECORDING_STOPPED to "{actor} dejó de grabar la llamada",
        ),
        "pt" to mapOf(
            Action.SCREENSHOT to "{actor} fez uma captura de tela da chamada",
            Action.SCREEN_RECORDING to "{actor} iniciou uma gravação de tela da chamada",
            Action.SCREEN_RECORDING_STOPPED to "{actor} parou a gravação de tela da chamada",
            Action.SCREEN_SHARE to "{actor} compartilhou a tela",
            Action.SCREEN_SHARE_STOPPED to "{actor} parou de compartilhar a tela",
            Action.CALL_RECORDING_STARTED to "{actor} começou a gravar a chamada",
            Action.CALL_RECORDING_STOPPED to "{actor} parou de gravar a chamada",
        ),
        "de" to mapOf(
            Action.SCREENSHOT to "{actor} hat einen Screenshot des Anrufs gemacht",
            Action.SCREEN_RECORDING to "{actor} hat eine Bildschirmaufnahme des Anrufs gestartet",
            Action.SCREEN_RECORDING_STOPPED to "{actor} hat die Bildschirmaufnahme des Anrufs beendet",
            Action.SCREEN_SHARE to "{actor} hat den Bildschirm geteilt",
            Action.SCREEN_SHARE_STOPPED to "{actor} hat die Bildschirmfreigabe beendet",
            Action.CALL_RECORDING_STARTED to "{actor} hat die Aufzeichnung des Anrufs gestartet",
            Action.CALL_RECORDING_STOPPED to "{actor} hat die Aufzeichnung des Anrufs beendet",
        ),
        "it" to mapOf(
            Action.SCREENSHOT to "{actor} ha fatto uno screenshot della chiamata",
            Action.SCREEN_RECORDING to "{actor} ha avviato una registrazione dello schermo della chiamata",
            Action.SCREEN_RECORDING_STOPPED to "{actor} ha interrotto la registrazione dello schermo della chiamata",
            Action.SCREEN_SHARE to "{actor} ha condiviso lo schermo",
            Action.SCREEN_SHARE_STOPPED to "{actor} ha interrotto la condivisione dello schermo",
            Action.CALL_RECORDING_STARTED to "{actor} ha avviato la registrazione della chiamata",
            Action.CALL_RECORDING_STOPPED to "{actor} ha interrotto la registrazione della chiamata",
        ),
        "ar" to mapOf(
            Action.SCREENSHOT to "التقط {actor} لقطة شاشة للمكالمة",
            Action.SCREEN_RECORDING to "بدأ {actor} تسجيل شاشة المكالمة",
            Action.SCREEN_RECORDING_STOPPED to "أوقف {actor} تسجيل شاشة المكالمة",
            Action.SCREEN_SHARE to "شارك {actor} شاشته",
            Action.SCREEN_SHARE_STOPPED to "أوقف {actor} مشاركة شاشته",
            Action.CALL_RECORDING_STARTED to "بدأ {actor} تسجيل المكالمة",
            Action.CALL_RECORDING_STOPPED to "أوقف {actor} تسجيل المكالمة",
        ),
    )

    /** La phrase de l'avis pour ce lecteur ; hors catalogue ⇒ français. Pure. */
    fun of(notice: CallActionNoticeMetadata, language: String?): String {
        val table = templates.getValue(SystemNoticeText.normalizedLanguage(language))
        return table.getValue(notice.action).replace("{actor}", SystemNoticeText.sanitizedName(notice.actor.displayName))
    }

    /** Le texte stocké dans `Message.content` pour les clients d'avant ce `kind` : la phrase française. */
    fun fallback(notice: CallActionNoticeMetadata): String = of(notice, "fr")
}
