package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.MessageMenuEntries.Entry
import me.meeshy.sdk.model.MessageMenuEntries.Facts
import me.meeshy.sdk.model.MessageMenuEntries.Piece
import me.meeshy.sdk.model.piece.MessagePieceTarget
import me.meeshy.sdk.model.piece.MessagePieceTarget.Action
import org.junit.Test

/**
 * « Ajouter au Kernel » (#24445, G1 à G3 et G8, loi 9 du panneau) : UN verbe, offert par la même garde qu'« Enregistrer »
 * et seulement quand le Kernel est là — jamais sur un contenu protégé, une forme de protection par témoin.
 */
class KeepInKernelOfferTest {

    private fun facts(vararg pieces: Piece, offersKernel: Boolean = true) = Facts(pieces = pieces.toList(), offersKernel = offersKernel)

    private fun ephemeral() = MessageExitOffer(ContentExitLaw.of(ContentExitLaw.Subject(ephemeralDuration = 10.0)), holdsBlur = false, isEncrypted = false)

    private fun flame() = MessageExitOffer(ContentExitLaw.of(ContentExitLaw.Subject(effectFlags = MessageEffectFlags.EPHEMERAL_AFTER_READ)), holdsBlur = false, isEncrypted = false)

    private fun blurred() = MessageExitOffer(ContentExitLaw.Ordinary, holdsBlur = true, isEncrypted = false)

    @Test
    fun `an image, a video, a document or a sound alone offers the verb when the Kernel is there`() {
        listOf(Piece.IMAGE, Piece.VIDEO, Piece.FILE, Piece.AUDIO).forEach { piece ->
            assertThat(MessageMenuEntries.offers(facts(piece))).contains(Entry.KEEP_IN_KERNEL)
        }
    }

    @Test
    fun `without the Kernel the verb does not exist, never greyed`() {
        assertThat(MessageMenuEntries.offers(facts(Piece.IMAGE, offersKernel = false))).doesNotContain(Entry.KEEP_IN_KERNEL)
    }

    @Test
    fun `several pieces, or none, do not say which one would be kept`() {
        assertThat(MessageMenuEntries.offers(facts(Piece.IMAGE, Piece.IMAGE))).doesNotContain(Entry.KEEP_IN_KERNEL)
        assertThat(MessageMenuEntries.offers(Facts(hasText = true, offersKernel = true))).doesNotContain(Entry.KEEP_IN_KERNEL)
    }

    @Test
    fun `each form of protection withholds it`() {
        val protectedFacts = listOf(
            facts(Piece.IMAGE).copy(isViewOnce = true),
            facts(Piece.IMAGE).copy(isBlurred = true, exits = blurred()),
            facts(Piece.IMAGE).copy(exits = ephemeral()),
            facts(Piece.IMAGE).copy(exits = flame()),
            facts(Piece.IMAGE).copy(isSealed = true),
            facts(Piece.IMAGE).copy(isGone = true),
        )
        protectedFacts.forEach { assertThat(MessageMenuEntries.offers(it)).doesNotContain(Entry.KEEP_IN_KERNEL) }
    }

    @Test
    fun `a message the server does not know yet has nothing to fetch`() {
        assertThat(MessageMenuEntries.offers(facts(Piece.IMAGE).copy(isLive = false))).doesNotContain(Entry.KEEP_IN_KERNEL)
    }

    @Test
    fun `an end-to-end conversation still offers it for a piece this phone reads in clear`() {
        assertThat(MessageMenuEntries.offers(facts(Piece.IMAGE).copy(conversationIsEndToEnd = true))).contains(Entry.KEEP_IN_KERNEL)
    }

    private fun piece(isProtected: Boolean = false, exits: MessageExitOffer = MessageExitOffer.Unrestricted, offersKernel: Boolean = true) =
        MessagePieceTarget.MenuContext(isProtected = isProtected, exits = exits, canDelete = true, offersKernel = offersKernel)

    @Test
    fun `the menu of a piece ranks it right after Save`() {
        val actions = MessagePieceTarget.actions(piece())

        assertThat(actions.indexOf(Action.KEEP_IN_KERNEL)).isEqualTo(actions.indexOf(Action.SAVE) + 1)
    }

    @Test
    fun `the menu of a protected piece, or of a piece that may not be saved, never offers it`() {
        assertThat(MessagePieceTarget.actions(piece(isProtected = true))).doesNotContain(Action.KEEP_IN_KERNEL)
        assertThat(MessagePieceTarget.actions(piece(exits = ephemeral()))).doesNotContain(Action.KEEP_IN_KERNEL)
        assertThat(MessagePieceTarget.actions(piece(offersKernel = false))).doesNotContain(Action.KEEP_IN_KERNEL)
    }
}
