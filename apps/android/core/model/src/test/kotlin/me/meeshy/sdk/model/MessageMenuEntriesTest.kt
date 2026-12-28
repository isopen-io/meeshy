package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.MessageMenuEntries.Entry
import me.meeshy.sdk.model.MessageMenuEntries.Facts
import me.meeshy.sdk.model.MessageMenuEntries.Piece
import me.meeshy.sdk.model.MessageMenuEntries.ShareTarget
import org.junit.Test

/** Les entrées iOS du menu d'un message (#13778, #13779) : conditions d'apparition, comme `MessageActionResolver`. */
class MessageMenuEntriesTest {

    private val now = 1_792_494_000_000L
    private val linkText = "Regarde https://meeshy.me/a?b=1 vite"

    private fun linkFacts(exits: MessageExitOffer = MessageExitOffer.Unrestricted) = Facts(
        hasText = true,
        link = MessageMenuEntries.firstLink(linkText),
        kindActions = MessageActionPolicy.kindActionsOf(MessageContentKind.Subject(id = "m1", content = linkText), now),
        exits = exits,
    )

    private val blurredExit = MessageExitOffer(ContentExitLaw.Ordinary, holdsBlur = true, isEncrypted = false)

    @Test
    fun `a link message offers to open and copy its first link, read on the shared law`() {
        assertThat(MessageMenuEntries.firstLink(linkText)).isEqualTo("https://meeshy.me/a?b=1")
        assertThat(MessageMenuEntries.offers(linkFacts())).containsAtLeast(Entry.OPEN_LINK, Entry.COPY_LINK)
    }

    @Test
    fun `a plain text has no link entry, and a link entry needs a link to act on`() {
        val text = Facts(hasText = true, kindActions = MessageActionPolicy.kindActionsOf(MessageContentKind.Subject(id = "m1", content = "Salut"), now))
        assertThat(MessageMenuEntries.offers(text)).containsNoneOf(Entry.OPEN_LINK, Entry.COPY_LINK)
        assertThat(MessageMenuEntries.offers(linkFacts().copy(link = null))).containsNoneOf(Entry.OPEN_LINK, Entry.COPY_LINK)
    }

    @Test
    fun `the shared law withholds the copy of a link that may not leave, and keeps opening it`() {
        val kinds = MessageActionPolicy.kindActionsOf(
            MessageContentKind.Subject(id = "m1", content = linkText, ephemeralDuration = 30.0),
            now,
        )
        assertThat(kinds).containsExactly(MessageActionPolicy.Action.OPEN_LINK)
    }

    @Test
    fun `a blurred, view-once, sealed or gone message offers no content entry`() {
        listOf(
            linkFacts().copy(isBlurred = true, exits = blurredExit),
            linkFacts().copy(isViewOnce = true),
            linkFacts().copy(isSealed = true),
            linkFacts().copy(isGone = true),
        ).forEach { facts ->
            assertThat(MessageMenuEntries.offers(facts))
                .containsNoneOf(Entry.OPEN_LINK, Entry.COPY_LINK, Entry.TRANSLATE, Entry.SHARE, Entry.SAVE_MEDIA, Entry.TRANSCRIPTION)
        }
    }

    @Test
    fun `reactions are offered on any live message, never on a gone or view-once one`() {
        assertThat(MessageMenuEntries.offers(Facts())).contains(Entry.REACTIONS)
        assertThat(MessageMenuEntries.offers(Facts(isBlurred = true))).contains(Entry.REACTIONS)
        assertThat(MessageMenuEntries.offers(Facts(isGone = true))).doesNotContain(Entry.REACTIONS)
        assertThat(MessageMenuEntries.offers(Facts(isViewOnce = true))).doesNotContain(Entry.REACTIONS)
        assertThat(MessageMenuEntries.offers(Facts(isLive = false))).doesNotContain(Entry.REACTIONS)
    }

    @Test
    fun `the thread opens only on a live thread`() {
        assertThat(MessageMenuEntries.offers(Facts(hasThread = true))).contains(Entry.THREAD)
        assertThat(MessageMenuEntries.offers(Facts(hasThread = false))).doesNotContain(Entry.THREAD)
        assertThat(MessageMenuEntries.offers(Facts(hasThread = true, isViewOnce = true))).doesNotContain(Entry.THREAD)
    }

    @Test
    fun `translate is offered on a live text or voice, and opens the one sheet`() {
        assertThat(MessageMenuEntries.offers(Facts(hasText = true))).contains(Entry.TRANSLATE)
        assertThat(MessageMenuEntries.offers(Facts(pieces = listOf(Piece.AUDIO)))).contains(Entry.TRANSLATE)
        assertThat(MessageMenuEntries.offers(Facts(hasText = false))).doesNotContain(Entry.TRANSLATE)
        assertThat(MessageMenuEntries.offers(Facts(hasText = true, isNotice = true))).doesNotContain(Entry.TRANSLATE)
        assertThat(MessageMenuEntries.offers(Facts(hasText = true, isLive = false))).doesNotContain(Entry.TRANSLATE)
    }

    @Test
    fun `an end-to-end conversation offers neither server translation nor transcription, and says so`() {
        val facts = Facts(hasText = true, pieces = listOf(Piece.AUDIO), conversationIsEndToEnd = true)
        assertThat(MessageMenuEntries.offers(facts)).containsNoneOf(Entry.TRANSLATE, Entry.TRANSCRIPTION)
        assertThat(MessageMenuEntries.saysServerFeaturesAbsent(facts)).isTrue()
        assertThat(MessageMenuEntries.saysServerFeaturesAbsent(Facts(hasText = true))).isFalse()
    }

    @Test
    fun `transcription is offered on an audio or a video, never on a photo`() {
        assertThat(MessageMenuEntries.offers(Facts(pieces = listOf(Piece.AUDIO)))).contains(Entry.TRANSCRIPTION)
        assertThat(MessageMenuEntries.offers(Facts(pieces = listOf(Piece.VIDEO)))).contains(Entry.TRANSCRIPTION)
        assertThat(MessageMenuEntries.offers(Facts(pieces = listOf(Piece.IMAGE)))).doesNotContain(Entry.TRANSCRIPTION)
    }

    @Test
    fun `save is offered on exactly one photo or video that may leave`() {
        assertThat(MessageMenuEntries.offers(Facts(pieces = listOf(Piece.IMAGE)))).contains(Entry.SAVE_MEDIA)
        assertThat(MessageMenuEntries.offers(Facts(pieces = listOf(Piece.VIDEO)))).contains(Entry.SAVE_MEDIA)
        assertThat(MessageMenuEntries.offers(Facts(pieces = listOf(Piece.IMAGE, Piece.IMAGE)))).doesNotContain(Entry.SAVE_MEDIA)
        assertThat(MessageMenuEntries.offers(Facts(pieces = listOf(Piece.AUDIO)))).doesNotContain(Entry.SAVE_MEDIA)
        assertThat(MessageMenuEntries.offers(Facts(pieces = listOf(Piece.FILE)))).doesNotContain(Entry.SAVE_MEDIA)
        val held = MessageExitOffer(ContentExitLaw.of(ContentExitLaw.Subject(ephemeralDuration = 10.0)), holdsBlur = false, isEncrypted = false)
        assertThat(MessageMenuEntries.offers(Facts(pieces = listOf(Piece.IMAGE), exits = held))).doesNotContain(Entry.SAVE_MEDIA)
    }

    @Test
    fun `share carries the text of a text message, or the only photo or sound`() {
        assertThat(MessageMenuEntries.shareTarget(Facts(hasText = true))).isEqualTo(ShareTarget.TEXT)
        assertThat(MessageMenuEntries.shareTarget(Facts(hasText = true, pieces = listOf(Piece.IMAGE)))).isEqualTo(ShareTarget.PIECE)
        assertThat(MessageMenuEntries.shareTarget(Facts(pieces = listOf(Piece.AUDIO)))).isEqualTo(ShareTarget.PIECE)
    }

    @Test
    fun `a file or a video goes through the same sheet, even beside other pieces`() {
        assertThat(MessageMenuEntries.shareTarget(Facts(pieces = listOf(Piece.FILE)))).isEqualTo(ShareTarget.PIECE)
        assertThat(MessageMenuEntries.shareTarget(Facts(pieces = listOf(Piece.VIDEO)))).isEqualTo(ShareTarget.PIECE)
        assertThat(MessageMenuEntries.shareTarget(Facts(pieces = listOf(Piece.IMAGE, Piece.FILE)))).isEqualTo(ShareTarget.PIECE)
        assertThat(MessageMenuEntries.shareTarget(Facts(pieces = listOf(Piece.FILE), isViewOnce = true))).isNull()
    }

    @Test
    fun `share is absent on several photos, or when the exit refuses it`() {
        assertThat(MessageMenuEntries.shareTarget(Facts(pieces = listOf(Piece.IMAGE, Piece.IMAGE)))).isNull()
        assertThat(MessageMenuEntries.shareTarget(Facts(hasText = true, isBlurred = true, exits = blurredExit))).isNull()
        assertThat(MessageMenuEntries.shareTarget(Facts(pieces = listOf(Piece.IMAGE), isLive = false))).isNull()
    }

    @Test
    fun `an encrypted piece never leaves Meeshy, its message only lets its text out`() {
        val encrypted = MessageExitOffer(ContentExitLaw.Ordinary, holdsBlur = false, isEncrypted = true)
        listOf(
            Facts(pieces = listOf(Piece.IMAGE), exits = encrypted),
            Facts(pieces = listOf(Piece.FILE), conversationIsEndToEnd = true),
        ).forEach { facts ->
            assertThat(MessageMenuEntries.shareTarget(facts)).isNull()
            assertThat(MessageMenuEntries.shareTarget(facts.copy(hasText = true))).isEqualTo(ShareTarget.TEXT)
        }
    }

    @Test
    fun `a text that failed to leave, or that is encrypted, still goes out as text`() {
        assertThat(MessageMenuEntries.shareTarget(Facts(hasText = true, isLive = false))).isEqualTo(ShareTarget.TEXT)
        assertThat(MessageMenuEntries.shareTarget(Facts(hasText = true, conversationIsEndToEnd = true))).isEqualTo(ShareTarget.TEXT)
    }

    private fun pollFacts(metadata: MessageContentKind.Metadata = MessageContentKind.Metadata(carriesPoll = true)) = Facts(
        hasText = true,
        kindActions = MessageActionPolicy.kindActionsOf(
            MessageContentKind.Subject(id = "m1", content = "On mange où ?", metadata = metadata),
            now,
        ),
    )

    @Test
    fun `un sondage offre de voir ses résultats, lu sur la loi partagée (#21277)`() {
        assertThat(MessageMenuEntries.offers(pollFacts())).contains(Entry.VIEW_RESULTS)
    }

    @Test
    fun `un message qui n'est pas un sondage n'offre pas de résultats`() {
        assertThat(MessageMenuEntries.offers(pollFacts(MessageContentKind.Metadata.Empty))).doesNotContain(Entry.VIEW_RESULTS)
        assertThat(MessageMenuEntries.offers(linkFacts())).doesNotContain(Entry.VIEW_RESULTS)
    }

    @Test
    fun `un sondage parti, à vue unique, flouté ou pas encore connu du serveur n'offre pas ses résultats`() {
        assertThat(MessageMenuEntries.offers(pollFacts().copy(isGone = true))).doesNotContain(Entry.VIEW_RESULTS)
        assertThat(MessageMenuEntries.offers(pollFacts().copy(isViewOnce = true))).doesNotContain(Entry.VIEW_RESULTS)
        assertThat(MessageMenuEntries.offers(pollFacts().copy(isBlurred = true))).doesNotContain(Entry.VIEW_RESULTS)
        assertThat(MessageMenuEntries.offers(pollFacts().copy(isLive = false))).doesNotContain(Entry.VIEW_RESULTS)
    }

    @Test
    fun `la question d'un sondage qui porte un lien n'offre pas ce lien, comme la loi partagée`() {
        val facts = Facts(
            hasText = true,
            link = MessageMenuEntries.firstLink(linkText),
            kindActions = MessageActionPolicy.kindActionsOf(
                MessageContentKind.Subject(id = "m1", content = linkText, metadata = MessageContentKind.Metadata(carriesPoll = true)),
                now,
            ),
        )

        assertThat(MessageMenuEntries.offers(facts)).containsNoneOf(Entry.OPEN_LINK, Entry.COPY_LINK)
        assertThat(MessageMenuEntries.offers(facts)).contains(Entry.VIEW_RESULTS)
    }
}
