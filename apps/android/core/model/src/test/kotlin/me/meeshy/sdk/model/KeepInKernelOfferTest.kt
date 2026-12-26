package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.MessageMenuEntries.Entry
import me.meeshy.sdk.model.MessageMenuEntries.Facts
import me.meeshy.sdk.model.MessageMenuEntries.Piece
import me.meeshy.sdk.model.piece.MessagePieceTarget
import me.meeshy.sdk.model.piece.PieceClearAddress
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

    private val whole = Facts(hasText = true, keepsWholeMessage = true)

    @Test
    fun `a message is kept whole when the server keeps messages, a text or an album alike`() {
        val album = Facts(pieces = listOf(Piece.IMAGE, Piece.FILE), keepsWholeMessage = true)

        listOf(whole, album).forEach { assertThat(MessageMenuEntries.offers(it)).contains(Entry.KEEP_IN_KERNEL) }
    }

    @Test
    fun `a whole message that is protected, gone or unknown to the server is not kept`() {
        listOf(
            whole.copy(isViewOnce = true), whole.copy(isBlurred = true, exits = blurred()), whole.copy(exits = ephemeral()),
            whole.copy(exits = flame()), whole.copy(isSealed = true), whole.copy(isGone = true), whole.copy(isLive = false),
        ).forEach { assertThat(MessageMenuEntries.offers(it)).doesNotContain(Entry.KEEP_IN_KERNEL) }
    }

    @Test
    fun `a whole message gives way to the everyday gestures, an only piece keeps its place`() {
        assertThat(MessageMenuEntries.kernelYields(whole)).isTrue()
        assertThat(MessageMenuEntries.kernelYields(facts(Piece.IMAGE))).isFalse()
        assertThat(MessageMenuEntries.kernelYields(facts(Piece.IMAGE).copy(keepsWholeMessage = true))).isFalse()
        assertThat(MessageMenuEntries.kernelYields(Facts(hasText = true))).isFalse()
    }

    /**
     * La loi du MENU ne relit pas le régime : « la pièce a-t-elle une adresse en clair ? » arrive par [Facts.offersKernel],
     * que l'hôte pose avec [PieceClearAddress] (témoins ci-dessous). Ce témoin ne dit PAS que toute pièce d'une conversation
     * chiffrée de bout en bout offre le verbe : seule une pièce OUVERTE sur cet appareil en a une (#24618).
     */
    @Test
    fun `the menu law leaves the clear address to its host, the conversation regime alone withholds nothing`() {
        assertThat(MessageMenuEntries.offers(facts(Piece.IMAGE).copy(conversationIsEndToEnd = true))).contains(Entry.KEEP_IN_KERNEL)
    }

    private val plainMessage = ApiMessage(id = "m1", conversationId = "c1", senderId = "u", content = "", attachments = listOf(ApiMessageAttachment(id = "a1", mimeType = "image/jpeg", fileUrl = "/f/a1.jpg")))

    @Test
    fun `a plain piece of a plain conversation has an address in clear`() {
        assertThat(PieceClearAddress.isReadable(plainMessage, conversationIsEndToEnd = false)).isTrue()
        assertThat(PieceClearAddress.isReadable(MessageExitOffer.Unrestricted, messageIsEndToEnd = false, conversationIsEndToEnd = false)).isTrue()
    }

    @Test
    fun `no piece of an end-to-end conversation or message has one on the network`() {
        assertThat(PieceClearAddress.isReadable(plainMessage, conversationIsEndToEnd = true)).isFalse()
        assertThat(PieceClearAddress.isReadable(plainMessage.copy(isEncrypted = true, encryptionMode = "e2ee"), conversationIsEndToEnd = false)).isFalse()
        assertThat(PieceClearAddress.isReadable(MessageExitOffer.Unrestricted, messageIsEndToEnd = true, conversationIsEndToEnd = false)).isFalse()
    }

    @Test
    fun `a message or a piece said ciphered has none, even when the server reads it`() {
        listOf("server", "hybrid", null).forEach { mode ->
            assertThat(PieceClearAddress.isReadable(plainMessage.copy(isEncrypted = true, encryptionMode = mode), conversationIsEndToEnd = false)).isFalse()
        }
        val cipheredPiece = plainMessage.copy(attachments = plainMessage.attachments.map { it.copy(isEncrypted = true) })
        assertThat(PieceClearAddress.isReadable(cipheredPiece, conversationIsEndToEnd = false)).isFalse()
        assertThat(PieceClearAddress.isReadable(MessageExitOffer.Unrestricted.copy(isEncrypted = true), messageIsEndToEnd = false, conversationIsEndToEnd = false)).isFalse()
    }

    private val openedPiece = ApiMessageAttachment(
        id = "a1", mimeType = "image/jpeg", fileUrl = "content://me.meeshy.app.e2ee-pieces/ab",
        isViewOnce = false, isBlurred = false, effectFlags = 0L, isEncrypted = false, openedOnDevice = true,
    )

    private fun opened(piece: ApiMessageAttachment = openedPiece, message: (ApiMessage) -> ApiMessage = { it }) =
        message(plainMessage.copy(encryptionMode = "e2ee", attachments = listOf(piece)))

    @Test
    fun `a piece this device opened is kept while it still may not be saved`() {
        val message = opened()

        assertThat(PieceClearAddress.isOpenedHere(message.attachments.single(), message)).isTrue()
        val offered = MessageMenuEntries.offers(facts(Piece.IMAGE).copy(conversationIsEndToEnd = true, exits = message.exitOffer(conversationIsEncrypted = true)))
        assertThat(offered).contains(Entry.KEEP_IN_KERNEL)
        assertThat(offered).doesNotContain(Entry.SAVE_MEDIA)
    }

    @Test
    fun `an opened piece that disappears, blurs, is masked or whose protection is unknown stays withheld`() {
        val withheld = listOf(
            opened(openedPiece.copy(isViewOnce = true)),
            opened(openedPiece.copy(isBlurred = true)),
            opened(openedPiece.copy(effectFlags = MessageEffectFlags.EPHEMERAL_AFTER_READ)),
            opened(openedPiece.copy(isEncrypted = true)),
            opened(openedPiece.copy(sealedProtectionUnknown = true)),
            opened { it.copy(isViewOnce = true) },
            opened { it.copy(isBlurred = true) },
            opened { it.copy(ephemeralDuration = 10) },
        )
        withheld.forEach { assertThat(PieceClearAddress.isOpenedHere(it.attachments.single(), it)).isFalse() }
    }

    @Test
    fun `a piece the device has not opened is not opened, whatever the regime`() {
        listOf("e2ee", "server", "hybrid", null).forEach { mode ->
            val message = opened(openedPiece.copy(openedOnDevice = false)) { it.copy(encryptionMode = mode) }
            assertThat(PieceClearAddress.isOpenedHere(message.attachments.single(), message)).isFalse()
        }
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
