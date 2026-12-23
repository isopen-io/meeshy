package me.meeshy.ui.component.bring

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.R
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
class BringConfirmDialogTest {

    @get:Rule
    val compose = createComposeRule()

    private fun show() = compose.setContent {
        MeeshyTheme { BringConfirmDialog(name = "Ali", onConfirm = {}, onDismiss = {}) }
    }

    private fun text(id: Int, vararg args: Any) = RuntimeEnvironment.getApplication().getString(id, *args)

    @Test
    @Config(sdk = [34], qualifiers = "fr")
    fun `en cas de danger, la confirmation dit d'appeler les secours`() {
        show()

        compose.onNodeWithText("En cas de danger, appelle les secours.").assertIsDisplayed()
    }

    @Test
    @Config(sdk = [34])
    fun `la phrase de danger vient sous ce que fait le Bring`() {
        show()

        val body = compose.onNodeWithText(text(R.string.bring_confirm_body, "Ali")).getUnclippedBoundsInRoot()
        val danger = compose.onNodeWithText(text(R.string.bring_confirm_danger)).getUnclippedBoundsInRoot()

        assertThat(danger.top.value).isAtLeast(body.bottom.value)
    }
}
