package me.meeshy.app.chat

import android.Manifest
import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.provider.MediaStore
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.ui.R as UiR
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** La rangée du titre du panneau d'ajout : Caméra à gauche, Sélectionner à droite, les photos juste dessous (#26178). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp")
class ComposerPanelTitleRowComposeTest {

    @get:Rule
    val compose = createComposeRule()

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private val isTab = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)

    private fun string(id: Int, vararg args: Any): String = RuntimeEnvironment.getApplication().getString(id, *args)

    /** Une photothèque de huit photos, lue par le vrai chemin de la Galerie. */
    class Library : ContentProvider() {
        override fun onCreate() = true
        override fun query(uri: Uri, projection: Array<String>?, selection: String?, args: Array<String>?, sort: String?): Cursor {
            val columns = projection.orEmpty()
            val cursor = MatrixCursor(columns)
            if (uri.path.orEmpty().contains("images")) {
                repeat(8) { row ->
                    cursor.addRow(columns.map { if (it == MediaStore.MediaColumns._ID || it == MediaStore.MediaColumns.DATE_ADDED) row + 1L else 100 })
                }
            }
            return cursor
        }
        override fun getType(uri: Uri): String? = null
        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun delete(uri: Uri, selection: String?, args: Array<String>?) = 0
        override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<String>?) = 0
    }

    private fun openPanel(photos: Boolean) {
        if (photos) {
            Robolectric.buildContentProvider(Library::class.java).create(MediaStore.AUTHORITY)
            shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(
                Manifest.permission.READ_MEDIA_IMAGES,
                Manifest.permission.READ_MEDIA_VIDEO,
            )
        }
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalReduceMotion provides true) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
                        ChatComposer(
                            draft = "", draftRevision = 0, canSend = false, isEditing = false,
                            affordances = everything, slowMode = SlowModeState.UNTHROTTLED, replyBanner = null,
                            clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                            onDraftChange = {}, onPickLanguage = {}, onSend = {}, onCancelEdit = {},
                            onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> },
                            pollPage = { _, onSent -> PollComposeProbe(onSent) }, panelLink = ComposerPanelHostLink(),
                        )
                    }
                }
            }
        }
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
    }

    private fun toFullScreen(tab: Int = UiR.string.composer_attach_contact) {
        compose.onNode(hasContentDescription(string(tab)) and isTab).performClick()
        compose.waitForIdle()
        compose.onNodeWithContentDescription(string(R.string.composer_panel_handle_label)).performTouchInput {
            down(center)
            repeat(20) { moveBy(Offset(0f, (-40).dp.toPx()), delayMillis = 16) }
            advanceEventTime(300)
            up()
        }
        compose.waitForIdle()
    }

    private fun camera() = compose.onNode(
        hasContentDescription(string(UiR.string.composer_attach_camera_tile)) and
            hasAnyAncestor(hasContentDescription(string(UiR.string.composer_add_panel_label))),
    )

    private fun select() = compose.onNodeWithText(string(R.string.composer_recent_select))

    private fun density() = compose.onNodeWithContentDescription(string(R.string.composer_gallery_moreImages))

    private fun waitForPhotos() = compose.waitUntil(5_000) {
        compose.onAllNodesWithText(string(R.string.composer_recent_select)).fetchSemanticsNodes().isNotEmpty()
    }

    @Test
    fun `Caméra et Sélectionner tiennent sur la même rangée, à gauche et à droite, et les photos commencent dessous`() {
        openPanel(photos = true)
        waitForPhotos()

        val left = camera().getUnclippedBoundsInRoot()
        val right = select().getUnclippedBoundsInRoot()
        assertThat((left.top + left.bottom).value / 2).isWithin(1f).of((right.top + right.bottom).value / 2)
        assertThat(left.right.value).isLessThan(right.left.value)
        assertThat(right.right.value).isGreaterThan(330f)
        val library = compose.onNodeWithContentDescription(string(R.string.composer_a11y_openFullLibrary)).getUnclippedBoundsInRoot()
        val chip = CHIP_INSET_DP
        assertThat((left.bottom - left.top).value).isAtLeast(48f)
        assertThat((right.bottom - right.top).value).isAtLeast(48f)
        assertThat(library.top.value - (left.bottom.value - chip)).isWithin(1f).of(8f)
        val bar = compose.onNodeWithTag(COMPOSER_PANEL_BAR_TAG, useUnmergedTree = true).getUnclippedBoundsInRoot()
        assertThat(left.top.value + chip - bar.bottom.value).isWithin(1f).of(8f)
    }

    @Test
    fun `la rangée garde toute sa cible, même là où les photos passent dessous`() {
        openPanel(photos = true)
        waitForPhotos()

        select().performTouchInput { click(Offset(centerX, bottom - 2.dp.toPx())) }
        compose.waitForIdle()

        compose.onNodeWithText(string(R.string.composer_recent_cancelSelection)).assertExists()
    }

    @Test
    fun `la densité des photos attend une sélection`() {
        openPanel(photos = true)
        waitForPhotos()
        density().assertDoesNotExist()

        select().performClick()
        compose.waitForIdle()

        density().assertExists()
    }

    @Test
    fun `Sélectionner ouvre toujours la sélection, et sa place se libère`() {
        openPanel(photos = true)
        waitForPhotos()

        select().performClick()
        compose.waitForIdle()

        compose.onNodeWithText(string(R.string.composer_recent_cancelSelection)).assertExists()
        select().assertDoesNotExist()
    }

    @Test
    fun `sans photo à choisir, Sélectionner n'est pas là`() {
        openPanel(photos = false)

        select().assertDoesNotExist()
        camera().assertExists()
    }

    @Test
    fun `en plein écran, le nom de l'onglet ne s'écrit qu'une fois, dans la poignée`() {
        openPanel(photos = false)
        toFullScreen()

        val name = string(UiR.string.composer_attach_contact)
        val written = compose.onAllNodes(hasText(name) and !isTab and !hasAnyAncestor(isTab), useUnmergedTree = true)
        assertThat(written.fetchSemanticsNodes()).isEmpty()
        assertThat(
            compose.onNodeWithContentDescription(string(R.string.composer_panel_handle_label)).fetchSemanticsNode()
                .config[SemanticsProperties.StateDescription],
        ).startsWith(name)
        compose.onNodeWithText(string(UiR.string.composer_drawer_door_contact)).assertExists()
    }

    @Test
    fun `en plein écran, le trait de la poignée garde sa marge sous le bord du panneau`() {
        openPanel(photos = false)
        toFullScreen()

        val bar = compose.onNodeWithTag(COMPOSER_PANEL_BAR_TAG, useUnmergedTree = true).getUnclippedBoundsInRoot()
        val plate = compose.onNodeWithTag(COMPOSER_PLATE_TAG, useUnmergedTree = true).getUnclippedBoundsInRoot()
        assertThat((bar.top - plate.top).value).isAtLeast(8f)
    }

    private companion object {
        /** Le blanc entre la cible de 48 dp d'une puce compacte et son dessin de 24 dp. */
        const val CHIP_INSET_DP = 12f
    }
}
