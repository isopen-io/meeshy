package me.meeshy.app.chat

import android.os.Looper
import androidx.activity.ComponentActivity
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
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotFocused
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import java.time.Duration
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.sdk.location.InMemoryLocationSharingPreferencesStore
import me.meeshy.sdk.location.LiveLocationFixSource
import me.meeshy.sdk.location.PlaceGeocoder
import me.meeshy.sdk.model.LiveLocationFix
import me.meeshy.sdk.model.PlaceCoarseNames
import me.meeshy.sdk.model.SharedPlace
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.location.GeocodedAddress
import me.meeshy.sdk.model.location.LocationSearchPlan
import me.meeshy.sdk.model.location.LocationSearchResult
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * L'onglet Position du panneau d'ajout EST la carte (#24440) : aucun bouton à toucher avant de chercher ou de glisser. La
 * position n'est demandée qu'une fois l'onglet montré — la page voisine, montée d'avance, ne demande rien.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class ComposerPlacePageComposeTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private class Geocoder : PlaceGeocoder {
        var offline = false
        override suspend fun reverse(point: GeoPoint) = GeocodedAddress("Rue X, Paris", PlaceCoarseNames(locality = "Paris", country = "France"))
        override suspend fun search(query: String, near: GeoPoint?, limit: Int) =
            if (offline) throw java.io.IOException("hors connexion")
            else if (query == "gare") listOf(LocationSearchResult(GeoPoint(45.76, 4.83), "Gare de Lyon", "Lyon")) else emptyList()
    }

    private class Fixes : LiveLocationFixSource {
        var calls = 0
        override suspend fun currentFix(): LiveLocationFix { calls++; return LiveLocationFix(48.85661, 2.35222) }
        override fun updates(intervalMillis: Long): Flow<LiveLocationFix> = emptyFlow()
    }

    private val fixes = Fixes()
    private val places = Geocoder()
    private val picker = LocationPickerViewModel(places, fixes, InMemoryLocationSharingPreferencesStore())
    private val chosen = mutableListOf<SharedPlace>()

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private val isTab = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)

    private fun string(id: Int): String = RuntimeEnvironment.getApplication().getString(id)

    private fun grantLocation() = shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(
        android.Manifest.permission.ACCESS_FINE_LOCATION, android.Manifest.permission.ACCESS_COARSE_LOCATION,
    )

    private fun openPanel() {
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
                            pollPage = { _, _ -> },
                            placePage = { current, onDone ->
                                LocationPickerPage(
                                    accent = Color.Blue, current = current, settingsSheet = { _, _ -> },
                                    onSelect = { chosen += it; onDone() }, viewModel = picker,
                                )
                            },
                            panelLink = ComposerPanelHostLink(),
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

    private fun map() = compose.onNodeWithTag(PLACE_MAP_TAG)
    private fun confirm() = compose.onNodeWithText(string(R.string.common_confirm))

    /** Une réponse venue d'un autre fil passe par la boucle principale, que `waitUntil` seul ne fait pas tourner ici. */
    private fun waitFor(condition: () -> Boolean) = compose.waitUntil(5_000) { compose.waitForIdle(); condition() }

    private fun shown(text: String) = compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
    private fun field() = compose.onNodeWithContentDescription(string(R.string.location_search_placeholder))

    /** Le champ du panneau n'existe qu'une fois le panneau agrandi. */
    private fun enlarge() {
        compose.onNodeWithContentDescription(string(R.string.composer_panel_handle_label)).performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, -(150.dp.toPx() / 10)), delayMillis = 16) }
            up()
        }
        compose.waitForIdle()
    }

    private fun search(text: String) {
        field().performTextInput(text)
        compose.waitForIdle()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(LocationSearchPlan.SEARCH_DEBOUNCE_MS))
        compose.waitForIdle()
    }

    @Test
    fun `l'onglet Position montre la carte tout de suite, sans bouton intermédiaire, et le champ une fois agrandi`() {
        grantLocation()
        openPanel()
        openTab(TAB)

        field().assertDoesNotExist()
        assertThat(shown(string(R.string.location_search_placeholder))).isFalse()
        map().assertIsDisplayed()
        compose.onNodeWithText(string(DOOR)).assertDoesNotExist()
        compose.onNode(SemanticsMatcher.expectValue(SemanticsProperties.PaneTitle, string(R.string.location_title))).assertExists()
        enlarge()
        field().assertIsDisplayed()
    }

    @Test
    fun `montée d'avance à côté de Sondage, la carte ne demande pas la position, puis la demande une fois montrée`() {
        grantLocation()
        openPanel()
        openTab(POLL)
        map().assertExists()
        assertThat(fixes.calls).isEqualTo(0)

        openTab(TAB)
        waitFor { fixes.calls > 0 }
        compose.waitForIdle()
        assertThat(fixes.calls).isEqualTo(1)
    }

    @Test
    fun `sans accès, rien n'est demandé avant que l'onglet soit montré, puis l'explication paraît`() {
        openPanel()
        openTab(POLL)
        compose.onNodeWithText(string(WHY)).assertDoesNotExist()

        openTab(TAB)
        waitFor { compose.onAllNodesWithText(string(WHY)).fetchSemanticsNodes().isNotEmpty() }
        assertThat(fixes.calls).isEqualTo(0)
    }

    @Test
    fun `« Confirmer » remet le lieu une fois et referme le panneau`() {
        grantLocation()
        openPanel()
        openTab(TAB)
        waitFor { picker.state.value.address != null }

        confirm().performScrollTo().assertIsEnabled().performClick()
        compose.waitForIdle()

        assertThat(chosen.map { it.address }).containsExactly("Rue X, Paris")
        compose.onNodeWithContentDescription(string(R.string.composer_panel_handle_label)).assertDoesNotExist()
    }

    @Test
    fun `une recherche montre ses résultats à la place de la carte, et le résultat touché y ramène`() {
        grantLocation()
        openPanel()
        openTab(TAB)
        enlarge()
        search("gare")
        waitFor { picker.state.value.results.isNotEmpty() }
        compose.waitForIdle()

        map().assertDoesNotExist()
        compose.onNodeWithText("Gare de Lyon").assertIsDisplayed().performClick()
        compose.waitForIdle()

        map().assertIsDisplayed()
        assertThat(picker.state.value.name).isEqualTo("Gare de Lyon")
        field().assertTextContains("Gare de Lyon").assertIsNotFocused()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(LocationSearchPlan.SEARCH_DEBOUNCE_MS))
        compose.waitForIdle()
        map().assertIsDisplayed()
    }

    @Test
    fun `une recherche en panne se dit avec « Réessayer », la carte reste, et réessayer trouve le lieu`() {
        openPanel()
        openTab(TAB)
        enlarge()
        places.offline = true
        search("gare")
        waitFor { shown(string(R.string.chat_search_retry)) }
        compose.onNodeWithContentDescription(string(R.string.chat_search_failed)).assertIsDisplayed()
        map().assertIsDisplayed()
        assertThat(shown(string(R.string.composer_panel_search_no_results))).isFalse()

        places.offline = false
        compose.onNodeWithText(string(R.string.chat_search_retry)).performClick()
        waitFor { shown("Gare de Lyon") }
        assertThat(shown(string(R.string.chat_search_retry))).isFalse()
    }

    private fun pushUp(node: SemanticsNodeInteraction) {
        node.performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, -(150.dp.toPx() / 10)), delayMillis = 16) }
            up()
        }
        compose.waitForIdle()
    }

    @Test
    fun `tirée vers le haut, la carte glisse sous son pin et le panneau ne bouge pas, le lieu dessous agrandit le panneau`() {
        grantLocation()
        openPanel()
        openTab(TAB)
        waitFor { picker.state.value.address != null }
        val before = picker.state.value.selected

        pushUp(map())
        assertThat(picker.state.value.selected).isNotEqualTo(before)
        field().assertDoesNotExist()

        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(LocationSearchPlan.GEOCODE_DEBOUNCE_MS))
        waitFor { shown("Rue X, Paris") }
        pushUp(compose.onNodeWithText("Rue X, Paris"))
        field().assertIsDisplayed()
    }

    @Test
    fun `aucun lieu trouvé le dit et propose d'effacer, ce qui rend la carte`() {
        openPanel()
        openTab(TAB)
        enlarge()
        search("zzz")
        waitFor { shown(string(R.string.composer_panel_search_no_results)) }
        map().assertDoesNotExist()

        compose.onNodeWithText(string(R.string.common_clear_search)).performScrollTo().performClick()
        compose.waitForIdle()
        map().assertIsDisplayed()
        assertThat(picker.query.value).isEmpty()
    }

    private companion object {
        val TAB = me.meeshy.ui.R.string.composer_attach_location
        val POLL = me.meeshy.ui.R.string.poll_tile
        val DOOR = me.meeshy.ui.R.string.composer_drawer_door_location
        val WHY = me.meeshy.ui.R.string.media_permission_location_rationale_title
    }
}
