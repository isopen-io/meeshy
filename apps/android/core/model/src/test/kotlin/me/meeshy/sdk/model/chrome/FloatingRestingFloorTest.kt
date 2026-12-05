package me.meeshy.sdk.model.chrome

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.layout.EdgeInsetsDp
import org.junit.Test

/**
 * #21994 — au repos, la tête d'un écran (rail de stories + filtres de la liste) garde ses contrôles : un disque
 * flottant qui tomberait dessus se gare juste SOUS elle, et remonte à sa place à mesure qu'elle sort au défilement.
 */
class FloatingRestingFloorTest {

    private val geometry = FloatingButtonGeometry(screenWidth = 360f, screenHeight = 740f, safeInsets = EdgeInsetsDp(top = 24f, bottom = 48f))
    private val defaults = geometry.layout(FloatingButtonGeometry.DEFAULT_FEED_STORAGE, FloatingButtonGeometry.DEFAULT_MENU_STORAGE)
    private val half = FloatingButtonGeometry.BUTTON_SIZE / 2f

    @Test
    fun `sans tete publiee, les disques restent a leur place`() {
        assertThat(FloatingRestingFloor.apply(geometry, defaults, headBottom = Float.NaN)).isEqualTo(defaults)
    }

    @Test
    fun `une tete qui descend sous les disques les pousse juste sous elle, aucun disque ne mord la tete`() {
        val headBottom = 320f
        val rested = FloatingRestingFloor.apply(geometry, defaults, headBottom)
        assertThat(rested.feed.y - half).isAtLeast(headBottom)
        assertThat(rested.menu.y - half).isAtLeast(headBottom)
        assertThat(rested.feed.y).isEqualTo(headBottom + FloatingButtonGeometry.VERTICAL_MARGIN + half)
        assertThat(rested.feed.x).isEqualTo(defaults.feed.x)
        assertThat(rested.menu.x).isEqualTo(defaults.menu.x)
    }

    @Test
    fun `une tete deja remontee au-dessus des disques ne les deplace pas`() {
        assertThat(FloatingRestingFloor.apply(geometry, defaults, headBottom = 120f)).isEqualTo(defaults)
    }

    @Test
    fun `la poussee ne sort jamais de la zone sure du bas`() {
        val rested = FloatingRestingFloor.apply(geometry, defaults, headBottom = 900f)
        assertThat(rested.feed.y).isEqualTo(geometry.maxY)
        assertThat(rested.menu.y).isEqualTo(geometry.maxY)
    }

    @Test
    fun `deux disques du meme cote poussés ensemble gardent leur ecart`() {
        val sameSide = geometry.layout("v3,L,0.30", "v3,L,0.40")
        val rested = FloatingRestingFloor.apply(geometry, sameSide, headBottom = 320f)
        assertThat(rested.menu.y - rested.feed.y).isAtLeast(FloatingButtonGeometry.MINIMUM_SEPARATION)
        assertThat(rested.feed.y - half).isAtLeast(320f)
    }
}
