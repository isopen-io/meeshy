package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.feature.calls.R
import org.junit.Test

/** #22297 — l'avis d'un refus d'appel ne renvoie vers aucune autre plateforme, dans aucune langue. */
class CallDeclineCatalogTest {
    private val locales = listOf("values", "values-ar", "values-de", "values-es", "values-fr", "values-it", "values-pt")

    private val declineLine = Regex("""<string name="(call_decline[a-z0-9_]*)">(.*)</string>""")

    private fun declineStrings(locale: String): Map<String, String> =
        File("src/main/res/$locale").listFiles().orEmpty()
            .filter { it.extension == "xml" }
            .flatMap { declineLine.findAll(it.readText()).toList() }
            .associate { it.groupValues[1] to it.groupValues[2] }

    @Test
    fun `chaque langue dit si le message est garde ou perdu`() {
        locales.forEach { locale ->
            assertThat(declineStrings(locale).keys).containsAtLeast("call_decline_e2ee_kept", "call_decline_e2ee_unkept")
        }
    }

    @Test
    fun `aucun avis de refus ne nomme une autre plateforme`() {
        locales.forEach { locale ->
            declineStrings(locale).forEach { (name, text) ->
                listOf("iPhone", "iOS", "iPad", "آيفون").forEach { platform ->
                    assertThat("$locale/$name: $text").doesNotContain(platform)
                }
            }
        }
    }

    @Test
    fun `l'avis dit ce qu'est devenu le texte, et un envoi parti ou rate ailleurs n'en a aucun`() {
        assertThat(CallDeclineOutcome.EndToEndKept.noticeRes()).isEqualTo(R.string.call_decline_e2ee_kept)
        assertThat(CallDeclineOutcome.EndToEndLost.noticeRes()).isEqualTo(R.string.call_decline_e2ee_unkept)
        assertThat(CallDeclineOutcome.Queued.noticeRes()).isNull()
        assertThat(CallDeclineOutcome.Failed.noticeRes()).isNull()
    }
}
