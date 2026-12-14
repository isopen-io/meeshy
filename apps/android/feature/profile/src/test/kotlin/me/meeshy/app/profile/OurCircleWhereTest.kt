package me.meeshy.app.profile

import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.motion.MotionMode
import me.meeshy.sdk.model.motion.MotionState
import me.meeshy.sdk.model.relation.LinkWhere
import me.meeshy.sdk.model.relation.LinkWhereMotion
import me.meeshy.sdk.model.relation.SharedLocationMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * La mini-carte de « Notre cercle » (#23522) : absente sans position servie, la carte seule sans mode servi, le mot du
 * déplacement dit au lecteur d'écran avec le nom et l'heure, et le toucher ouvre la carte de la personne.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w360dp-h740dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class OurCircleWhereTest {

    @get:Rule
    val compose = createComposeRule()

    private val heading = "Where they are"
    private val point = GeoPoint(48.85, 2.35)
    private val threeMinutesAgo = System.currentTimeMillis() - 3 * 60_000L - 10_000L

    @Test
    fun `no served position, no section - not even its heading`() {
        compose.setContent { MeeshyTheme { OurCircleWhereContent(where = null, displayName = "Léo", onOpen = {}) } }
        compose.onNodeWithTag(OUR_CIRCLE_WHERE_TAG).assertDoesNotExist()
        compose.onNodeWithText(heading).assertDoesNotExist()
    }

    @Test
    fun `a served position without a served mode shows the map alone`() {
        val where = LinkWhere(point, threeMinutesAgo, motion = null)
        compose.setContent { MeeshyTheme { OurCircleWhereContent(where = where, displayName = "Léo", onOpen = {}) } }
        compose.onNodeWithText(heading).assertExists()
        compose.onNodeWithTag(PROFILE_WHERE_HERO_TAG).assertContentDescriptionEquals("Léo, Last known position · 3 min ago")
    }

    @Test
    fun `the motion of an exact share is said with the name and the time, and a tap opens the map`() {
        var opened = 0
        val where = LinkWhere(point, threeMinutesAgo, LinkWhereMotion.Shared(SharedLocationMotion.WALKING))
        compose.setContent { MeeshyTheme { OurCircleWhereContent(where = where, displayName = "Léo", onOpen = { opened++ }) } }
        compose.onNodeWithTag(PROFILE_WHERE_HERO_TAG)
            .assertContentDescriptionEquals("Léo, Walking, Last known position · 3 min ago")
            .assertHeightIsAtLeast(48.dp)
            .performClick()
        assertThat(opened).isEqualTo(1)
    }

    @Test
    fun `the mode of a Sang is said with its duration`() {
        val now = System.currentTimeMillis()
        val state = MotionState("aaaaaaaaaaaaaaaaaaaaaaaa", MotionMode.WALKING, now - 12 * 60_000L - 5_000L, now + 10 * 60_000L)
        val where = LinkWhere(point, threeMinutesAgo, LinkWhereMotion.Blood(state))
        compose.setContent { MeeshyTheme { OurCircleWhereContent(where = where, displayName = "Léo", onOpen = {}) } }
        compose.onNodeWithTag(PROFILE_WHERE_HERO_TAG)
            .assertContentDescriptionEquals("Léo, On foot for 12 min, Last known position · 3 min ago")
    }
}
