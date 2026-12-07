package me.meeshy.app.contacts

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performSemanticsAction
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.friend.FriendPreviewAction
import me.meeshy.sdk.model.relation.SharedLocationEntry
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * L'aperçu d'un ami au long press (vue Amis v2, B1–B2) : son menu ne porte que les gestes qui existent.
 *
 * Ses actions se touchent par leur action d'accessibilité : sous Robolectric, un toucher injecté dans la fenêtre d'une
 * `ModalBottomSheet` n'atteint pas ses enfants (même règle que `PermissionRationaleSheetTouchTest`).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FriendPreviewHostTest {

    @get:Rule
    val compose = createComposeRule()

    private fun text(id: Int): String = RuntimeEnvironment.getApplication().getString(id)

    private val friend = FriendRequestUser(id = "u1", username = "alice", displayName = "Alice Cooper")

    private fun viewModel(positions: Map<String, SharedLocationEntry> = emptyMap()) = FriendPreviewViewModel(
        FriendPreviewSources(
            positions = MutableStateFlow(positions),
            myPosition = { null },
            coarseNames = { null },
            links = { null },
            config = { null },
            block = {},
            blockFailures = emptyFlow(),
        ),
    )

    private fun entry() = SharedLocationEntry(
        latitude = 48.8566,
        longitude = 2.3522,
        precision = SharedLocationPrecision.EXACT,
        radiusMeters = 0.0,
        circle = null,
        updatedAtMillis = System.currentTimeMillis() - 60_000L,
        deadlineMillis = System.currentTimeMillis() + 3_600_000L,
        motion = null,
    )

    private fun action(action: FriendPreviewAction) = compose.onNodeWithTag("$FriendPreviewActionTestTag-${action.name}")

    @Test
    fun `sans position partagee ni geste d'appel, le menu tait l'itineraire, l'appel et le cercle`() {
        compose.setContent {
            MeeshyTheme {
                FriendPreviewHost(
                    friend = friend,
                    gestures = FriendPreviewGestures(onOpenProfile = {}, onWrite = {}, onRename = {}),
                    onDismiss = {},
                    viewModel = viewModel(),
                )
            }
        }

        action(FriendPreviewAction.PROFILE).assertExists()
        action(FriendPreviewAction.WRITE).assertExists()
        action(FriendPreviewAction.RENAME).assertExists()
        action(FriendPreviewAction.BLOCK).assertExists()
        action(FriendPreviewAction.DIRECTIONS).assertDoesNotExist()
        action(FriendPreviewAction.CALL).assertDoesNotExist()
        action(FriendPreviewAction.CIRCLE).assertDoesNotExist()
        compose.onNodeWithTag(FriendPreviewMapTestTag).assertDoesNotExist()
    }

    @Test
    fun `sans batterie ni ecoute servies, l'apercu ne pose aucune de leurs pastilles`() {
        compose.setContent {
            MeeshyTheme {
                FriendPreviewHost(friend = friend, gestures = FriendPreviewGestures(), onDismiss = {}, viewModel = viewModel())
            }
        }

        compose.onNodeWithTag(FriendPreviewTestTag).assertExists()
        compose.onNodeWithTag(FriendPreviewBatteryTestTag, useUnmergedTree = true).assertDoesNotExist()
        compose.onNodeWithTag(FriendPreviewListeningTestTag, useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun `sa position partagee pose la mini-carte et l'itineraire`() {
        compose.setContent {
            MeeshyTheme {
                FriendPreviewHost(friend = friend, gestures = FriendPreviewGestures(), onDismiss = {}, viewModel = viewModel(mapOf("u1" to entry())))
            }
        }

        compose.onNodeWithTag(FriendPreviewMapTestTag).assertExists()
        action(FriendPreviewAction.DIRECTIONS).assertExists()
    }

    @Test
    fun `renommer, au menu de l'apercu, referme l'apercu puis renomme`() {
        var renamed: String? = null
        var dismissed = 0
        compose.setContent {
            MeeshyTheme {
                FriendPreviewHost(
                    friend = friend,
                    gestures = FriendPreviewGestures(onRename = { renamed = it }),
                    onDismiss = { dismissed++ },
                    viewModel = viewModel(),
                )
            }
        }

        compose.onNodeWithText(text(R.string.contacts_rename_action)).performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()

        assertThat(dismissed).isEqualTo(1)
        assertThat(renamed).isEqualTo("u1")
    }

    @Test
    fun `bloquer demande d'abord confirmation`() {
        compose.setContent {
            MeeshyTheme {
                FriendPreviewHost(friend = friend, gestures = FriendPreviewGestures(), onDismiss = {}, viewModel = viewModel())
            }
        }

        action(FriendPreviewAction.BLOCK).performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()

        compose.onNodeWithText(text(R.string.contacts_block_confirm_title)).assertExists()
    }
}
