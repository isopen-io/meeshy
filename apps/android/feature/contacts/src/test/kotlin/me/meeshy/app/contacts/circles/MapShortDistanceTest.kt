package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import java.util.Locale
import me.meeshy.sdk.model.relation.UnifiedMapDistance
import org.junit.Test

/**
 * La distance NUE de la carte (#24046) : un chiffre et son unité, sans « de moi » ni « environ » ; une distance arrondie à
 * la maille d'un partage flou ne porte pas de décimale, pour ne rien promettre de plus fin que la position servie.
 */
class MapShortDistanceTest {
    @Test
    fun `une distance exacte se dit en metres puis en kilometres a une decimale`() {
        assertThat(formatShortDistance(850.0, isApproximate = false, locale = Locale.FRANCE)).isEqualTo("850 m")
        assertThat(formatShortDistance(2_400.0, isApproximate = false, locale = Locale.FRANCE)).isEqualTo("2,4 km")
        assertThat(formatShortDistance(2_400.0, isApproximate = false, locale = Locale.US)).isEqualTo("2.4 km")
    }

    @Test
    fun `une distance arrondie a sa maille se dit en kilometres entiers`() {
        assertThat(formatShortDistance(3_000.0, isApproximate = true, locale = Locale.FRANCE)).isEqualTo("3 km")
        assertThat(formatShortDistance(10_000.0, isApproximate = true, locale = Locale.US)).isEqualTo("10 km")
    }

    @Test
    fun `la distance telle que la loi la rend se dit de meme, et une distance inconnue ne se dit pas`() {
        assertThat(formatShortDistance(UnifiedMapDistance.Exact(1_200.0, walkingMinutes = 15), Locale.FRANCE)).isEqualTo("1,2 km")
        assertThat(formatShortDistance(UnifiedMapDistance.Approximate(10_000.0), Locale.FRANCE)).isEqualTo("10 km")
        assertThat(formatShortDistance(UnifiedMapDistance.Unknown, Locale.FRANCE)).isNull()
    }
}
