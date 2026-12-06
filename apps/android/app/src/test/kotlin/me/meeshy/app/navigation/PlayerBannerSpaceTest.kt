package me.meeshy.app.navigation

import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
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
 * #22323 — le bandeau du joueur pousse la destination, comme la pile du haut d'iOS : sa place s'ouvre et se referme
 * AVEC lui, et la barre d'état n'est comptée qu'une fois, par lui ou par la destination. Avant, sa hauteur restait
 * réservée, vide, pendant toute sa sortie lente — une bande blanche d'environ 70 dp sous la barre d'état —, puis la
 * destination sautait ; à l'arrivée, la destination passait un instant sous la barre d'état.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h740dp-xxhdpi")
class PlayerBannerSpaceTest {

    @get:Rule val compose = createComposeRule()

    private fun destinationTopAfter(ms: Long, endOfOpening: Boolean, leaving: Boolean): Float {
        var shown by mutableStateOf(leaving)
        lateinit var host: View
        compose.setContent {
            host = LocalView.current
            Column {
                PlayerBannerFrame(visible = shown, banner = "bandeau", reduceMotion = false, endOfOpening = endOfOpening) {
                    Box(Modifier.fillMaxWidth().height(BANNER))
                }
                Box(Modifier.then(if (shown) Modifier.consumeWindowInsets(WindowInsets.statusBars) else Modifier)) {
                    Box(Modifier.windowInsetsPadding(WindowInsets.statusBars).fillMaxWidth().height(10.dp).testTag(DESTINATION))
                }
            }
        }
        compose.runOnIdle {
            val pixels = (STATUS_BAR.value * host.resources.displayMetrics.density).toInt()
            val insets = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, pixels, 0, 0))
                .build()
            ViewCompat.dispatchApplyWindowInsets(host, insets)
        }
        compose.waitForIdle()
        compose.mainClock.autoAdvance = false
        shown = !shown
        Snapshot.sendApplyNotifications()
        compose.mainClock.advanceTimeBy(ms)
        return compose.onNodeWithTag(DESTINATION).getUnclippedBoundsInRoot().top.value
    }

    @Test
    fun `la fin lente de l'ouverture rend sa place pendant qu'elle remonte`() {
        val top = destinationTopAfter(ms = 300, endOfOpening = true, leaving = true)
        assertThat(top).isLessThan(STATUS_BAR.value + BANNER.value * 0.9f)
        assertThat(top).isGreaterThan(STATUS_BAR.value)
    }

    @Test
    fun `un depart court rend aussi sa place en mouvement`() {
        val top = destinationTopAfter(ms = 80, endOfOpening = false, leaving = true)
        assertThat(top).isLessThan(STATUS_BAR.value + BANNER.value)
        assertThat(top).isAtLeast(STATUS_BAR.value)
    }

    @Test
    fun `l'arrivee ouvre sa place en mouvement, sans passer la destination sous la barre d'etat`() {
        val top = destinationTopAfter(ms = 80, endOfOpening = true, leaving = false)
        assertThat(top).isLessThan(STATUS_BAR.value + BANNER.value)
        assertThat(top).isAtLeast(STATUS_BAR.value)
    }

    @Test
    fun `au repos, la barre d'etat est comptee une seule fois au-dessus du bandeau`() {
        val top = destinationTopAfter(ms = 5_000, endOfOpening = true, leaving = false)
        assertThat(top).isWithin(1f).of(STATUS_BAR.value + BANNER.value)
    }

    private companion object {
        val BANNER = 50.dp
        val STATUS_BAR = 24.dp
        const val DESTINATION = "destination"
    }
}
