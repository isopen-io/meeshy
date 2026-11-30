package me.meeshy.sdk.model.blooddistance

import com.google.common.truth.Truth.assertThat
import java.util.Locale
import org.junit.Test

/**
 * « à 3,2 km », « à 400 m », « tout près » (#18752) : le serveur arrondit, le client ne fait que DIRE la valeur, au format
 * de nombres de la langue ; au-delà de 10 km, des kilomètres entiers.
 */
class BloodDistancePresentationTest {
    private val fr = Locale.FRENCH
    private val en = Locale.ENGLISH
    private fun d(meters: Int, bucket: BloodDistanceBucket) = BloodDistance(meters, bucket)

    @Test
    fun `tout pres ne porte aucun chiffre`() {
        assertThat(BloodDistancePresentation.of(d(0, BloodDistanceBucket.NEAR), fr)).isEqualTo(BloodDistanceText.Near)
    }

    @Test
    fun `sous le kilometre, des metres`() {
        assertThat(BloodDistancePresentation.of(d(400, BloodDistanceBucket.METERS), fr)).isEqualTo(BloodDistanceText.Meters("400", 400))
    }

    @Test
    fun `de 1 a 10 km, au dixieme, virgule en francais et point en anglais`() {
        assertThat(BloodDistancePresentation.of(d(3200, BloodDistanceBucket.KM), fr)).isEqualTo(BloodDistanceText.Kilometers("3,2", 3))
        assertThat(BloodDistancePresentation.of(d(3200, BloodDistanceBucket.KM), en)).isEqualTo(BloodDistanceText.Kilometers("3.2", 100))
        assertThat(BloodDistancePresentation.of(d(1500, BloodDistanceBucket.KM), Locale.GERMAN)).isEqualTo(BloodDistanceText.Kilometers("1,5", 100))
    }

    @Test
    fun `un kilometre rond ne porte pas de decimale`() {
        assertThat(BloodDistancePresentation.of(d(3000, BloodDistanceBucket.KM), fr)).isEqualTo(BloodDistanceText.Kilometers("3", 3))
        assertThat(BloodDistancePresentation.of(d(1000, BloodDistanceBucket.KM), en)).isEqualTo(BloodDistanceText.Kilometers("1", 1))
    }

    @Test
    fun `au-dela de 10 km, des kilometres entiers, groupes a la maniere de la langue`() {
        assertThat(BloodDistancePresentation.of(d(12_000, BloodDistanceBucket.KM), fr)).isEqualTo(BloodDistanceText.Kilometers("12", 12))
        assertThat(BloodDistancePresentation.of(d(10_400, BloodDistanceBucket.KM), en)).isEqualTo(BloodDistanceText.Kilometers("10", 10))
        assertThat(BloodDistancePresentation.of(d(1_234_000, BloodDistanceBucket.KM), en)).isEqualTo(BloodDistanceText.Kilometers("1,234", 1234))
    }

    @Test
    fun `le pluriel parle d'un kilometre et demi comme la langue le dit`() {
        assertThat(BloodDistancePresentation.of(d(1500, BloodDistanceBucket.KM), fr)).isEqualTo(BloodDistanceText.Kilometers("1,5", 1))
        assertThat(BloodDistancePresentation.of(d(1500, BloodDistanceBucket.KM), Locale.forLanguageTag("pt-BR")))
            .isEqualTo(BloodDistanceText.Kilometers("1,5", 1))
        assertThat(BloodDistancePresentation.of(d(1500, BloodDistanceBucket.KM), en)).isEqualTo(BloodDistanceText.Kilometers("1.5", 100))
    }

    @Test
    fun `combien de temps un etat reste affichable`() {
        val state = BloodDistanceState("awa", d(0, BloodDistanceBucket.NEAR), 0L, 1_000L)
        assertThat(BloodDistancePresentation.visibleFor(state, 400L)).isEqualTo(600L)
        assertThat(BloodDistancePresentation.visibleFor(state, 1_000L)).isNull()
        assertThat(BloodDistancePresentation.visibleFor(null, 0L)).isNull()
    }

    @Test
    fun `mon propre etat ne m'est jamais montre`() {
        assertThat(BloodDistancePresentation.shows("awa", "me")).isTrue()
        assertThat(BloodDistancePresentation.shows("me", "me")).isFalse()
        assertThat(BloodDistancePresentation.shows(null, "me")).isFalse()
        assertThat(BloodDistancePresentation.shows(" ", "me")).isFalse()
    }
}
