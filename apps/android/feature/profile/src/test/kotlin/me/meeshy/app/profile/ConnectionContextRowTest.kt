package me.meeshy.app.profile

import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import me.meeshy.feature.profile.R
import me.meeshy.sdk.model.profile.ProfileContextBanner
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Le bandeau d'une demande en cours (#24050) : deux mots derrière son icône, sans le nom que l'en-tête porte déjà ; la
 * phrase entière, nom compris, reste ce que TalkBack lit.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ConnectionContextRowTest {

    @get:Rule
    val compose = createComposeRule()

    private fun text(id: Int, vararg args: Any): String = RuntimeEnvironment.getApplication().getString(id, *args)

    private fun show(banner: ProfileContextBanner) {
        compose.setContent { MeeshyTheme { ConnectionContextRow(banner = banner, name = "Léo") } }
    }

    @Test
    fun `une demande envoyee s'ecrit en deux mots, sans le nom, et se dit en entier`() {
        show(ProfileContextBanner.SENT)

        compose.onNodeWithText(text(R.string.profile_connection_context_sent_short), useUnmergedTree = true).assertExists()
        compose.onNodeWithText("Léo", substring = true, useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithTag(PROFILE_CONNECTION_CONTEXT_TAG)
            .assertContentDescriptionEquals(text(R.string.profile_connection_context_sent, "Léo"))
    }

    @Test
    fun `une demande recue s'ecrit en deux mots, sans le nom, et se dit en entier`() {
        show(ProfileContextBanner.RECEIVED)

        compose.onNodeWithText(text(R.string.profile_connection_context_received_short), useUnmergedTree = true).assertExists()
        compose.onNodeWithText("Léo", substring = true, useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithTag(PROFILE_CONNECTION_CONTEXT_TAG)
            .assertContentDescriptionEquals(text(R.string.profile_connection_context_received, "Léo"))
    }
}
