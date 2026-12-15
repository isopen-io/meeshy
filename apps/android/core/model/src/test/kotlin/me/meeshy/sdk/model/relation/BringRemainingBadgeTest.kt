package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import java.util.Locale
import org.junit.Test

/** Ce que l'icône du Bring dit de ce qui reste (#24076) : « 1 » quand il n'en reste qu'un, rien sinon. */
class BringRemainingBadgeTest {

    private fun served(remaining: Int?, perDay: Int? = 3, available: Boolean = true) =
        BringAvailability("u2", available = available, perDay = perDay, remainingToday = remaining)

    @Test
    fun `epuise, l'etat d'indisponibilite de l'hote`() {
        assertThat(BringRemainingBadge.resolve(0)).isEqualTo(BringRemainingBadge.EXHAUSTED)
        assertThat(BringRemainingBadge.resolve(-1)).isEqualTo(BringRemainingBadge.EXHAUSTED)
    }

    @Test
    fun `il en reste un, la pastille`() {
        assertThat(BringRemainingBadge.resolve(1)).isEqualTo(BringRemainingBadge.LAST)
        assertThat(BringRemainingBadge.LAST.text(Locale.FRENCH)).isEqualTo("1")
    }

    @Test
    fun `il en reste deux ou tout le quota, rien`() {
        assertThat(BringRemainingBadge.resolve(2)).isEqualTo(BringRemainingBadge.SILENT)
        assertThat(BringRemainingBadge.resolve(served(3, perDay = 3))).isEqualTo(BringRemainingBadge.SILENT)
        assertThat(BringRemainingBadge.SILENT.text(Locale.FRENCH)).isNull()
        assertThat(BringRemainingBadge.EXHAUSTED.text(Locale.FRENCH)).isNull()
    }

    @Test
    fun `sans limite, rien`() {
        assertThat(BringRemainingBadge.resolve(null as Int?)).isEqualTo(BringRemainingBadge.SILENT)
        assertThat(BringRemainingBadge.resolve(served(null, perDay = null))).isEqualTo(BringRemainingBadge.SILENT)
    }

    @Test
    fun `un Bring que la passerelle n'ouvre pas, ou pas encore lu, ne dit rien`() {
        assertThat(BringRemainingBadge.resolve(served(1, available = false))).isEqualTo(BringRemainingBadge.SILENT)
        assertThat(BringRemainingBadge.resolve(null as BringAvailability?)).isEqualTo(BringRemainingBadge.SILENT)
    }

    @Test
    fun `un quota d'un par jour porte la pastille des le premier`() {
        assertThat(BringRemainingBadge.resolve(served(1, perDay = 1))).isEqualTo(BringRemainingBadge.LAST)
    }

    @Test
    fun `le chiffre s'ecrit dans les chiffres de la langue`() {
        assertThat(BringRemainingBadge.LAST.text(Locale.forLanguageTag("ar-u-nu-arab"))).isEqualTo("١")
        assertThat(BringRemainingBadge.LAST.text(Locale.GERMAN)).isEqualTo("1")
    }
}
