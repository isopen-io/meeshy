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
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.core.app.ActivityOptionsCompat
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import coil.Coil
import coil.ImageLoader
import coil.memory.MemoryCache
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.sdk.friend.ComposerFriendsSource
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.avatar.AvatarCircleLevels
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.relation.AvatarCircleStore
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.R as UiR
import me.meeshy.ui.component.avatar.LocalAvatarCircleStore
import me.meeshy.ui.component.composer.LocalComposerFriends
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
 * La recherche de l'onglet Contact (#26246, iOS `ComposerPanelSearchTests`) : le champ paraît au-dessus des puces quand le panneau
 * dépasse sa hauteur d'ouverture, s'ajoute à la puce choisie, et garde la frappe pendant que le clavier réduit le panneau.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class ComposerContactSearchComposeTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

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

    private fun string(id: Int, vararg args: Any): String = RuntimeEnvironment.getApplication().getString(id, *args)

    private val registry = object : ActivityResultRegistryOwner {
        override val activityResultRegistry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                launched += input
                if (input == Manifest.permission.READ_CONTACTS) dispatchResult(requestCode, false)
            }
        }
    }

    private val friends = object : ComposerFriendsSource {
        override val offered = true
        override suspend fun cached() = listOf(
            FriendRequestUser(id = "awa", username = "awa_d", displayName = "Awa Diop"),
            FriendRequestUser(id = "leo", username = "leo_m", displayName = "Léo Martin"),
        )
        override suspend fun refresh() = NetworkResult.Success(cached())
    }

    private val circles = object : AvatarCircleStore {
        override val levels = MutableStateFlow(AvatarCircleLevels(mapOf("awa" to RelationLevel.CLOSE)))
    }

    private fun openPanel(granted: Boolean) {
        ShadowContentResolver.registerProviderInternal(ContactsContract.AUTHORITY, book)
        if (granted) shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.READ_CONTACTS)
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalReduceMotion provides true, LocalActivityResultRegistryOwner provides registry, LocalComposerFriends provides friends, LocalAvatarCircleStore provides circles) {
                    Box(Modifier.fillMaxSize().imePadding(), contentAlignment = Alignment.BottomCenter) {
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

    private fun handle() = compose.onNodeWithContentDescription(string(R.string.composer_panel_handle_label))
    private fun label(id: Int) = compose.onNodeWithContentDescription(string(id))
    private fun field() = compose.onNodeWithContentDescription(string(R.string.composer_contacts_search))
    private fun chip(title: String) = compose.onNode(hasContentDescription(title) and hasClickAction() and isTab.not())

    private fun drag(byDp: Int) {
        handle().performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, byDp.dp.toPx() / 10), delayMillis = 16) }
            up()
        }
        compose.waitForIdle()
    }

    /** Le clavier du système, tel que la fenêtre le dit : sa hauteur, ou rien. */
    private fun keyboard(heightDp: Int) {
        compose.runOnUiThread {
            val insets = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, heightDp))
                .setVisible(WindowInsetsCompat.Type.ime(), heightDp > 0)
                .build()
            ViewCompat.dispatchApplyWindowInsets(compose.activity.window.decorView, insets)
        }
        compose.waitForIdle()
    }

    private fun openContacts(granted: Boolean = false) {
        openPanel(granted)
        openTab(TAB)
        waitFor { shown("Awa Diop") }
    }

    /** Une réponse venue d'un autre fil passe par la boucle principale, que `waitUntil` seul ne fait pas tourner ici. */
    private fun waitFor(condition: () -> Boolean) = compose.waitUntil(5_000) { compose.waitForIdle(); condition() }

    @Test
    fun `à l'ouverture, les puces seules, puis agrandi le champ paraît au-dessus d'elles et la liste reste sous elles`() {
        openContacts()
        field().assertDoesNotExist()
        val before = compose.onNodeWithText("Awa Diop").getUnclippedBoundsInRoot()
        val chipBefore = chip(FRIENDS).getUnclippedBoundsInRoot()
        val handleBefore = handle().getUnclippedBoundsInRoot()

        drag(-120)
        val shownField = field().assertIsDisplayed().getUnclippedBoundsInRoot()
        val chipAfter = chip(FRIENDS).getUnclippedBoundsInRoot()
        assertThat(shownField.top.value).isLessThan(chipAfter.top.value)
        val grown = handleBefore.top - handle().getUnclippedBoundsInRoot().top
        assertThat((grown - (chipBefore.top - chipAfter.top)).value).isAtLeast(56f)
        assertThat((chipAfter.top - shownField.bottom).value).isAtLeast(0f)
        val after = compose.onNodeWithText("Awa Diop").getUnclippedBoundsInRoot()
        assertThat((after.top - chipAfter.top).value).isWithin(1f).of((before.top - chipBefore.top).value)

        drag(120)
        field().assertDoesNotExist()
    }

    @Test
    fun `un texte écrit garde le champ même quand on réduit le panneau, et s'ajoute au cercle choisi`() {
        openContacts()
        drag(-120)
        field().performTextInput("leo")
        compose.waitForIdle()
        compose.onNodeWithText("Léo Martin").assertIsDisplayed()
        assertThat(shown("Awa Diop")).isFalse()

        chip(string(me.meeshy.ui.R.string.circles_level_close)).performClick()
        compose.waitForIdle()
        compose.onNodeWithText(string(R.string.composer_panel_search_empty_in_filter, string(me.meeshy.ui.R.string.circles_level_close))).assertExists()
        drag(120)
        field().assertIsDisplayed().assertTextContains("leo")

        compose.onNodeWithText(string(R.string.composer_panel_search_everywhere)).performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Léo Martin").assertIsDisplayed()
        field().assertTextContains("leo")
    }

    @Test
    fun `cherché partout, aucune puce n'est allumée, et toucher celle d'avant la rallume avec le même texte, autant de fois qu'on veut`() {
        openContacts()
        val close = string(me.meeshy.ui.R.string.circles_level_close)
        val elsewhere = string(R.string.composer_panel_search_empty_in_filter, close)
        drag(-120)
        field().performTextInput("leo")
        chip(close).performClick()
        repeat(2) {
            waitFor { shown(elsewhere) }
            compose.onNodeWithText(string(R.string.composer_panel_search_everywhere)).performScrollTo().performClick()
            compose.waitForIdle()
            compose.onNodeWithText("Léo Martin").assertIsDisplayed()
            chip(close).assertIsNotSelected()
            chip(FRIENDS).assertIsNotSelected()
            chip(close).performClick()
            compose.waitForIdle()
            chip(close).assertIsSelected()
            field().assertTextContains("leo")
        }
        compose.onNodeWithText(string(R.string.composer_panel_search_everywhere)).performScrollTo().performClick()
        compose.waitForIdle()
        field().performTextClearance()
        compose.waitForIdle()
        chip(close).assertIsSelected()
    }

    @Test
    fun `touché, le champ garde la frappe pendant que le clavier réduit le panneau`() {
        openContacts()
        drag(-120)
        field().performClick()
        compose.waitForIdle()
        field().assertIsFocused()

        fun panelHeight() = (label(UiR.string.composer_add_panel_label).getUnclippedBoundsInRoot().bottom - handle().getUnclippedBoundsInRoot().top).value
        val grown = panelHeight()
        keyboard(560)
        assertThat(panelHeight()).isLessThan(grown - 100f)
        field().assertIsDisplayed().assertIsFocused()
        field().performTextInput("awa")
        compose.waitForIdle()
        field().assertIsFocused().assertTextContains("awa")
        compose.onNodeWithText("Awa Diop").assertExists()
    }

    @Test
    fun `chercher lit le carnet déjà ouvert, et rien nulle part propose d'effacer`() {
        openContacts(granted = true)
        assertThat(book.listed).isEqualTo(0)
        drag(-120)
        field().performTextInput("zoe")
        waitFor { shown(string(R.string.composer_panel_search_everywhere)) }
        field().performTextInput(" inconnue")
        compose.waitForIdle()
        compose.onNodeWithText(string(R.string.composer_panel_search_no_results)).assertExists()
        compose.onNodeWithText(string(R.string.common_clear_search)).performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Awa Diop").assertIsDisplayed()
    }

    @Test
    fun `chercher ne demande jamais l'accès au carnet`() {
        openContacts()
        drag(-120)
        field().performTextInput("zoe")
        compose.waitForIdle()
        assertThat(launched).isEmpty()
        assertThat(book.listed).isEqualTo(0)
    }

    @Test
    fun `toucher un ami joint sa carte et laisse le panneau ouvert`() {
        openContacts()
        compose.onNodeWithText("Awa Diop").performClick()
        waitFor { joined.isNotEmpty() }
        assertThat(joined.single().second).contains("awa_d")
        handle().assertIsDisplayed()
    }

    private val FRIENDS: String get() = string(R.string.composer_contacts_filter_friends)

    private companion object {
        const val PHOTO = "content://com.android.contacts/contacts/2/photo"
        val TAB = me.meeshy.ui.R.string.composer_attach_contact
        val NEIGHBOUR = me.meeshy.ui.R.string.poll_tile
        val DOOR = me.meeshy.ui.R.string.composer_drawer_door_contact
    }
}
