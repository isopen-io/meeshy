package me.meeshy.app.calls

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.sdk.model.call.CallHistoryPeer
import me.meeshy.sdk.model.call.CallRecord
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #22292 — le journal d'appels Android a la géométrie et le champ de recherche d'iOS `CallsTab` / `CallJournalRow` :
 * la rangée garde 20 dp de chaque côté (`padding(.horizontal, xl)`), un filet la sépare de la suivante à 70 dp du bord
 * (`Divider().padding(.leading, 70)`), et la recherche est le champ des écrans Personnes (`ContactsSearchField`), dont la
 * croix se lit « Effacer la recherche ».
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w360dp-h740dp-xxhdpi")
class CallJournalIsoIosTest {
    @get:Rule val rule = createComposeRule()

    private val width = 360.dp

    private fun record(callId: String) = CallRecord(
        callId = callId,
        conversationId = "c-$callId",
        conversationType = "direct",
        mode = "p2p",
        status = "ended",
        direction = "incoming",
        isVideo = false,
        startedAt = "2026-07-01T10:00:00Z",
        durationSec = 30,
        peer = CallHistoryPeer(userId = "u-$callId", username = "awa", displayName = "Awa"),
    )

    @Test
    fun `le bouton Rappeler garde vingt dp du bord de fin, comme iOS`() {
        rule.setContent {
            MeeshyTheme(darkTheme = false) {
                Box(Modifier.requiredWidth(width)) {
                    CallHistoryRow(record = record("a"), onOpen = {}, onRedial = {}, onHide = {})
                }
            }
        }

        val redial = rule.onNodeWithContentDescription("Call back", useUnmergedTree = true).getBoundsInRoot()

        assertThat(width.value - redial.right.value).isAtLeast(20f)
    }

    @Test
    fun `un filet sous chaque rangee commence a soixante-dix dp du bord, comme iOS`() {
        rule.setContent {
            MeeshyTheme(darkTheme = false) {
                Column(Modifier.requiredWidth(width)) {
                    CallHistoryRow(record = record("a"), onOpen = {}, onRedial = {}, onHide = {})
                    CallHistoryRow(record = record("b"), onOpen = {}, onRedial = {}, onHide = {})
                }
            }
        }

        val separators = rule.onAllNodesWithTag(CALL_JOURNAL_SEPARATOR_TAG, useUnmergedTree = true).fetchSemanticsNodes()

        assertThat(separators).hasSize(2)
        separators.forEach { node ->
            assertThat(with(rule.density) { node.boundsInRoot.left.toDp() }.value).isWithin(0.5f).of(70f)
        }
    }

    @Test
    fun `la croix de la recherche se lit Effacer la recherche et vide le champ`() {
        var query = "awa"
        rule.setContent {
            MeeshyTheme(darkTheme = false) {
                CallHistorySearchField(query = query, onChange = { query = it })
            }
        }

        rule.onNodeWithContentDescription("Clear search").performClick()

        assertThat(query).isEmpty()
    }

    @Test
    fun `le champ de recherche du journal est celui des ecrans Personnes, et l'etat sans resultat porte la loupe`() {
        val source = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "src/main/kotlin/me/meeshy/app/calls") }
            .first { File(it, "CallHistoryControls.kt").isFile }
        val controls = File(source, "CallHistoryControls.kt").readText()
        val tab = File(source, "CallsTab.kt").readText()

        assertThat(controls).contains("PeopleSearchField(")
        assertThat(controls).doesNotContain("OutlinedTextField(")
        assertThat(tab).contains("icon = MeeshyIcons.Search")
    }
}
