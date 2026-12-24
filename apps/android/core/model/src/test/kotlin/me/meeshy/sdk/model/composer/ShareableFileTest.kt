package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import java.time.ZoneOffset
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import org.junit.Test

/** Les fichiers déjà passés par Meeshy (#23090), miroir de `ComposerFilesShelfTests` et de la loi de `ShareableFileAttachments`. */
class ShareableFileTest {

    private fun piece(id: String = "p1", name: String? = "Contrat.pdf", mime: String? = "application/pdf") = ApiMessageAttachment(
        id = id, originalName = name, fileName = "stored-$id", mimeType = mime, fileSize = 1_000, fileUrl = "/api/v1/attachments/file/$id",
        isViewOnce = false, isBlurred = false, effectFlags = 0L,
    )

    private fun message(vararg pieces: ApiMessageAttachment) = ApiMessage(
        id = "m1", conversationId = "c1", senderId = "part-lea", createdAt = "2026-12-03T10:00:00.000Z", attachments = pieces.toList(),
        sender = ApiMessageSender(id = "part-lea", userId = "lea", displayName = "Léa"),
    )

    private fun file(id: String, name: String = "$id.pdf", mime: String = "application/pdf", url: String = "/f/$id", size: Long = 1L, at: String = "2026-11-28T10:00:00Z") =
        ShareableFile(id, "c1", "lea", "Léa", name, mime, url, size, ConversationMediaKind.ofMime(mime), Instant.parse(at).toEpochMilli())

    @Test
    fun `un document reçu se propose sous son nom d'origine, avec qui l'a envoyé et quand`() {
        assertThat(ShareableFile.of(message(piece()))).containsExactly(
            ShareableFile(
                attachmentId = "p1", conversationId = "c1", senderId = "lea", senderName = "Léa", name = "Contrat.pdf", mimeType = "application/pdf",
                fileUrl = "/api/v1/attachments/file/p1", fileSize = 1_000L, kind = ConversationMediaKind.DOCUMENT,
                passedAtMillis = Instant.parse("2026-12-03T10:00:00Z").toEpochMilli(), messageId = "m1",
            ),
        )
        assertThat(ShareableFile.of(message(piece(name = " "))).single().name).isEqualTo("stored-p1")
    }

    @Test
    fun `ni image, ni vidéo, ni carte de contact`() {
        val pieces = listOf("image/jpeg", "video/mp4", "text/vcard").mapIndexed { i, mime -> piece("p$i", mime = mime) }
        assertThat(ShareableFile.of(message(*pieces.toTypedArray()))).isEmpty()
    }

    @Test
    fun `un son n'est un fichier que déclaré tel, jamais un vocal ni une messagerie`() {
        val declared = piece("son", "Piste.mp3", "audio/mpeg").copy(audioKind = "file")
        val pieces = arrayOf(
            declared,
            piece("muet", "a.m4a", "audio/mp4"),
            piece("vocal", "b.m4a", "audio/mp4").copy(audioKind = "voice"),
            declared.copy(id = "messagerie", voicemailCallId = "appel"),
        )
        assertThat(ShareableFile.of(message(*pieces)).map { it.attachmentId }).containsExactly("son")
    }

    private fun assertNothingOf(message: ApiMessage) = assertThat(ShareableFile.of(message)).isEmpty()

    @Test
    fun `un message supprimé ne propose rien`() = assertNothingOf(message(piece()).copy(deletedAt = "2026-12-03T11:00:00.000Z"))

    @Test
    fun `un message à vue unique ne propose rien`() = assertNothingOf(message(piece()).copy(isViewOnce = true))

    @Test
    fun `un message flouté ne propose rien`() = assertNothingOf(message(piece()).copy(isBlurred = true))

    @Test
    fun `un message éphémère ne propose rien, même encore vivant`() = assertNothingOf(message(piece()).copy(expiresAt = "2030-01-01T00:00:00.000Z"))

    @Test
    fun `un message chiffré ne propose rien`() = assertNothingOf(message(piece()).copy(isEncrypted = true, encryptionMode = "e2ee"))

    @Test
    fun `un message protégé par ses seuls effets ne propose rien`() = assertNothingOf(message(piece()).copy(effectFlags = MessageEffectFlags.VIEW_ONCE.toInt()))

    @Test
    fun `un message dont seul le mode dit le chiffrement ne propose rien`() = assertNothingOf(message(piece()).copy(encryptionMode = "e2ee"))

    @Test
    fun `une pièce à vue unique ne se propose pas`() = assertNothingOf(message(piece().copy(isViewOnce = true)))

    @Test
    fun `une pièce floutée ne se propose pas`() = assertNothingOf(message(piece().copy(isBlurred = true)))

    @Test
    fun `une pièce chiffrée ne se propose pas`() = assertNothingOf(message(piece().copy(isEncrypted = true)))

    @Test
    fun `une pièce sans adresse ne se propose pas`() = assertNothingOf(message(piece().copy(fileUrl = "")))

    @Test
    fun `le même fichier ne paraît qu'une fois, par son adresse ou par son nom et sa taille`() {
        val files = listOf(
            file("a", "Contrat.pdf", size = 10), file("b", "Autre.pdf", url = "/f/a", size = 11),
            file("c", "CONTRAT.pdf", size = 10), file("d", "Contrat.pdf", size = 12),
        )
        assertThat(ShareableFile.distinct(files).map { it.attachmentId }).containsExactly("a", "d").inOrder()
    }

    @Test
    fun `chaque puce garde ses fichiers, par le type ou par l'extension`() {
        val files = listOf(
            file("pdf"), file("pdf2", "scan.PDF", "application/octet-stream"), file("zip", "photos.zip", "application/zip"),
            file("tgz", "sauvegarde.tgz", "application/octet-stream"), file("docx", "note.docx", "application/msword"),
        )
        fun kept(filter: ComposerFilesFilter) = files.filter(filter::admits).map { it.attachmentId }
        assertThat(kept(ComposerFilesFilter.RECENTS)).hasSize(5)
        assertThat(kept(ComposerFilesFilter.PDF)).containsExactly("pdf", "pdf2")
        assertThat(kept(ComposerFilesFilter.ARCHIVES)).containsExactly("zip", "tgz")
    }

    @Test
    fun `la pastille est l'extension courte en capitales, sinon rien`() {
        assertThat(file("1", "Compte-rendu.docx").badge).isEqualTo("DOCX")
        assertThat(file("1", "sans-extension").badge).isNull()
        assertThat(file("1", "a.sauvegarde").badge).isNull()
    }

    @Test
    fun `envoyé par moi, ou reçu`() {
        assertThat(file("1").isSentBy("LEA")).isTrue()
        assertThat(file("1").isSentBy("moi")).isFalse()
        assertThat(file("1").isSentBy(null)).isFalse()
    }

    @Test
    fun `le nom rendu est une feuille, jamais un chemin`() {
        assertThat(file("1", "Contrat.pdf").leafName).isEqualTo("Contrat.pdf")
        assertThat(file("1", "../../etc/passwd").leafName).isEqualTo("passwd")
        assertThat(file("1", "C:\\dossier\\note.txt").leafName).isEqualTo("note.txt")
        listOf("  ", "..", ".", "a/").forEach { assertThat(file("1", it).leafName).isNull() }
    }

    @Test
    fun `seule une adresse signée passée son échéance est échue`() {
        val now = 1_796_000_000_000L
        fun signed(deadline: String) = file("1", url = "/api/v1/attachments/signed/att.part.$deadline.mac/2026%2F12%2FBillet.pdf")
        assertThat(signed("1795990000").isAddressExpired(now)).isTrue()
        assertThat(signed("1796010000").isAddressExpired(now)).isFalse()
        assertThat(file("1", url = "/api/v1/attachments/signed/illisible/a.pdf").isAddressExpired(now)).isTrue()
        assertThat(file("1", url = "/api/v1/attachments/file/2026%2F12%2Fa.pdf").isAddressExpired(now)).isFalse()
    }

    @Test
    fun `un repère par mois, sur son premier fichier`() {
        val files = listOf(file("a"), file("b"), file("c", at = "2026-10-26T10:00:00Z"), file("d", at = "2025-10-26T10:00:00Z"))
        val marks = ShareableFilesMark.of(files, ZoneOffset.UTC)
        assertThat(marks.map { it.id to it.fileId }).containsExactly("2026-11" to "a", "2026-10" to "c", "2025-10" to "d").inOrder()
    }

    @Test
    fun `une ligne se cherche par son nom et par qui l'a envoyée`() {
        assertThat(ComposerPanelQuery("lea contr").matches(file("1", "Contrat.pdf").folded)).isTrue()
    }
}
