import Foundation

/// **La phrase de l'avis d'une action d'appel pour UN lecteur** (#24124) — dans
/// sa langue. Miroir de `callActionNoticeText` / `callActionNoticeFallbackText`
/// (`packages/shared/utils/call-action-notice.ts`) : mêmes sept langues, mêmes
/// gabarits, langue hors catalogue ⇒ français. Le nom de l'acteur est nettoyé
/// des contrôles de direction (`CaptureNoticeText.sanitizedName`).
public enum CallActionNoticeText {

    public static let languages = CaptureNoticeText.languages

    private static let templates: [String: [CallActionNoticeMetadata.Action: String]] = [
        "fr": [
            .screenshot: "{actor} a fait une capture d’écran de l’appel",
            .screenRecording: "{actor} a lancé un enregistrement d’écran de l’appel",
            .screenShare: "{actor} a partagé son écran",
            .callRecordingStarted: "{actor} a lancé l’enregistrement de l’appel",
            .callRecordingStopped: "{actor} a arrêté l’enregistrement de l’appel",
        ],
        "en": [
            .screenshot: "{actor} took a screenshot of the call",
            .screenRecording: "{actor} started a screen recording of the call",
            .screenShare: "{actor} shared their screen",
            .callRecordingStarted: "{actor} started recording the call",
            .callRecordingStopped: "{actor} stopped recording the call",
        ],
        "es": [
            .screenshot: "{actor} hizo una captura de pantalla de la llamada",
            .screenRecording: "{actor} inició una grabación de pantalla de la llamada",
            .screenShare: "{actor} compartió su pantalla",
            .callRecordingStarted: "{actor} empezó a grabar la llamada",
            .callRecordingStopped: "{actor} dejó de grabar la llamada",
        ],
        "pt": [
            .screenshot: "{actor} fez uma captura de tela da chamada",
            .screenRecording: "{actor} iniciou uma gravação de tela da chamada",
            .screenShare: "{actor} compartilhou a tela",
            .callRecordingStarted: "{actor} começou a gravar a chamada",
            .callRecordingStopped: "{actor} parou de gravar a chamada",
        ],
        "de": [
            .screenshot: "{actor} hat einen Screenshot des Anrufs gemacht",
            .screenRecording: "{actor} hat eine Bildschirmaufnahme des Anrufs gestartet",
            .screenShare: "{actor} hat den Bildschirm geteilt",
            .callRecordingStarted: "{actor} hat die Aufzeichnung des Anrufs gestartet",
            .callRecordingStopped: "{actor} hat die Aufzeichnung des Anrufs beendet",
        ],
        "it": [
            .screenshot: "{actor} ha fatto uno screenshot della chiamata",
            .screenRecording: "{actor} ha avviato una registrazione dello schermo della chiamata",
            .screenShare: "{actor} ha condiviso lo schermo",
            .callRecordingStarted: "{actor} ha avviato la registrazione della chiamata",
            .callRecordingStopped: "{actor} ha interrotto la registrazione della chiamata",
        ],
        "ar": [
            .screenshot: "التقط {actor} لقطة شاشة للمكالمة",
            .screenRecording: "بدأ {actor} تسجيل شاشة المكالمة",
            .screenShare: "شارك {actor} شاشته",
            .callRecordingStarted: "بدأ {actor} تسجيل المكالمة",
            .callRecordingStopped: "أوقف {actor} تسجيل المكالمة",
        ],
    ]

    /// La phrase de l'avis dans la langue du lecteur ; hors catalogue ⇒ français.
    public static func compose(_ notice: CallActionNoticeMetadata, language: String?) -> String {
        let lang = CaptureNoticeText.normalizedLanguage(language)
        let table = templates[lang] ?? templates["fr"] ?? [:]
        let template = table[notice.action] ?? "{actor}"
        return template.replacingOccurrences(of: "{actor}", with: CaptureNoticeText.sanitizedName(notice.actor.displayName))
    }

    /// Le repli stocké dans `Message.content` — français.
    public static func fallback(_ notice: CallActionNoticeMetadata) -> String {
        compose(notice, language: "fr")
    }
}
