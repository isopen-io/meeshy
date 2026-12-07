package me.meeshy.ui.component

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.width
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.avatar.AvatarBadgeLayout
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.ui.component.avatar.AvatarBadgeScope
import me.meeshy.ui.component.avatar.avatarBadge
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #22623 — ce qu'un avatar porte suit UNE loi, lue sur son EMPREINTE : les deux écritures de [MeeshyAvatar] posent le
 * même point au même endroit, l'humeur le remplace, et la couche de badges ne bouge pas quand un anneau de story
 * agrandit le cadre.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MeeshyAvatarAdornmentLawTest {
    private companion object {
        const val SIZED = "sized-host"
        const val CONTEXT = "context-host"
        const val PLAIN = "plain-host"
        const val RINGED = "ringed-host"
        const val PLAIN_SLOT = "plain-slot"
        const val RINGED_SLOT = "ringed-slot"
    }

    @get:Rule
    val compose = createComposeRule()

    private fun bounds(tag: String): DpRect = compose.onNodeWithTag(tag, useUnmergedTree = true).getUnclippedBoundsInRoot()

    private fun DpRect.centerX(): Float = (left.value + right.value) / 2f
    private fun DpRect.centerY(): Float = (top.value + bottom.value) / 2f

    @Test
    fun `le point de l'ecriture par taille est ancre a 45 degres sur le cercle de l'empreinte, au diametre de la loi`() {
        compose.setContent {
            MeeshyTheme { Box(Modifier.testTag(SIZED)) { MeeshyAvatar(name = "Ali", size = 88.dp, presence = PresenceState.ONLINE) } }
        }
        val law = AvatarBadgeLayout(88f).presence()
        val host = bounds(SIZED)
        val dot = bounds(AvatarPresenceDotTestTag)

        assertThat(dot.width.value).isWithin(1f).of(law.width)
        assertThat(dot.centerX() - host.left.value).isWithin(1f).of(law.centerX)
        assertThat(dot.centerY() - host.top.value).isWithin(1f).of(law.centerY)
    }

    @Test
    fun `les deux ecritures posent le meme point, au meme endroit de l'empreinte`() {
        compose.setContent {
            MeeshyTheme {
                Row {
                    Box(Modifier.testTag(SIZED)) { MeeshyAvatar(name = "Ali", size = 44.dp, presence = PresenceState.ONLINE) }
                    Box(Modifier.testTag(CONTEXT)) {
                        MeeshyAvatar(name = "Ali", context = AvatarContext.ConversationHeaderCollapsed, presence = PresenceState.ONLINE)
                    }
                }
            }
        }
        val dots = compose.onAllNodesWithTag(AvatarPresenceDotTestTag, useUnmergedTree = true)
        dots.assertCountEquals(2)
        val sized = dots[0].getUnclippedBoundsInRoot()
        val context = dots[1].getUnclippedBoundsInRoot()

        assertThat(sized.width.value).isWithin(0.01f).of(context.width.value)
        assertThat(sized.left.value - bounds(SIZED).left.value).isWithin(0.01f).of(context.left.value - bounds(CONTEXT).left.value)
        assertThat(sized.top.value - bounds(SIZED).top.value).isWithin(0.01f).of(context.top.value - bounds(CONTEXT).top.value)
    }

    @Test
    fun `dans l'ecriture par taille l'humeur remplace le point`() {
        compose.setContent {
            MeeshyTheme { MeeshyAvatar(name = "Ali", size = 44.dp, presence = PresenceState.ONLINE, moodEmoji = "🔥") }
        }

        compose.onAllNodesWithTag(AvatarPresenceDotTestTag, useUnmergedTree = true).assertCountEquals(0)
        compose.onNodeWithText("🔥", useUnmergedTree = true).assertExists()
    }

    @Test
    fun `un badge pose par l'hote garde sa place sur l'empreinte, avec ou sans anneau de story`() {
        compose.setContent {
            MeeshyTheme {
                Row {
                    Box(Modifier.testTag(PLAIN)) { MeeshyAvatar(name = "Ali", size = 44.dp, badges = { Slot(PLAIN_SLOT) }) }
                    Box(Modifier.testTag(RINGED)) {
                        MeeshyAvatar(name = "Ali", size = 44.dp, storyRing = StoryRingState.Unread, badges = { Slot(RINGED_SLOT) })
                    }
                }
            }
        }
        val law = checkNotNull(AvatarBadgeLayout(44f).battery)
        val plain = bounds(PLAIN)
        val ringed = bounds(RINGED)

        assertThat(ringed.width.value).isGreaterThan(plain.width.value)
        assertThat(bounds(PLAIN_SLOT).width.value).isWithin(0.6f).of(law.width)
        assertThat(bounds(RINGED_SLOT).width.value).isWithin(0.01f).of(bounds(PLAIN_SLOT).width.value)
        assertThat(bounds(RINGED_SLOT).centerX() - ringed.centerX()).isWithin(0.01f).of(bounds(PLAIN_SLOT).centerX() - plain.centerX())
        assertThat(bounds(RINGED_SLOT).centerY() - ringed.centerY()).isWithin(0.01f).of(bounds(PLAIN_SLOT).centerY() - plain.centerY())
        assertThat(bounds(PLAIN_SLOT).left.value - plain.left.value).isWithin(1f).of(law.x)
    }

    @Composable
    private fun AvatarBadgeScope.Slot(tag: String) {
        Box(Modifier.avatarBadge(checkNotNull(layout.battery)).testTag(tag))
    }
}
