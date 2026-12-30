package me.meeshy.app.stories

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import io.mockk.every
import io.mockk.mockk
import kotlin.math.abs
import kotlin.math.sqrt
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.sdk.model.PostServedRing
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.StoryGroup
import me.meeshy.sdk.model.StoryItem
import me.meeshy.sdk.model.UserPresence
import me.meeshy.sdk.model.appearance.AvatarRingDesign
import me.meeshy.sdk.model.appearance.AvatarRingStroke
import me.meeshy.sdk.model.appearance.RingStrokeStyle
import me.meeshy.sdk.model.avatar.AvatarBadgeLayout
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.appearance.AvatarRingResolver
import me.meeshy.ui.appearance.LocalAvatarRingResolver
import me.meeshy.ui.component.LocalPresenceStore
import me.meeshy.ui.component.presenceDotTag
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #26878 — dans le rail de stories et sa bande épinglée, l'auteur porte son contour : l'humeur s'en écarte, rien n'est rogné,
 * les noms restent alignés. Sans contour, rien ne bouge ; et en tête du lecteur, le point garde son liseré.
 *
 * À `xxxhdpi` : à `mdpi`, Robolectric donne 35 dp à une ligne de texte et la découpe ne toucherait plus rien.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w480dp-h900dp-xxxhdpi")
class StoryContourTest {

    @get:Rule
    val compose = createComposeRule()

    private val now = java.time.Instant.now()
    private val worn = PostServedRing(pack = "contours", item = "anneau")
    private val ring = AvatarRingDesign(
        key = "anneau",
        stroke = AvatarRingStroke(style = RingStrokeStyle.entries.first(), width = 0.04, colors = listOf("#FF0000")),
    )

    private fun group(id: String, authorRing: PostServedRing? = null, presence: UserPresence? = null) = StoryGroup(
        id = id,
        username = "user-$id",
        avatarColor = "FF6B6B",
        authorRing = authorRing,
        authorPresence = presence,
        stories = listOf(
            StoryItem(id = "$id-0", createdAt = now.minusSeconds(3600).toString(), expiresAt = now.plusSeconds(3600).toString()),
        ),
    )

    private fun tray(vararg groups: StoryGroup) = StoryTrayBuilder.build(groups.toList(), "me", null, now.toEpochMilli())

    private fun show(direction: LayoutDirection = LayoutDirection.Ltr, content: @Composable () -> Unit) {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(
                    LocalReduceMotion provides true,
                    LocalLayoutDirection provides direction,
                    LocalPresenceStore provides presenceStore(live = mapOf("u1" to PresenceState.ONLINE), now = now.toEpochMilli()),
                    LocalAvatarRingResolver provides AvatarRingResolver { worn -> ring.takeIf { worn != null } },
                ) { content() }
            }
        }
        compose.mainClock.advanceTimeBy(CASCADE_MILLIS)
        compose.waitForIdle()
    }

    private fun rail(vararg groups: StoryGroup, direction: LayoutDirection = LayoutDirection.Ltr) = show(direction) {
        Box(Modifier.testTag(RAIL)) {
            StoryTrayRail(
                tray = tray(*groups),
                moodEmojiOf = moodOf("u1"),
                onOpenStory = {}, onAddStory = {}, onManageStories = {}, onShowProfile = null, onAppeared = {},
                onAddStatus = {},
            )
        }
    }

    private fun band(self: PinnedBandSelf?, vararg groups: StoryGroup) = show {
        Box(Modifier.testTag(RAIL)) {
            PinnedStoryTrailBand(
                reveal = 1f,
                onOpenStory = {}, onManageStories = {}, onAddStory = {},
                viewModel = mockk<StoriesViewModel> {
                    every { state } returns MutableStateFlow(StoriesUiState(tray = tray(*groups)))
                },
                impressions = mockk(relaxed = true),
                self = self,
                moodEmojiOf = moodOf(if (self == null) "u1" else ""),
            )
        }
    }

    private fun moodOf(holder: String): (String) -> String? = { id -> "🔥".takeIf { id == holder } }

    private fun bounds(description: String): DpRect = compose.onNodeWithContentDescription(description).getUnclippedBoundsInRoot()
    private fun label(text: String): DpRect = compose.onNodeWithText(text, useUnmergedTree = true).getUnclippedBoundsInRoot()
    private fun mood(): SemanticsNodeInteraction = compose.onNodeWithText("🔥", useUnmergedTree = true)
    private fun railHeight(): Float = compose.onNodeWithTag(RAIL).getUnclippedBoundsInRoot().let { (it.bottom - it.top).value }

    /** L'écart horizontal entre le centre de l'humeur et l'axe de son visage, ramené à la diagonale où elle se pose. */
    private fun moodDistance(cell: DpRect): Float {
        val emoji = mood().getUnclippedBoundsInRoot()
        return abs((emoji.left + emoji.right).value - (cell.left + cell.right).value) / 2f * sqrt(2f)
    }

    private fun clearOfFace(footprint: Float): Float = footprint / 2f + AvatarBadgeLayout(footprint).mood.width / 2f

    private fun SemanticsNodeInteraction.assertWhole() {
        val shown = getBoundsInRoot()
        val whole = getUnclippedBoundsInRoot()

        assertThat((whole.right - whole.left).value).isGreaterThan(0f)
        listOf(shown.left to whole.left, shown.top to whole.top, shown.right to whole.right, shown.bottom to whole.bottom)
            .forEach { (seen, real) -> assertWithMessage("$shown au lieu de $whole").that(seen.value).isWithin(0.5f).of(real.value) }
    }

    @Test
    fun `dans le rail, l'humeur d'un auteur a contour se pose hors de son contour, entiere`() {
        rail(group("u1", authorRing = worn))

        assertThat(moodDistance(label("user-u1"))).isAtLeast(clearOfFace(88f) - 0.5f)
        mood().assertWhole()
    }

    @Test
    fun `de droite a gauche aussi`() {
        rail(group("u1", authorRing = worn), direction = LayoutDirection.Rtl)

        assertThat(moodDistance(label("user-u1"))).isAtLeast(clearOfFace(88f) - 0.5f)
        mood().assertWhole()
    }

    @Test
    fun `le rail grandit pour un contour et garde les noms alignes, sous l'humeur`() {
        rail(group("u1", authorRing = worn), group("u3"))

        assertThat(railHeight()).isGreaterThan(StoryEntryMetrics.height.value)
        assertThat(label("user-u1").top.value).isWithin(0.5f).of(label("user-u3").top.value)
        assertThat(label("user-u1").bottom.value).isAtMost(railHeight() + 0.5f)
        val emoji = mood().getUnclippedBoundsInRoot()
        val badgeBottom = (emoji.top + emoji.bottom).value / 2f + AvatarBadgeLayout(88f).mood.height / 2f
        assertThat(label("user-u1").top.value).isAtLeast(badgeBottom - 0.5f)
    }

    @Test
    fun `sans contour, le rail garde la hauteur d'iOS et l'humeur sa place`() {
        rail(group("u1"))

        assertThat(railHeight()).isWithin(0.5f).of(StoryEntryMetrics.height.value)
        assertThat(moodDistance(label("user-u1"))).isLessThan(clearOfFace(88f) - 0.5f)
    }

    @Test
    fun `dans la bande epinglee, l'humeur d'un auteur a contour se pose hors de son contour, entiere`() {
        band(self = null, group("u1", authorRing = worn))

        assertThat(moodDistance(bounds("Open user-u1's story"))).isAtLeast(clearOfFace(36f) - 0.5f)
        mood().assertWhole()
    }

    @Test
    fun `dans la bande epinglee, mon visage porte mon contour, meme sans story`() {
        band(self = PinnedBandSelf("Moi", null, "FF6B6B", decorRing = ServedProfileDecorItem(pack = "contours", item = "anneau")))

        assertThat(moodDistance(bounds(SELF_CELL))).isAtLeast(clearOfFace(36f) - 0.5f)
        mood().assertWhole()
    }

    @Test
    fun `en tete du lecteur, le point de presence de l'auteur garde son lisere`() {
        show {
            Box(Modifier.padding(48.dp)) {
                StoryAuthorIdentity(
                    onClick = {}, name = "Ana", avatarUrl = null, accentHex = "FF6B6B", createdAtMillis = null,
                    repostAttribution = null, authorUserId = "u1", authorPresence = null,
                )
            }
        }

        compose.onNodeWithTag(presenceDotTag(PresenceState.ONLINE), useUnmergedTree = true).assertWhole()
    }

    private companion object {
        const val RAIL = "rail"

        /** L'apparition en cascade du rail, finie : pendant elle, une tuile est encore réduite. */
        const val CASCADE_MILLIS = 1_000L
        const val SELF_CELL = "Create a story"
    }
}
