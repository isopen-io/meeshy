package me.meeshy.app.community

import android.content.Context
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onAllNodes
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.community.R
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CommunityInviteTopBarTest {

    @get:Rule
    val compose = createComposeRule()

    private val done = ApplicationProvider.getApplicationContext<Context>().getString(R.string.community_common_done)

    private fun show(onDone: () -> Unit = {}) {
        compose.setContent { MeeshyTheme { CommunityInviteTopBar(onDone = onDone) } }
        compose.waitForIdle()
    }

    @Test
    fun `l'en-tête de l'invitation n'offre qu'une sortie (22352)`() {
        show()

        compose.onAllNodes(hasClickAction()).assertCountEquals(1)
        compose.onAllNodesWithText(done).assertCountEquals(0)
    }

    @Test
    fun `la seule sortie ferme l'écran, une fois`() {
        var closed = 0
        show(onDone = { closed++ })

        compose.onAllNodes(hasClickAction()).onFirst().performClick()

        assertThat(closed).isEqualTo(1)
    }
}
