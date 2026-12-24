package me.meeshy.sdk.model.lifetime

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import org.junit.Test

/**
 * Une durée de vie dite dans la langue du lecteur. Les attendus de la forme pleine sont ceux que `formatMessageLifetime`
 * (`packages/shared/utils/conversation-preview-strings.ts`) rend pour les mêmes secondes, l'espace insécable à part :
 * ici le nombre ne quitte jamais son unité, dans aucune langue.
 */
class MessageLifetimeTextTest {

    private val seconds = listOf(1_800L, 3_600L, 86_400L, 604_800L, 2_592_000L, 7_776_000L, 31_536_000L, 5_400L, 90_060L, 6_000_000L, 63_331_200L, 950_400L)

    private val full: Map<String, List<String>> = mapOf(
        "fr" to listOf("30 min", "1 h", "24 h", "7 jours", "1 mois", "3 mois", "1 an", "1 h 30 min", "≈ 1 jour 1 h", "≈ 2 mois 9 jours", "2 ans 3 jours", "11 jours"),
        "en" to listOf("30 min", "1 hr", "24 hr", "7 days", "1 month", "3 months", "1 year", "1 hr 30 min", "≈ 1 day 1 hr", "≈ 2 months 9 days", "2 years 3 days", "11 days"),
        "es" to listOf("30 min", "1 h", "24 h", "7 días", "1 mes", "3 meses", "1 año", "1 h 30 min", "≈ 1 día 1 h", "≈ 2 meses 9 días", "2 años 3 días", "11 días"),
        "pt" to listOf("30 min", "1 h", "24 h", "7 dias", "1 mês", "3 meses", "1 ano", "1 h 30 min", "≈ 1 dia 1 h", "≈ 2 meses 9 dias", "2 anos 3 dias", "11 dias"),
        "de" to listOf("30 Min.", "1 Std.", "24 Std.", "7 Tage", "1 Monat", "3 Monate", "1 Jahr", "1 Std. 30 Min.", "≈ 1 Tag 1 Std.", "≈ 2 Monate 9 Tage", "2 Jahre 3 Tage", "11 Tage"),
        "it" to listOf("30 min", "1 h", "24 h", "7 giorni", "1 mese", "3 mesi", "1 anno", "1 h 30 min", "≈ 1 giorno 1 h", "≈ 2 mesi 9 giorni", "2 anni 3 giorni", "11 giorni"),
        "ar" to listOf("30 د", "1 س", "24 س", "7 أيام", "شهر", "3 أشهر", "سنة", "1 س 30 د", "≈ يوم 1 س", "≈ شهران 9 أيام", "سنتان 3 أيام", "11 يومًا"),
    )

    private val short: Map<String, List<String>> = mapOf(
        "fr" to listOf("30 min", "1 h", "24 h", "7 j", "1 mois", "3 mois", "1 an", "1 h 30 min", "≈ 1 j 1 h", "≈ 2 mois 9 j", "2 ans 3 j", "11 j"),
        "en" to listOf("30 min", "1 h", "24 h", "7 d", "1 month", "3 months", "1 year", "1 h 30 min", "≈ 1 d 1 h", "≈ 2 months 9 d", "2 years 3 d", "11 d"),
        "es" to listOf("30 min", "1 h", "24 h", "7 d", "1 mes", "3 meses", "1 año", "1 h 30 min", "≈ 1 d 1 h", "≈ 2 meses 9 d", "2 años 3 d", "11 d"),
        "pt" to listOf("30 min", "1 h", "24 h", "7 d", "1 mês", "3 meses", "1 ano", "1 h 30 min", "≈ 1 d 1 h", "≈ 2 meses 9 d", "2 anos 3 d", "11 d"),
        "de" to listOf("30 Min.", "1 Std.", "24 Std.", "7 T.", "1 Monat", "3 Monate", "1 Jahr", "1 Std. 30 Min.", "≈ 1 T. 1 Std.", "≈ 2 Monate 9 T.", "2 Jahre 3 T.", "11 T."),
        "it" to listOf("30 min", "1 h", "24 h", "7 g", "1 mese", "3 mesi", "1 anno", "1 h 30 min", "≈ 1 g 1 h", "≈ 2 mesi 9 g", "2 anni 3 g", "11 g"),
        "ar" to listOf("30 د", "1 س", "24 س", "7 ي", "شهر", "3 أشهر", "سنة", "1 س 30 د", "≈ 1 ي 1 س", "≈ شهران 9 ي", "سنتان 3 ي", "11 ي"),
    )

    private fun plainSpaces(text: String?): String? = text?.replace('\u00A0', ' ')

    @Test
    fun `la forme pleine dit la meme duree que le texte partage dans les sept langues`() {
        full.forEach { (language, expected) ->
            seconds.zip(expected).forEach { (value, text) ->
                assertWithMessage("$language $value").that(plainSpaces(MessageLifetimeText.full(value, language))).isEqualTo(text)
            }
        }
    }

    @Test
    fun `la forme courte abrege les jours comme l apercu de liste`() {
        short.forEach { (language, expected) ->
            seconds.zip(expected).forEach { (value, text) ->
                assertWithMessage("$language $value").that(plainSpaces(MessageLifetimeText.short(value, language))).isEqualTo(text)
            }
        }
    }

    @Test
    fun `un nombre ne quitte pas son unite en fin de ligne`() {
        assertThat(MessageLifetimeText.full(5_400, "fr")).isEqualTo("1\u00A0h 30\u00A0min")
        assertThat(MessageLifetimeText.short(604_800, "en")).isEqualTo("7\u00A0d")
    }

    @Test
    fun `une langue regionale garde sa langue et une langue inconnue se dit en francais`() {
        assertThat(plainSpaces(MessageLifetimeText.full(604_800, "pt-BR"))).isEqualTo("7 dias")
        assertThat(plainSpaces(MessageLifetimeText.full(604_800, "nl"))).isEqualTo("7 jours")
        assertThat(plainSpaces(MessageLifetimeText.full(604_800, null))).isEqualTo("7 jours")
    }

    @Test
    fun `ce qui n est pas une duree ne se dit pas`() {
        assertThat(MessageLifetimeText.full(0, "fr")).isNull()
        assertThat(MessageLifetimeText.full(61, "fr")).isNull()
        assertThat(MessageLifetimeText.short(-60, "fr")).isNull()
    }
}
