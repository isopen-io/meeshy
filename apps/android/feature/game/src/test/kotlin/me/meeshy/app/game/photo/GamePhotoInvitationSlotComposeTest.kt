package me.meeshy.app.game.photo

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.runBlocking
import me.meeshy.feature.game.R
import me.meeshy.sdk.model.game.PhotoAlertMemory
import me.meeshy.sdk.model.game.PhotoCatchUpStanding
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * La bannière et la feuille de l'invitation à immortaliser (#20755), iso de `GamePhotoInvitationSlot` (iOS, #20818) :
 * elle paraît sur un écran libre et s'y accuse une fois, attend sinon, « Voir » ouvre la feuille, × vaut « Plus tard ».
 *
 * Les boutons de la FEUILLE se touchent par leur action d'accessibilité : sous Robolectric, un toucher injecté dans la
 * fenêtre d'une `ModalBottomSheet` n'atteint pas ses enfants (même constat que `PermissionRationaleSheetTouchTest`).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class GamePhotoInvitationSlotComposeTest {

    @get:Rule val compose = createComposeRule()

    private val context: Context get() = ApplicationProvider.getApplicationContext()
    private val now = 1_792_670_400_000L

    private val free = GamePhotoInvitationGate.Context(
        hosted = true, callLive = false, composerOrStoryOpen = false, onboarding = false, momentOnScreen = false,
    )

    private class Memories : PhotoAlertMemoryStoring {
        val stored = mutableMapOf<String, PhotoAlertMemory>()
        override fun memory(userId: String): PhotoAlertMemory = stored[userId] ?: PhotoAlertMemory.Empty
        override fun store(memory: PhotoAlertMemory, userId: String): Boolean {
            stored[userId] = memory
            return true
        }
    }

    private class Sut(val invitations: GamePhotoInvitations, val notebook: FakePhotoNotebook, val acknowledged: MutableList<List<String>>)

    private fun pending(): Sut {
        val notebook = FakePhotoNotebook()
        val acknowledged = mutableListOf<List<String>>()
        val invitations = GamePhotoInvitations(
            memories = Memories(),
            notebook = { notebook },
            acknowledge = { acknowledged += it },
            now = { now },
            sessionStartedAt = now - 3_600_000L,
        )
        runBlocking {
            invitations.observe("u1", PhotoCatchUpStanding(flameRecord = 6), photo = null)
            invitations.observe("u1", PhotoCatchUpStanding(flameRecord = 7), photo = null)
        }
        check(invitations.pending.value != null) { "la Flamme de sept jours n'a pas tenu d'invitation" }
        return Sut(invitations, notebook, acknowledged)
    }

    @Composable
    private fun Still(content: @Composable () -> Unit) {
        MeeshyTheme { CompositionLocalProvider(LocalReduceMotion provides true, content = content) }
    }

    private fun show(sut: Sut, context: GamePhotoInvitationGate.Context = free, userId: String = "u1", onOpenSettings: () -> Unit = {}) {
        compose.setContent {
            Still {
                GamePhotoInvitationSlot(
                    invitations = sut.invitations,
                    userId = userId,
                    reads = true,
                    context = context,
                    notebook = { sut.notebook },
                    onOpenSettings = onOpenSettings,
                )
            }
        }
    }

    /** La feuille vit dans sa propre fenêtre, composée après le clic : on l'attend au lieu de la supposer là. */
    private fun openSheet() {
        compose.onNodeWithTag(PHOTO_ALERT_OPEN_TAG).performClick()
        compose.waitUntil(5_000) {
            compose.onAllNodesWithTag(PHOTO_ALERT_SHEET_TAG).fetchSemanticsNodes().isNotEmpty()
        }
    }

    @Test
    fun `sur un ecran libre la banniere parait et l'etape s'accuse une fois`() {
        val sut = pending()

        show(sut)

        compose.onNodeWithTag(PHOTO_ALERT_BANNER_TAG).assertExists()
        compose.onNodeWithTag(PHOTO_ALERT_OPEN_TAG).assertHasClickAction()
        compose.runOnIdle { assertThat(sut.acknowledged).containsExactly(listOf("flame:7")) }
    }

    @Test
    fun `en appel rien ne parait et rien ne s'accuse`() {
        val sut = pending()

        show(sut, context = free.copy(callLive = true))

        compose.onNodeWithTag(PHOTO_ALERT_BANNER_TAG).assertDoesNotExist()
        compose.runOnIdle { assertThat(sut.acknowledged).isEmpty() }
    }

    @Test
    fun `l'invitation d'un autre compte ne parait pas`() {
        val sut = pending()

        show(sut, userId = "u2")

        compose.onNodeWithTag(PHOTO_ALERT_BANNER_TAG).assertDoesNotExist()
    }

    @Test
    fun `la croix vaut plus tard et libere la file`() {
        val sut = pending()
        show(sut)

        compose.onNodeWithTag(PHOTO_ALERT_LATER_TAG).performClick()

        compose.waitUntil(5_000) { sut.invitations.pending.value == null }
        compose.onNodeWithTag(PHOTO_ALERT_BANNER_TAG).assertDoesNotExist()
    }

    @Test
    fun `voir ouvre la feuille qui propose immortaliser plus tard et ne plus me proposer`() {
        val sut = pending()
        show(sut)

        openSheet()

        compose.onNodeWithTag(PHOTO_ALERT_SHEET_TAG).assertExists()
        compose.onNodeWithTag(PHOTO_ALERT_START_TAG).assertHasClickAction()
        compose.onNodeWithTag(PHOTO_ALERT_SHEET_LATER_TAG).assertHasClickAction()
        compose.onNodeWithTag(PHOTO_ALERT_NEVER_TAG).assertHasClickAction()
        compose.onNodeWithTag(PHOTO_ALERT_RESUME_TAG).assertDoesNotExist()
        compose.onNodeWithTag(PHOTO_ALERT_BANNER_TAG).assertDoesNotExist()
        assertThat(context.getString(R.string.game_photo_alert_start)).isNotEmpty()
    }

    @Test
    fun `ne plus me proposer ouvre les reglages et libere la file`() {
        val sut = pending()
        var settings = 0
        show(sut, onOpenSettings = { settings++ })

        openSheet()
        compose.onNodeWithTag(PHOTO_ALERT_NEVER_TAG).performSemanticsAction(SemanticsActions.OnClick)

        compose.waitUntil(5_000) { settings == 1 && sut.invitations.pending.value == null }
    }
}
