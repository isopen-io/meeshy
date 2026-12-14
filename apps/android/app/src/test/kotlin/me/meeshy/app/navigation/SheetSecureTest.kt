package me.meeshy.app.navigation

import android.view.View
import android.view.Window
import android.view.WindowManager
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.window.DialogWindowProvider
import androidx.compose.ui.window.SecureFlagPolicy
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.compose.ui.test.junit4.createComposeRule
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #23850 — une feuille protégée reste hors des captures. Sa destination et la feuille de Material sont deux fenêtres
 * distinctes de l'activité : chacune doit porter `FLAG_SECURE`, et le garder quand la feuille se recompose.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class SheetSecureTest {

    @get:Rule val compose = createComposeRule()

    @OptIn(ExperimentalMaterial3Api::class)
    @Test
    fun `a protected sheet asks both of its windows for the secure flag`() {
        assertThat(sheetDialogProperties(secure = true).securePolicy).isEqualTo(SecureFlagPolicy.SecureOn)
        assertThat(sheetWindowProperties(secure = true).securePolicy).isEqualTo(SecureFlagPolicy.SecureOn)
    }

    @OptIn(ExperimentalMaterial3Api::class)
    @Test
    fun `an ordinary sheet keeps the inherited behaviour`() {
        assertThat(sheetDialogProperties(secure = false).securePolicy).isEqualTo(SecureFlagPolicy.Inherit)
        assertThat(sheetWindowProperties(secure = false).securePolicy).isEqualTo(SecureFlagPolicy.Inherit)
        assertThat(sheetDialogProperties(secure = false).dismissOnBackPress).isFalse()
    }

    @Test
    fun `the window that shows a protected sheet stays secure after the sheet recomposes`() {
        var window: Window? = null
        var dark by mutableStateOf(false)
        compose.setContent {
            MeeshyTheme(darkTheme = dark) {
                val nav = rememberNavController()
                NavHost(nav, startDestination = "root") {
                    composable("root") { SideEffect { if (nav.currentDestination?.route == "root") nav.navigate("vault") } }
                    sheetComposable("vault", nav, secure = true) { _, _ ->
                        val view = LocalView.current
                        SideEffect { window = view.dialogWindow() }
                        Text("vault")
                    }
                }
            }
        }
        compose.waitForIdle()
        assertThat(window).isNotNull()
        assertThat(window!!.isSecure()).isTrue()

        dark = true
        compose.waitForIdle()

        assertThat(window!!.isSecure()).isTrue()
    }

    private fun Window.isSecure(): Boolean = (attributes.flags and WindowManager.LayoutParams.FLAG_SECURE) != 0

    private fun View.dialogWindow(): Window? {
        var current: Any? = this
        while (current is View) {
            if (current is DialogWindowProvider) return current.window
            current = current.parent
        }
        return null
    }
}
