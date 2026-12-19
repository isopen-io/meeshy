package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.CallActionNoticeMetadata.Action
import org.junit.Test

/** #24124 · #24123 — la phrase d'un avis `call-action`, composée chez le lecteur dans sa langue. */
class CallActionNoticeTextTest {

    private fun notice(action: Action, name: String = "Karim") =
        CallActionNoticeMetadata(actor = CallActionNoticeMetadata.Actor("p1", name), action = action, callId = "call-1")

    @Test
    fun `each action reads its own sentence in French`() {
        assertThat(Action.entries.map { CallActionNoticeText.of(notice(it), "fr") }).containsExactly(
            "Karim a fait une capture d’écran de l’appel",
            "Karim a lancé un enregistrement d’écran de l’appel",
            "Karim a arrêté l’enregistrement d’écran de l’appel",
            "Karim a partagé son écran",
            "Karim a arrêté le partage d’écran",
            "Karim a lancé l’enregistrement de l’appel",
            "Karim a arrêté l’enregistrement de l’appel",
        ).inOrder()
    }

    @Test
    fun `the sentence follows the reader language`() {
        assertThat(CallActionNoticeText.of(notice(Action.SCREENSHOT), "en-US")).isEqualTo("Karim took a screenshot of the call")
        assertThat(CallActionNoticeText.of(notice(Action.SCREEN_RECORDING), "es")).isEqualTo("Karim inició una grabación de pantalla de la llamada")
        assertThat(CallActionNoticeText.of(notice(Action.SCREEN_SHARE), "pt_BR")).isEqualTo("Karim compartilhou a tela")
        assertThat(CallActionNoticeText.of(notice(Action.CALL_RECORDING_STARTED), "de")).isEqualTo("Karim hat die Aufzeichnung des Anrufs gestartet")
        assertThat(CallActionNoticeText.of(notice(Action.CALL_RECORDING_STOPPED), "it")).isEqualTo("Karim ha interrotto la registrazione della chiamata")
        assertThat(CallActionNoticeText.of(notice(Action.SCREENSHOT), "ar")).isEqualTo("التقط Karim لقطة شاشة للمكالمة")
    }

    @Test
    fun `the two stops read their own sentence in the seven languages`() {
        val shareStopped = mapOf(
            "fr" to "Karim a arrêté le partage d’écran",
            "en" to "Karim stopped sharing their screen",
            "es" to "Karim dejó de compartir su pantalla",
            "pt" to "Karim parou de compartilhar a tela",
            "de" to "Karim hat die Bildschirmfreigabe beendet",
            "it" to "Karim ha interrotto la condivisione dello schermo",
            "ar" to "أوقف Karim مشاركة شاشته",
        )
        val recordingStopped = mapOf(
            "fr" to "Karim a arrêté l’enregistrement d’écran de l’appel",
            "en" to "Karim stopped the screen recording of the call",
            "es" to "Karim detuvo la grabación de pantalla de la llamada",
            "pt" to "Karim parou a gravação de tela da chamada",
            "de" to "Karim hat die Bildschirmaufnahme des Anrufs beendet",
            "it" to "Karim ha interrotto la registrazione dello schermo della chiamata",
            "ar" to "أوقف Karim تسجيل شاشة المكالمة",
        )
        shareStopped.forEach { (language, sentence) ->
            assertThat(CallActionNoticeText.of(notice(Action.SCREEN_SHARE_STOPPED), language)).isEqualTo(sentence)
        }
        recordingStopped.forEach { (language, sentence) ->
            assertThat(CallActionNoticeText.of(notice(Action.SCREEN_RECORDING_STOPPED), language)).isEqualTo(sentence)
        }
    }

    @Test
    fun `every language says a distinct sentence for every action, with no leftover placeholder`() {
        SystemNoticeText.LANGUAGES.forEach { language ->
            val sentences = Action.entries.map { CallActionNoticeText.of(notice(it), language) }
            assertThat(sentences.toSet()).hasSize(Action.entries.size)
            sentences.forEach {
                assertThat(it).contains("Karim")
                assertThat(it).doesNotContain("{")
            }
        }
    }

    @Test
    fun `a screenshot never reads like a screen recording, in any language`() {
        SystemNoticeText.LANGUAGES.forEach { language ->
            assertThat(CallActionNoticeText.of(notice(Action.SCREENSHOT), language))
                .isNotEqualTo(CallActionNoticeText.of(notice(Action.SCREEN_RECORDING), language))
        }
    }

    @Test
    fun `an unknown language falls back to French and the fallback is the French sentence`() {
        assertThat(CallActionNoticeText.of(notice(Action.SCREEN_SHARE), "zz")).isEqualTo("Karim a partagé son écran")
        assertThat(CallActionNoticeText.of(notice(Action.SCREEN_SHARE), null)).isEqualTo("Karim a partagé son écran")
        assertThat(CallActionNoticeText.fallback(notice(Action.SCREENSHOT))).isEqualTo("Karim a fait une capture d’écran de l’appel")
    }

    @Test
    fun `the actor name is stripped of direction controls`() {
        assertThat(CallActionNoticeText.of(notice(Action.SCREEN_SHARE, name = "‮Ka‏rim  "), "fr"))
            .isEqualTo("Karim a partagé son écran")
        assertThat(CallActionNoticeText.of(notice(Action.SCREEN_SHARE, name = "‮"), "fr")).isEqualTo("? a partagé son écran")
    }
}
