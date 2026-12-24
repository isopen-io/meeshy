package me.meeshy.app.chat

import android.Manifest
import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.graphics.Bitmap
import android.net.Uri
import android.provider.ContactsContract
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.provider.ContactsContract.Contacts
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.core.app.ActivityOptionsCompat
import coil.Coil
import coil.ImageLoader
import coil.memory.MemoryCache
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowContentResolver

/**
 * L'onglet Contact montre le carnet lui-même (#24440, iOS `ComposerContactsPage`) : l'accès ne se demande qu'au bouton qui le
 * dit, le carnet n'est lu qu'une fois l'onglet montré, et un toucher joint la carte sans refermer le panneau.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class ComposerContactPageComposeTest {

    @get:Rule
    val compose = createComposeRule()

    /** Le carnet du système, réduit aux colonnes que l'app lit. */
    class AddressBook : ContentProvider() {
        var listed = 0
        override fun onCreate() = true
        override fun query(uri: Uri, projection: Array<out String>?, selection: String?, args: Array<out String>?, sort: String?): Cursor {
            val path = uri.path.orEmpty()
            return when {
                path.endsWith("/entities") -> MatrixCursor(arrayOf(Contacts.Entity.MIMETYPE, Phone.NUMBER, Phone.TYPE)).apply {
                    addRow(arrayOf<Any?>(Phone.CONTENT_ITEM_TYPE, "+33 6 11 22 33 44", Phone.TYPE_MOBILE))
                }
                path.startsWith("/data/phones") -> MatrixCursor(arrayOf(Phone.CONTACT_ID, Phone.NUMBER)).apply {
                    addRow(arrayOf<Any?>(1L, "+33 6 11 22 33 44"))
                }
                path.contains("/lookup/") -> MatrixCursor(arrayOf(Contacts.DISPLAY_NAME_PRIMARY)).apply { addRow(arrayOf<Any?>("Zoé Petit")) }
                else -> MatrixCursor(arrayOf(Contacts._ID, Contacts.LOOKUP_KEY, Contacts.DISPLAY_NAME_PRIMARY, Contacts.PHOTO_THUMBNAIL_URI)).apply {
                    listed++
                    addRow(arrayOf<Any?>(1L, "z", "Zoé Petit", null))
                    addRow(arrayOf<Any?>(2L, "e", "Éric Blanc", PHOTO))
                    addRow(arrayOf<Any?>(3L, "n", null, null))
                }
            }
        }

        override fun getType(uri: Uri): String? = null
        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun delete(uri: Uri, selection: String?, args: Array<out String>?) = 0
        override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<out String>?) = 0
    }

    private val book = AddressBook()

    @After
    fun resetImages() = Coil.reset()

    private val joined = mutableListOf<Pair<String, String>>()
    private val launched = mutableListOf<Any?>()

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private val isTab = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)

    private fun string(id: Int): String = RuntimeEnvironment.getApplication().getString(id)

    private val registry = object : ActivityResultRegistryOwner {
        override val activityResultRegistry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                launched += input
                if (input == Manifest.permission.READ_CONTACTS) dispatchResult(requestCode, false)
            }
        }
    }

    private fun openPanel(granted: Boolean) {
        ShadowContentResolver.registerProviderInternal(ContactsContract.AUTHORITY, book)
        if (granted) shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.READ_CONTACTS)
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalReduceMotion provides true, LocalActivityResultRegistryOwner provides registry) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
                        ChatComposer(
                            draft = "", draftRevision = 0, canSend = false, isEditing = false,
                            affordances = everything, slowMode = SlowModeState.UNTHROTTLED, replyBanner = null,
                            clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                            onDraftChange = {}, onPickLanguage = {}, onSend = {}, onCancelEdit = {},
                            onCancelReply = {}, onRemoveClipboard = {},
                            onPickFile = { file, name, mime -> joined += name to "$mime ${file.readText()}" },
                            pollPage = { _, _ -> }, panelLink = ComposerPanelHostLink(),
                        )
                    }
                }
            }
        }
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
    }

    private fun openTab(id: Int) {
        compose.onNode(hasContentDescription(string(id)) and isTab).performClick()
        compose.waitForIdle()
    }

    private fun shown(text: String) = compose.onAllNodes(hasText(text)).fetchSemanticsNodes().isNotEmpty()

    /** Une réponse venue d'un autre fil passe par la boucle principale, que `waitUntil` seul ne fait pas tourner ici. */
    private fun waitFor(condition: () -> Boolean) = compose.waitUntil(5_000) { compose.waitForIdle(); condition() }

    @Test
    fun `avec l'accès, les fiches se montrent tout de suite, par ordre alphabétique, sans la fiche sans nom`() {
        openPanel(granted = true)
        openTab(TAB)
        waitFor { shown("Zoé Petit") }

        val eric = compose.onNodeWithText("Éric Blanc").assertIsDisplayed().getUnclippedBoundsInRoot()
        val zoe = compose.onNodeWithText("Zoé Petit").assertIsDisplayed().getUnclippedBoundsInRoot()
        assertThat(eric.top.value).isLessThan(zoe.top.value)
        compose.onNodeWithText("+33 6 11 22 33 44").assertIsDisplayed()
        compose.onNodeWithText(string(DOOR)).assertDoesNotExist()
    }

    @Test
    fun `la photo du carnet tient le cercle, une fiche sans photo montre ses initiales`() {
        val context = RuntimeEnvironment.getApplication()
        val images = ImageLoader.Builder(context).memoryCache { MemoryCache.Builder(context).maxSizeBytes(8 * 1024 * 1024).build() }.build()
        images.memoryCache?.set(MemoryCache.Key(PHOTO), MemoryCache.Value(Bitmap.createBitmap(512, 512, Bitmap.Config.ARGB_8888)))
        Coil.setImageLoader(images)
        openPanel(granted = true)
        openTab(TAB)
        waitFor { shown("Zoé Petit") }

        assertThat(compose.onAllNodes(hasText("ZP"), useUnmergedTree = true).fetchSemanticsNodes()).hasSize(1)
        assertThat(compose.onAllNodes(hasText("ÉB"), useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
    }

    @Test
    fun `toucher une fiche joint sa carte et laisse le panneau ouvert`() {
        openPanel(granted = true)
        openTab(TAB)
        waitFor { shown("Zoé Petit") }
        compose.onNodeWithText("Zoé Petit").performClick()
        waitFor { joined.isNotEmpty() }

        assertThat(joined).hasSize(1)
        assertThat(joined.single().second).contains("BEGIN:VCARD")
        assertThat(joined.single().second).contains("Zoé Petit")
        compose.onNodeWithContentDescription(string(R.string.composer_panel_handle_label)).assertIsDisplayed()
    }

    @Test
    fun `montée d'avance à côté d'un autre onglet, la page ne lit pas le carnet`() {
        openPanel(granted = true)
        openTab(NEIGHBOUR)
        assertThat(book.listed).isEqualTo(0)

        openTab(TAB)
        waitFor { book.listed == 1 }
    }

    @Test
    fun `sans accès, ouvrir l'onglet ne demande rien, le bouton demande, et le refus laisse le sélecteur du système`() {
        openPanel(granted = false)
        openTab(TAB)
        assertThat(launched).isEmpty()
        assertThat(book.listed).isEqualTo(0)
        compose.onNodeWithText(string(DOOR)).assertIsDisplayed()

        compose.onNodeWithText(string(R.string.composer_contacts_allow)).performClick()
        waitFor { launched.isNotEmpty() && shown(string(R.string.composer_contacts_refused)) }
        assertThat(launched).containsExactly(Manifest.permission.READ_CONTACTS)
        compose.onNodeWithText(string(R.string.composer_contacts_refused)).assertIsDisplayed()
        compose.onNodeWithText(string(R.string.composer_contacts_allow)).assertDoesNotExist()

        compose.onNodeWithText(string(DOOR)).performClick()
        waitFor { launched.size > 1 }
        assertThat(launched).hasSize(2)
    }

    private companion object {
        const val PHOTO = "content://com.android.contacts/contacts/2/photo"
        val TAB = me.meeshy.ui.R.string.composer_attach_contact
        val NEIGHBOUR = me.meeshy.ui.R.string.poll_tile
        val DOOR = me.meeshy.ui.R.string.composer_drawer_door_contact
    }
}
