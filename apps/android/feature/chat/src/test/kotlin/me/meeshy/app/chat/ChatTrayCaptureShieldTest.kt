package me.meeshy.app.chat

import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.composer.HeldContent
import me.meeshy.sdk.model.composer.PendingAttachment
import me.meeshy.sdk.model.composer.PendingAttachmentPhase
import me.meeshy.sdk.model.composer.PendingAttachmentType
import me.meeshy.sdk.model.composer.PendingAttachmentsState
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** La fenêtre du fil est hors des captures tant que la zone de saisie tient une pièce du Kernel (#26549). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChatTrayCaptureShieldTest {

    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private fun piece(id: String, held: HeldContent? = null) = PendingAttachment(
        id = id, type = PendingAttachmentType.IMAGE, fileName = "$id.jpg", mimeType = "image/jpeg", sizeBytes = 1L,
        phase = PendingAttachmentPhase.Preparing, held = held,
    )

    private fun isSecure(): Boolean = compose.runOnIdle {
        (compose.activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE) != 0
    }

    @Test
    fun `une piece du Kernel protege la fenetre des qu'elle s'annonce, et jusqu'a ce qu'elle parte`() {
        var tray by mutableStateOf(PendingAttachmentsState(listOf(piece("plage"))))
        compose.setContent { ChatTrayCaptureShield(tray) }
        assertThat(isSecure()).isFalse()

        tray = PendingAttachmentsState(listOf(piece("plage"), piece("k1", HeldContent())))
        assertThat(isSecure()).isTrue()

        tray = PendingAttachmentsState(listOf(piece("plage")))
        assertThat(isSecure()).isFalse()
    }
}
