package me.meeshy.app.notifications

import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.isHeading
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.common.truth.Truth.assertThat
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #22323 — l'en-tête de la cloche se pose sous la barre d'état, une seule fois, comme iOS (`CollapsibleHeader` sous la
 * zone sûre). Le `Scaffold` de la page ajoutait la barre d'état en marge, puis l'en-tête l'ajoutait encore : une bande
 * vide de la hauteur de la barre d'état précédait le titre.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "fr-w360dp-h740dp-xxhdpi")
class NotificationsFrameInsetsTest {

    @get:Rule
    val compose = createComposeRule()

    @Test
    fun `la barre d'etat descend le titre de sa hauteur, une seule fois`() {
        val statusBar = 24f
        lateinit var host: View
        compose.setContent {
            host = LocalView.current
            Box(Modifier.fillMaxSize()) {
                NotificationsFrame(
                    header = {
                        NotificationListHeader(scrollOffsetDp = 0f, unreadCount = 0, onBack = {}, onMarkAllRead = {})
                    },
                ) {}
            }
        }
        val bare = titleCenter()
        compose.runOnIdle {
            val pixels = (statusBar * host.resources.displayMetrics.density).toInt()
            val insets = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, pixels, 0, 0))
                .build()
            ViewCompat.dispatchApplyWindowInsets(host, insets)
        }
        compose.waitForIdle()

        assertThat(titleCenter() - bare).isWithin(1f).of(statusBar)
    }

    private fun titleCenter(): Float {
        val title = compose.onNode(isHeading()).getUnclippedBoundsInRoot()
        return (title.top.value + title.bottom.value) / 2f
    }
}
