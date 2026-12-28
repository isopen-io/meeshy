package me.meeshy.app.kernel

import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.component.capture.SecureWindows
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Le panneau du Kernel partage la fenêtre du fil : en se fermant, il n'en retire pas la protection qu'un autre demande (#26549). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en")
class KernelSecureWindowTest {

    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private var open by mutableStateOf(true)

    private fun isSecure(): Boolean = compose.runOnIdle {
        (compose.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE) != 0
    }

    @Test
    fun `the window is protected while the Kernel shows, and only then`() {
        compose.setContent { if (open) KernelSecureWindow() }
        assertThat(isSecure()).isTrue()

        open = false

        assertThat(isSecure()).isFalse()
    }

    @Test
    fun `closing the Kernel leaves the window protected for the piece that waits in the composer`() {
        compose.setContent { if (open) KernelSecureWindow() }
        val pieceGone = compose.runOnIdle { SecureWindows.protect(compose.activity.window) }

        open = false
        assertThat(isSecure()).isTrue()

        compose.runOnIdle { pieceGone() }
        assertThat(isSecure()).isFalse()
    }
}
