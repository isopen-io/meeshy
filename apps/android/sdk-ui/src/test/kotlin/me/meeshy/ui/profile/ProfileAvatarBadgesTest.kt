package me.meeshy.ui.profile

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.width
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.avatar.AvatarBadgeLayout
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.AvatarPresenceDotTestTag
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #22623 — le point et l'humeur de l'avatar d'une fiche suivent la loi des ornements, lue sur l'empreinte de la photo. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ProfileAvatarBadgesTest {
    private companion object {
        const val HOST = "profile-avatar-host"
    }

    @get:Rule
    val compose = createComposeRule()

    private fun show(avatar: @Composable () -> Unit) {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalReduceMotion provides true) { Box(Modifier.testTag(HOST)) { avatar() } }
            }
        }
    }

    @Test
    fun `le point de presence se pose a 45 degres sur le cercle de la photo, au diametre de la loi`() {
        show { ProfileAvatar(name = "Ada", avatarUrl = null, accent = Color.Red, presence = PresenceState.ONLINE) }
        val law = AvatarBadgeLayout(ProfileAvatarSize.value).presence()
        val host = compose.onNodeWithTag(HOST).getUnclippedBoundsInRoot()
        val dot = compose.onNodeWithTag(AvatarPresenceDotTestTag, useUnmergedTree = true).getUnclippedBoundsInRoot()
        val hostCentre = (host.left.value + host.right.value) / 2f
        val dotCentre = (dot.left.value + dot.right.value) / 2f

        assertThat(dot.width.value).isWithin(1f).of(law.width)
        assertThat(dotCentre - hostCentre).isWithin(1f).of(law.centerX - ProfileAvatarSize.value / 2f)
    }

    @Test
    fun `l'humeur remplace le point de presence`() {
        show { ProfileAvatar(name = "Ada", avatarUrl = null, accent = Color.Red, presence = PresenceState.ONLINE, moodEmoji = "🔥") }

        compose.onAllNodesWithTag(AvatarPresenceDotTestTag, useUnmergedTree = true).assertCountEquals(0)
        compose.onNodeWithText("🔥", useUnmergedTree = true).assertExists()
    }

    @Test
    fun `hors ligne aucun point`() {
        show { ProfileAvatar(name = "Ada", avatarUrl = null, accent = Color.Red, presence = PresenceState.OFFLINE) }

        compose.onAllNodesWithTag(AvatarPresenceDotTestTag, useUnmergedTree = true).assertCountEquals(0)
    }
}
