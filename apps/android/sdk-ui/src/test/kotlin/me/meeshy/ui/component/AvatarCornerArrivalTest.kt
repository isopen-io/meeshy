package me.meeshy.ui.component

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Le coin d'un avatar qui n'a rien à montrer ne pose aucune transition (#13985) : la présence qui ARRIVE ensuite
 * doit pourtant poser son point, et celle qui s'en va le retirer — exactement comme avant.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AvatarCornerArrivalTest {

    @get:Rule
    val compose = createComposeRule()

    private fun dots() = compose.onAllNodesWithTag(AvatarPresenceDotTestTag, useUnmergedTree = true)

    @Test
    fun `an offline avatar that comes online shows its dot`() {
        var presence by mutableStateOf(PresenceState.OFFLINE)
        compose.setContent {
            MeeshyTheme { MeeshyAvatar(name = "Ali", context = AvatarContext.ConversationHeaderCollapsed, presence = presence) }
        }
        dots().assertCountEquals(0)

        presence = PresenceState.ONLINE
        compose.waitForIdle()

        dots().assertCountEquals(1)
    }

    @Test
    fun `an online avatar that goes offline loses its dot`() {
        var presence by mutableStateOf(PresenceState.ONLINE)
        compose.setContent {
            MeeshyTheme { MeeshyAvatar(name = "Ali", context = AvatarContext.ConversationHeaderCollapsed, presence = presence) }
        }
        dots().assertCountEquals(1)

        presence = PresenceState.OFFLINE
        compose.waitForIdle()

        dots().assertCountEquals(0)
    }

    @Test
    fun `an avatar that never had a corner draws no dot`() {
        compose.setContent {
            MeeshyTheme { MeeshyAvatar(name = "Ali", context = AvatarContext.ConversationHeaderCollapsed, presence = null) }
        }
        dots().assertCountEquals(0)
    }
}
