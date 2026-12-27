package me.meeshy.core.e2ee.render

import com.google.common.truth.Truth.assertThat
import java.util.Base64
import kotlinx.serialization.json.Json
import me.meeshy.core.e2ee.content.E2eeAttachmentKind
import me.meeshy.core.e2ee.content.E2eeAttachmentPointer
import me.meeshy.core.e2ee.content.E2eeAttachmentProtection
import me.meeshy.core.e2ee.content.E2eeAttachmentThumbnail
import me.meeshy.core.e2ee.content.E2eeAttachmentTranscript
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.content.E2eeSealedPlace
import me.meeshy.core.e2ee.store.E2eePlaintextEntry
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.MessageExit
import me.meeshy.sdk.model.exitOffer
import me.meeshy.sdk.model.piece.PieceClearAddress
import me.meeshy.sdk.model.piece.PieceSealing
import org.junit.Test

/** #13047, #12526 — les pièces d'un contenu chiffré se montrent depuis leur description scellée, jamais depuis la ligne servie. */
class EndToEndPiecesProjectionTest {
    private val photoId = "a".repeat(24)
    private val posterId = "b".repeat(24)
    private val key = Base64.getEncoder().encodeToString(ByteArray(64) { 1 })
    private val digest = Base64.getEncoder().encodeToString(ByteArray(32) { 2 })
    private val fallback = "Regarde\nPièce jointe chiffrée : mettez Meeshy à jour pour l’ouvrir."
    private val addresses = EndToEndPieceAddresses { id, _, _, _ -> "content://test/$id" }

    private fun pointer(
        id: String = photoId,
        scheme: String = "client-v1",
        key: String = this.key,
        poster: Boolean = false,
        protection: E2eeAttachmentProtection? = null,
    ) = E2eeAttachmentPointer(
        contentType = "image/jpeg", digest = digest, fileName = "plage.jpg", height = 3, id = id, key = key,
        kind = E2eeAttachmentKind.IMAGE, scheme = scheme, size = 12, width = 4, durationMs = 900,
        thumbnail = if (poster) E2eeAttachmentThumbnail("image/webp", digest, posterId, this.key, 5) else null,
        transcript = E2eeAttachmentTranscript("fr", "la mer"), protection = protection,
    )

    private fun blob(id: String) = ApiMessageAttachment(
        id = id, mimeType = "application/octet-stream", originalName = "blob", fileUrl = "https://gate/x", isEncrypted = true, encryptionMode = "e2ee",
    )

    private fun shown(content: E2eeContent, vararg blobs: String, pieces: EndToEndPieceAddresses? = addresses): ApiMessage = EndToEndPlaintextOverlay.apply(
        ApiMessage(
            id = "m1", conversationId = "c1", sender = ApiMessageSender(userId = "alice"), content = "[Encrypted]",
            isEncrypted = true, encryptionMode = "e2ee", attachments = blobs.map(::blob),
        ),
        mapOf("m1" to E2eePlaintextEntry.Readable(content, "alice")), "c1", "bob", pieces,
    )

    private fun content(vararg pointers: E2eeAttachmentPointer, caption: String? = "Regarde") =
        E2eeContent.compose(fallback, "fr", null, "c1", "cid", 1L, attachments = pointers.toList(), caption = caption)

    @Test
    fun aDescribedPiece_showsFromItsSealedDescription_underItsCaption() {
        val message = shown(content(pointer(poster = true)), photoId, posterId)

        assertThat(message.content).isEqualTo("Regarde")
        val piece = message.attachments.single()
        assertThat(piece.originalName).isEqualTo("plage.jpg")
        assertThat(piece.mimeType).isEqualTo("image/jpeg")
        assertThat(piece.fileUrl).isEqualTo("content://test/$photoId")
        assertThat(piece.thumbnailUrl).isEqualTo("content://test/$posterId")
        assertThat(listOf(piece.width, piece.height, piece.fileSize, piece.duration)).containsExactly(4, 3, 12, 900).inOrder()
        assertThat(piece.transcription?.text).isEqualTo("la mer")
        assertThat(PieceSealing.messageIsSealed(message)).isFalse()
    }

    @Test
    fun aPieceThisDeviceCannotReopen_showsTheFallback_neverANamelessFile() {
        val unreadable = listOf(
            shown(content(pointer(scheme = "client-v9")), photoId),
            shown(content(pointer(), pointer(id = posterId, scheme = "client-v9")), photoId, posterId),
            shown(content(pointer()), photoId, pieces = null),
            shown(content(pointer()), photoId, pieces = { _, _, _, _ -> null }),
        )
        unreadable.forEach { assertThat(it.content).isEqualTo(fallback) }
        assertThat(unreadable.flatMap { it.attachments }.map { it.originalName }).containsExactly("plage.jpg")
    }

    @Test
    fun aBlobNobodyDescribes_isNotShown() {
        val plain = E2eeContent.compose("Bonjour", "fr", null, "c1", "cid", 1L)
        assertThat(shown(plain, photoId).attachments).isEmpty()
        assertThat(shown(plain, photoId).content).isEqualTo("Bonjour")
        assertThat(shown(content(pointer()), photoId, "c".repeat(24)).attachments.map { it.id }).containsExactly(photoId)
    }

    @Test
    fun aPieceRemovedFromTheServer_leavesTheCaption_orTheFallback() {
        assertThat(shown(content(pointer())).attachments).isEmpty()
        assertThat(shown(content(pointer())).content).isEqualTo("Regarde")
        assertThat(shown(content(pointer(), caption = null)).content).isEqualTo(fallback)
        assertThat(shown(content(pointer(), caption = null), photoId).content).isEmpty()
    }

    @Test
    fun aSealedPlace_showsAsAPlace() {
        val content = E2eeContent.compose("Position : mettez à jour", "fr", null, "c1", "cid", 1L).copy(location = E2eeSealedPlace(latitude = 48.5, longitude = 2.25, name = "Quai"))
        val message = shown(content)
        assertThat(message.location?.name).isEqualTo("Quai")
        assertThat(message.location?.latitude).isEqualTo(48.5)
        assertThat(message.content).isEmpty()
    }

    private val open = E2eeAttachmentProtection(effectFlags = 0, isBlurred = false, isViewOnce = false)

    private fun mayBeKept(message: ApiMessage) = PieceClearAddress.isOpenedHere(message.attachments.single(), message)

    /** #26446 — un serveur compromis tait la vue unique ou le flou : le contenu scellé les garde. */
    @Test
    fun whatTheServerHides_staysProtected() {
        val once = shown(content(pointer(protection = open.copy(isViewOnce = true))), photoId)
        assertThat(once.attachments.single().isViewOnce).isTrue()
        assertThat(once.attachments.single().maxViewOnceCount).isEqualTo(1)
        assertThat(mayBeKept(once)).isFalse()
        val blurred = shown(content(pointer(protection = open.copy(isBlurred = true))), photoId)
        assertThat(blurred.attachments.single().isBlurred).isTrue()
        assertThat(mayBeKept(blurred)).isFalse()
    }

    /** #26446 — une protection inconnue (client antérieur, #9223) laisse lire la pièce, jamais la garder. */
    @Test
    fun onlyAPieceWhoseProtectionIsKnown_mayBeKept() {
        assertThat(mayBeKept(shown(content(pointer(protection = open)), photoId))).isTrue()
        val older = shown(content(pointer()), photoId)
        assertThat(older.attachments.single().fileUrl).isEqualTo("content://test/$photoId")
        assertThat(older.attachments.single().isBlurred).isFalse()
        assertThat(mayBeKept(older)).isFalse()
        assertThat(older.exitOffer().offers(MessageExit.COPY)).isTrue()
        assertThat(Json.encodeToString(ApiMessageAttachment.serializer(), older.attachments.single())).doesNotContain("sealedProtectionUnknown")
    }

    /** Ouverte, une pièce se montre dans Meeshy et n'en sort pas ; la légende se copie. Et la marque ne s'écrit jamais. */
    @Test
    fun anOpenedPiece_neverLeavesMeeshy_andItsMarkIsNeverWritten() {
        val message = shown(content(pointer()), photoId)
        val piece = message.attachments.single()

        assertThat(MessageExit.entries.filter(message.exitOffer()::offers)).containsExactly(MessageExit.COPY)
        assertThat(PieceSealing.withholds(piece, message, conversationIsEncrypted = false)).isTrue()
        assertThat(Json.encodeToString(ApiMessageAttachment.serializer(), piece)).doesNotContain("openedOnDevice")
        val claimed = Json.decodeFromString(ApiMessageAttachment.serializer(), """{"id":"x"}""")
        assertThat(claimed.openedOnDevice).isFalse()
    }
}
