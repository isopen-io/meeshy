package me.meeshy.app.kernel

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.kept.KernelKeptAuthor
import me.meeshy.core.kernel.kept.KernelKeptCaption
import me.meeshy.core.kernel.kept.KernelKeptMessage
import me.meeshy.core.kernel.kept.KernelKeptOrigin
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.core.kernel.kept.KernelKeptPoll
import me.meeshy.core.kernel.kept.KernelKeptQuote
import me.meeshy.core.kernel.kept.KernelKeptText
import me.meeshy.core.kernel.kept.KernelKeptTranslation
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelKeptEntry
import me.meeshy.core.kernel.vault.KernelKeptOpening
import me.meeshy.core.kernel.vault.KernelKeptState
import me.meeshy.core.kernel.vault.KernelKeptSummary
import me.meeshy.core.kernel.vault.KernelLibraryState
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** #26055, #26081 — « Conversations » : les messages gardés, rangés par conversation, et leur lecture sans la conversation. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-w411dp-h891dp")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class KernelKeptConversationsTest {

    @get:Rule val compose = createComposeRule()

    private val deleted = mutableListOf<String>()
    private val read = mutableListOf<String>()

    private fun entry(id: String, summary: KernelKeptSummary) = KernelKeptEntry(id, KEPT_AT, summary, "client-$id")

    private fun summary(author: String, excerpt: String?, conversation: String, title: String?, type: String = "text") =
        KernelKeptSummary.Message(author, KEPT_AT, type, excerpt, pieceCount = 0, conversationId = conversation, conversationTitle = title)

    private val hello = entry("m1", summary("Awa", "Un matin", "c1", "Famille"))
    private val voice = entry("m2", summary("Bo", null, "c2", null, type = "audio"))
    private val newer = entry("m3", KernelKeptSummary.Newer)

    private fun home(
        vararg entries: KernelKeptEntry,
        opening: KernelKeptOpening = KernelKeptOpening.Unreadable,
        pick: KernelPick? = null,
        judges: Boolean = false,
    ) {
        val live = KernelLiveBookmarks(NoBookmarks) { KEPT_AT }
        val facts = KernelHomeFacts(
            library = KernelLibraryState(), readable = KernelCategory.entries.toSet(), recentFolders = emptyList(), decodeKey = "",
            folderCode = KernelFolderFacts(lockInfo = NO_FAILURE, statusReads = 1), isWorking = false, kept = KernelHomeKept(KernelKeptState(entries.toList(), isComplete = true, judgesDeposits = judges), live),
        )
        val kept = KernelKeptActions(
            delete = { deleted += it.id },
            open = {
                read += it.id
                opening
            },
        )
        val actions = KernelHomeActions(
            decodeEverything = {}, read = { _, _ -> null }, unlockCategory = { _, _ -> null }, delete = {}, categoryEntered = {}, categoryLeft = {},
            openSettings = {}, exit = {}, kept = kept, openLink = {},
        )
        screen { KernelHome(facts, remember { KernelThumbnails() }, actions, pick) }
        compose.onAllNodes(hasContentDescription("Conversations") and hasClickAction()).onFirst().performScrollTo().performClick()
        compose.waitForIdle()
    }

    private fun screen(content: @androidx.compose.runtime.Composable () -> Unit) = compose.setContent {
        CompositionLocalProvider(LocalReduceMotion provides true) { MeeshyTheme { content() } }
    }

    private fun shows(text: String) = compose.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    private fun message(messageType: String = "text", change: KernelKeptMessage.() -> KernelKeptMessage) = KernelKeptMessage(
        keptAt = "2026-12-24T10:00:00.000Z", sentAt = "2026-12-22T09:30:00.000Z", messageType = messageType,
        author = KernelKeptAuthor("Awa"), ref = KernelKeptOrigin("c1", "m1", wasE2EE = false),
    ).change()

    private fun open(message: KernelKeptMessage, languages: List<String> = emptyList()) =
        screen { KernelKeptMessageView(message, languages, isDeposit = false, read = { _, _ -> KernelKeptBytes.Failed }, onOpen = { read += it.name.orEmpty() }) }

    @Test
    fun `kept messages are grouped by conversation, what cannot be placed comes last`() {
        home(hello, voice, newer)

        assertThat(shows("Un matin")).isTrue()
        listOf("Famille", "Conversation", "Other").forEach { assertThat(compose.onAllNodesWithText(it, ignoreCase = true).fetchSemanticsNodes()).isNotEmpty() }
        assertThat(shows("Update Meeshy to read it")).isTrue()
    }

    @Test
    fun `a message opens, and one that cannot be read says so`() {
        home(hello)
        compose.onAllNodes(hasText("Awa") and hasClickAction()).onFirst().performClick()

        compose.waitUntil { shows("Unreadable message") }
        assertThat(read).containsExactly("m1")
    }

    @Test
    fun `the reader asks before deleting, then closes`() {
        home(hello)
        compose.onAllNodes(hasText("Awa") and hasClickAction()).onFirst().performClick()
        compose.waitUntil { shows("Unreadable message") }

        compose.onNodeWithContentDescription("Remove from Kernel").performClick()
        compose.waitForIdle()
        assertThat(deleted).isEmpty()
        compose.onNodeWithText("Remove from Kernel").performClick()
        compose.waitForIdle()

        assertThat(deleted).containsExactly("m1")
        assertThat(shows("Unreadable message")).isFalse()
    }

    @Test
    fun `a message of a newer version does not open`() {
        home(newer)

        assertThat(compose.onAllNodes(hasText("Update Meeshy to read it") and hasClickAction()).fetchSemanticsNodes()).isEmpty()
    }

    /** Un message gardé sans code, que la clé d'ajout tenue ici n'ouvre pas. */
    private val sealed = KernelKeptEntry("m4", KEPT_AT, KernelKeptSummary.Unreadable, "client-m4", isDeposit = true)

    private fun offersDeletion() = compose.onAllNodes(
        SemanticsMatcher("offers Remove from Kernel") { node -> node.config.getOrNull(SemanticsActions.CustomActions).orEmpty().any { it.label == "Remove from Kernel" } },
    ).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun `an unreadable message kept without the code is not offered for deletion by a device that could not judge it`() {
        home(sealed)

        assertThat(shows("Unreadable message")).isTrue()
        assertThat(offersDeletion()).isFalse()
    }

    @Test
    fun `an unreadable message kept without the code is deleted from a device that could judge it`() {
        home(sealed, judges = true)

        assertThat(offersDeletion()).isTrue()
    }

    @Test
    fun `no message kept says how to keep one`() {
        home()

        assertThat(shows("Touch and hold a message to keep it here")).isTrue()
    }

    @Test
    fun `a translated message reads in the reader's language, the original one tap away`() {
        open(message { copy(text = KernelKeptText("Bonjour", "fr", listOf(KernelKeptTranslation("en", "Hello")))) }, languages = listOf("en"))

        assertThat(shows("Hello")).isTrue()
        assertThat(shows("Bonjour")).isFalse()
        compose.onNodeWithText("Show original").performClick()
        compose.waitForIdle()
        assertThat(shows("Bonjour")).isTrue()
    }

    @Test
    fun `a poll, a withheld quote and a file are read without the conversation`() {
        open(
            message("poll") {
                copy(
                    quote = KernelKeptQuote(KernelKeptQuote.MESSAGE, withheld = true),
                    pieces = listOf(KernelKeptPiece(KernelKeptPiece.ORIGINAL, 0, 12, "application/pdf", name = "menu.pdf")),
                    poll = KernelKeptPoll("On mange ?", listOf(KernelKeptPoll.Option("Oui", 3, mine = true), KernelKeptPoll.Option("Non", 1, mine = false)), "2026-12-23T10:00:00.000Z"),
                )
            },
        )

        listOf("Quoted message not kept", "On mange ?", "Oui", "menu.pdf").forEach { assertThat(shows(it)).isTrue() }
        compose.onAllNodes(hasText("menu.pdf") and hasClickAction()).onFirst().performClick()
        assertThat(read).containsExactly("menu.pdf")
    }

    @Test
    fun `the text read above a translated voice is in the language it speaks`() {
        val transcript = KernelKeptCaption("Bonjour", "fr", listOf(KernelKeptTranslation("en", "Hello"), KernelKeptTranslation("es", "Hola")))
        val original = KernelKeptPiece(KernelKeptPiece.ORIGINAL, 0, 10, "audio/mp4", transcript = transcript)
        val english = KernelKeptPiece(KernelKeptPiece.TRANSLATED_AUDIO, 10, 10, "audio/mp4", of = 0, language = "en")

        val dubbed = KernelKeptVoice.served(listOf(original, english), 0, listOf("es", "en"))
        assertThat(dubbed.track).isEqualTo(english)
        assertThat(dubbed.text).isEqualTo("Hello")

        val plain = KernelKeptVoice.served(listOf(original), 0, emptyList())
        assertThat(plain.text).isEqualTo("Bonjour")
        assertThat(plain.isTranslated).isFalse()
    }

    @Test
    fun `a translated voice without its own words, or in a language the reader does not read, gives way to the original`() {
        val english = KernelKeptPiece(KernelKeptPiece.TRANSLATED_AUDIO, 10, 10, "audio/mp4", of = 0, language = "en")
        val wordless = KernelKeptPiece(KernelKeptPiece.ORIGINAL, 0, 10, "audio/mp4", transcript = KernelKeptCaption("Bonjour", "fr"))
        val worded = wordless.copy(transcript = KernelKeptCaption("Bonjour", "fr", listOf(KernelKeptTranslation("en", "Hello"))))

        listOf(wordless to listOf("en"), worded to listOf("fr", "en"), worded to emptyList()).forEach { (original, languages) ->
            val served = KernelKeptVoice.served(listOf(original, english), 0, languages)
            assertThat(served.track).isEqualTo(original)
            assertThat(served.text).isEqualTo("Bonjour")
            assertThat(served.isTranslated).isFalse()
        }
    }

    private object NoBookmarks : KernelBookmarkSource {
        override suspend fun read(target: me.meeshy.core.kernel.kept.KernelKeptLink.Target) = error("aucun signet ici")

        override suspend fun image(address: String): android.graphics.Bitmap? = null
    }

    private companion object {
        const val KEPT_AT = 1_798_106_400_000L
    }
}
