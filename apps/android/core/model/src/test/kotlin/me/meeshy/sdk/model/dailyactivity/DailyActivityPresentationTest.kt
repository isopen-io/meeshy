package me.meeshy.sdk.model.dailyactivity

import com.google.common.truth.Truth.assertThat
import java.util.Locale
import me.meeshy.sdk.model.relation.RelationLevel
import org.junit.Test

/** Ce que mes pas du jour DISENT et PROPOSENT (#18750) : les nombres de la locale, l'accord, le réglage par personne. */
class DailyActivityPresentationTest {
    private fun plain(text: String) = text.replace(' ', ' ').replace(' ', ' ')

    @Test
    fun `les pas se disent au format de la langue`() {
        assertThat(plain(DailyActivityPresentation.steps(6400, Locale.FRANCE))).isEqualTo("6 400")
        assertThat(DailyActivityPresentation.steps(6400, Locale.US)).isEqualTo("6,400")
        assertThat(plain(DailyActivityPresentation.steps(12_300, Locale.GERMANY))).isEqualTo("12.300")
    }

    @Test
    fun `la distance se dit en kilometres, au dixieme, au format de la langue`() {
        assertThat(DailyActivityPresentation.kilometers(4200, Locale.FRANCE).number).isEqualTo("4,2")
        assertThat(DailyActivityPresentation.kilometers(4200, Locale.US).number).isEqualTo("4.2")
        assertThat(DailyActivityPresentation.kilometers(10_000, Locale.FRANCE).number).isEqualTo("10")
        assertThat(DailyActivityPresentation.kilometers(12_300, Locale.FRANCE).number).isEqualTo("12,3")
        assertThat(DailyActivityPresentation.kilometers(100, Locale.US).number).isEqualTo("0.1")
    }

    @Test
    fun `la forme plurielle parlee suit la CLDR de la langue`() {
        assertThat(DailyActivityPresentation.kilometers(1000, Locale.US).pluralCount).isEqualTo(1)
        assertThat(DailyActivityPresentation.kilometers(3000, Locale.US).pluralCount).isEqualTo(3)
        assertThat(DailyActivityPresentation.kilometers(1500, Locale.FRANCE).pluralCount).isEqualTo(1)
        assertThat(DailyActivityPresentation.kilometers(4200, Locale("pt", "BR")).pluralCount).isEqualTo(4)
        assertThat(DailyActivityPresentation.kilometers(1500, Locale.US).pluralCount % 100).isEqualTo(0)
        assertThat(DailyActivityPresentation.kilometers(4200, Locale("ar")).pluralCount % 100).isEqualTo(0)
    }

    @Test
    fun `mon propre etat n'est jamais range comme celui d'un autre`() {
        assertThat(DailyActivityPersonRules.shows("awa", "moi")).isTrue()
        assertThat(DailyActivityPersonRules.shows("moi", "moi")).isFalse()
        assertThat(DailyActivityPersonRules.shows(null, "moi")).isFalse()
        assertThat(DailyActivityPersonRules.shows(" ", "moi")).isFalse()
    }

    @Test
    fun `le reglage par personne ne se propose qu'au Sang, coche par defaut sous l'accord courant seulement`() {
        assertThat(DailyActivityPersonRules.mayShare(RelationLevel.BLOOD)).isTrue()
        assertThat(DailyActivityPersonRules.mayShare(RelationLevel.CLOSE)).isFalse()
        assertThat(DailyActivityPersonRules.checked(shared = true, consentCurrent = true)).isTrue()
        assertThat(DailyActivityPersonRules.checked(shared = true, consentCurrent = false)).isFalse()
        assertThat(DailyActivityPersonRules.checked(shared = false, consentCurrent = true)).isFalse()
    }

    @Test
    fun `l'accord de Moi n'est jamais pre-coche, se redemande perime, se refuse sous 15 ans`() {
        val current = DailyActivityConsent("2026-12-04T10:00:00Z", "2026-12-04", "2026-12-04")
        assertThat(DailyActivityConsentView.of(null, minorRefused = false)).isEqualTo(DailyActivityConsentView.UNKNOWN)
        assertThat(DailyActivityConsentView.of(DailyActivityConsent(null, null, "2026-12-04"), false)).isEqualTo(DailyActivityConsentView.NEEDED)
        assertThat(DailyActivityConsentView.of(current, false)).isEqualTo(DailyActivityConsentView.GRANTED)
        assertThat(DailyActivityConsentView.of(current.copy(consentVersion = "2026-11-01"), false)).isEqualTo(DailyActivityConsentView.STALE)
        assertThat(DailyActivityConsentView.of(current, minorRefused = true)).isEqualTo(DailyActivityConsentView.MINOR)
    }
}
