package me.meeshy.sdk.model

import me.meeshy.sdk.model.ConversationTraceMetadata.Action

/**
 * La phrase d'une trace pour UN lecteur, dans sa langue : « Awa a épié la conversation · 3 fois ». Miroir de
 * `conversationTraceText` (`packages/shared/utils/conversation-trace.ts`), que `ConversationTraceVectorsTest` rejoue mot
 * pour mot ; langue hors catalogue ⇒ français.
 */
object ConversationTraceText {

    private data class Phrases(
        val peek: String,
        val screenshot: String,
        val recording: String,
        val guest: String,
        val times: (Int) -> String,
    ) {
        fun of(action: Action): String = when (action) {
            Action.PEEK -> peek
            Action.SCREENSHOT -> screenshot
            Action.RECORDING -> recording
        }
    }

    /** L'arabe compte au duel (deux), au pluriel (3 à 10 dans la centaine), puis au singulier. */
    private fun arabicTimes(count: Int): String = when {
        count == 2 -> "مرتين"
        count % 100 in 3..10 -> "$count مرات"
        else -> "$count مرة"
    }

    private val PHRASES: Map<String, Phrases> = mapOf(
        "fr" to Phrases(
            peek = "{actor} a épié la conversation",
            screenshot = "{actor} a fait une capture d’écran",
            recording = "{actor} a enregistré l’écran",
            guest = "invité",
            times = { "$it fois" },
        ),
        "en" to Phrases(
            peek = "{actor} peeked at the conversation",
            screenshot = "{actor} took a screenshot",
            recording = "{actor} recorded the screen",
            guest = "guest",
            times = { "$it times" },
        ),
        "es" to Phrases(
            peek = "{actor} espió la conversación",
            screenshot = "{actor} hizo una captura de pantalla",
            recording = "{actor} grabó la pantalla",
            guest = "invitado",
            times = { "$it veces" },
        ),
        "pt" to Phrases(
            peek = "{actor} espiou a conversa",
            screenshot = "{actor} fez uma captura de tela",
            recording = "{actor} gravou a tela",
            guest = "convidado",
            times = { "$it vezes" },
        ),
        "de" to Phrases(
            peek = "{actor} hat in die Unterhaltung gespäht",
            screenshot = "{actor} hat einen Screenshot gemacht",
            recording = "{actor} hat den Bildschirm aufgezeichnet",
            guest = "Gast",
            times = { "$it-mal" },
        ),
        "it" to Phrases(
            peek = "{actor} ha sbirciato la conversazione",
            screenshot = "{actor} ha fatto uno screenshot",
            recording = "{actor} ha registrato lo schermo",
            guest = "ospite",
            times = { "$it volte" },
        ),
        "ar" to Phrases(
            peek = "استرق {actor} النظر إلى المحادثة",
            screenshot = "التقط {actor} لقطة شاشة",
            recording = "سجّل {actor} الشاشة",
            guest = "ضيف",
            times = ::arabicTimes,
        ),
    )

    fun of(trace: ConversationTraceMetadata, language: String?): String {
        val phrases = PHRASES.getValue(SystemNoticeText.normalizedLanguage(language))
        val name = SystemNoticeText.sanitizedName(trace.actor.displayName)
        val actor = if (trace.actor.isAnonymous) "$name (${phrases.guest})" else name
        val line = phrases.of(trace.action).replace("{actor}", actor)
        return if (trace.count > 1) "$line · ${phrases.times(trace.count)}" else line
    }
}
