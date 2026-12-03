package me.meeshy.app.profile

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.contacts.R as ContactsR
import me.meeshy.feature.profile.R
import me.meeshy.sdk.model.profile.ProfileActionPlan
import me.meeshy.sdk.model.profile.ProfileConnection
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** « Renommer » depuis la fiche d'une autre personne (#21419) : une action de « Sa fiche », sur la face Actions. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ProfileRenameActionTest {

    @get:Rule
    val compose = createComposeRule()

    private fun text(id: Int): String = RuntimeEnvironment.getApplication().getString(id)

    private val input = ProfileActionsFaceInput(
        plan = ProfileActionPlan.of(
            isSelf = false,
            isAnonymous = false,
            connection = ProfileConnection.None,
            isBlockedByMe = false,
            isBlockedByTarget = false,
            callsAvailable = false,
        ),
        userId = "u1",
        displayName = "Alice Cooper",
        circle = null,
        toolLevel = null,
        receptions = null,
        isOpeningConversation = false,
    )

    private fun card(onRename: (() -> Unit)?) = compose.setContent {
        MeeshyTheme(darkTheme = false) {
            CardSection(input = input, onOpenCircle = {}, onShareProfile = null, onRename = onRename)
        }
    }

    @Test
    fun `Sa fiche propose Renommer, et le geste demande le dialogue`() {
        var asked = 0
        card(onRename = { asked++ })

        compose.onNodeWithText(text(R.string.fiche_section_card)).assertExists()
        compose.onNodeWithText(text(ContactsR.string.contacts_rename_action)).performClick()

        assertThat(asked).isEqualTo(1)
    }

    @Test
    fun `sans renommage possible, ni partage ni cercle, la section se tait`() {
        card(onRename = null)

        compose.onNodeWithText(text(R.string.fiche_section_card)).assertDoesNotExist()
        compose.onNodeWithText(text(ContactsR.string.contacts_rename_action)).assertDoesNotExist()
    }
}
