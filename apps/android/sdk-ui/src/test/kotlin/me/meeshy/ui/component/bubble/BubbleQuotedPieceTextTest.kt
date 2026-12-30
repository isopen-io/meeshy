package me.meeshy.ui.component.bubble

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiAttachmentTranscription
import me.meeshy.sdk.model.ApiAttachmentTranslation
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiMessageReplyPreview
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.translation.AutomaticTranslationRule
import org.junit.Rule
import org.junit.Test

private data class PieceTextPrefs(
    override val systemLanguage: String?,
    override val regionalLanguage: String? = null,
    override val customDestinationLanguage: String? = null,
) : LanguageResolver.ContentLanguagePreferences

private val spokenSpanish = ApiAttachmentTranscription(transcribedText = "La reunión se mueve", language = "es")

private fun voice(
    transcription: ApiAttachmentTranscription? = spokenSpanish,
    translations: Map<String, ApiAttachmentTranslation>? = null,
    fileUrl: String? = "https://cdn.example/v1.m4a",
    audioKind: String? = null,
    isViewOnce: Boolean? = false,
    effectFlags: Long? = null,
) = ApiMessageAttachment(
    id = "v1",
    mimeType = "audio/mp4",
    fileName = "9f3c1b_v1.m4a",
    originalName = "note-du-matin.m4a",
    fileUrl = fileUrl,
    transcription = transcription,
    translations = translations,
    audioKind = audioKind,
    isViewOnce = isViewOnce,
    isBlurred = isViewOnce?.let { false },
    effectFlags = effectFlags,
)

private fun document(
    mimeType: String = "application/pdf",
    originalName: String? = "Devis toiture.pdf",
    fileName: String? = "9f3c1b_devis.pdf",
    isBlurred: Boolean? = false,
) = ApiMessageAttachment(
    id = "f1",
    mimeType = mimeType,
    originalName = originalName,
    fileName = fileName,
    fileUrl = "https://cdn.example/f1",
    isViewOnce = isBlurred?.let { false },
    isBlurred = isBlurred,
)

private fun quoting(
    piece: ApiMessageAttachment,
    content: String = "",
    prefs: PieceTextPrefs = PieceTextPrefs("fr"),
    shape: (ApiMessageReplyPreview) -> ApiMessageReplyPreview = { it },
) = BubbleContentBuilder.build(
    ApiMessage(
        id = "m1",
        conversationId = "c1",
        senderId = "me",
        content = "ok",
        replyTo = shape(ApiMessageReplyPreview(id = "q", content = content, attachments = listOf(piece))),
    ),
    currentUserId = "me",
    preferences = prefs,
)

/** #6122 — sans texte, le message cité dit ce que porte sa pièce : la transcription d'un vocal, le nom d'un fichier. */
class BubbleQuotedPieceTextTest {

    @get:Rule
    val automaticTranslation = AutomaticTranslationRule()

    @Test
    fun `un vocal cite montre sa transcription dans la langue du lecteur`() {
        val tracks = mapOf("fr" to ApiAttachmentTranslation(transcription = "La réunion se déplace", url = "https://cdn.example/v1-fr.m4a"))

        assertThat(quoting(voice(translations = tracks)).replyToText).isEqualTo("La réunion se déplace")
    }

    @Test
    fun `au rang 2 la transcription est celle de la piste jouee`() {
        val tracks = mapOf(
            "pt" to ApiAttachmentTranslation(transcription = "A reunião muda", url = "https://cdn.example/v1-pt.m4a"),
            "en" to ApiAttachmentTranslation(transcription = "The meeting moves", url = "https://cdn.example/v1-en.m4a"),
        )
        val content = quoting(voice(translations = tracks), prefs = PieceTextPrefs(systemLanguage = "de", regionalLanguage = "en"))

        assertThat(content.replyToText).isEqualTo("The meeting moves")
        assertThat(content.replyToAudio?.audioLanguage).isEqualTo("en")
    }

    @Test
    fun `sans traduction dans ses langues le lecteur lit la transcription d'origine`() {
        val tracks = mapOf("pt" to ApiAttachmentTranslation(transcription = "A reunião muda", url = "https://cdn.example/v1-pt.m4a"))

        assertThat(quoting(voice(translations = tracks)).replyToText).isEqualTo("La reunión se mueve")
    }

    @Test
    fun `un vocal dont la piste n'est pas encore servie montre deja sa transcription`() {
        val content = quoting(voice(fileUrl = null))

        assertThat(content.replyToText).isEqualTo("La reunión se mueve")
        assertThat(content.replyToAudio).isNull()
    }

    @Test
    fun `un vocal sans transcription garde son libelle, jamais le nom de son fichier`() {
        val content = quoting(voice(transcription = null))

        assertThat(content.replyToText).isEmpty()
        assertThat(content.replyToAudio?.attachmentId).isEqualTo("v1")
    }

    @Test
    fun `une note de talkie ne montre pas sa transcription`() {
        assertThat(quoting(voice(audioKind = "talkie")).replyToText).isEmpty()
    }

    @Test
    fun `un son envoye comme fichier dit son nom quand rien n'est transcrit`() {
        assertThat(quoting(voice(transcription = null, audioKind = "file")).replyToText).isEqualTo("note-du-matin.m4a")
    }

    @Test
    fun `un fichier cite montre le nom que son auteur lui a donne`() {
        val content = quoting(document())

        assertThat(content.replyToText).isEqualTo("Devis toiture.pdf")
        assertThat(content.replyToMediaKind).isEqualTo(ReplyMediaKind.File)
    }

    @Test
    fun `sans nom d'origine le fichier montre celui qui est servi`() {
        assertThat(quoting(document(originalName = null)).replyToText).isEqualTo("9f3c1b_devis.pdf")
        assertThat(quoting(document(originalName = "  ", fileName = null)).replyToText).isEmpty()
    }

    @Test
    fun `une carte de visite dit son contact, jamais le nom de fichier brut`() {
        val card = document(mimeType = "text/vcard", originalName = "contact_0F8FAD5B-D9CB-469F-A165-70867728950E_Zoé Martin.vcf")

        assertThat(quoting(card).replyToText).isEqualTo("👤 Zoé Martin")
    }

    @Test
    fun `une photo citee garde son libelle, son nom de fichier ne dit rien`() {
        val photo = document(mimeType = "image/jpeg", originalName = "IMG_0042.jpg")

        assertThat(quoting(photo).replyToText).isEmpty()
    }

    @Test
    fun `le texte du message cite gagne sur ce que dit sa piece`() {
        assertThat(quoting(voice(), content = "Écoute la fin").replyToText).isEqualTo("Écoute la fin")
        assertThat(quoting(document(), content = "Le devis signé").replyToText).isEqualTo("Le devis signé")
    }

    @Test
    fun `une piece protegee, ou qui ne dit rien de sa protection, ne livre ni transcription ni nom`() {
        assertThat(quoting(voice(isViewOnce = true)).replyToText).isEmpty()
        assertThat(quoting(voice(effectFlags = MessageEffectFlags.BLURRED)).replyToText).isEmpty()
        assertThat(quoting(voice(isViewOnce = null)).replyToText).isEmpty()
        assertThat(quoting(document(isBlurred = true)).replyToText).isEmpty()
        assertThat(quoting(document(isBlurred = null)).replyToText).isEmpty()
    }

    @Test
    fun `une photo citee declaree a vue unique ou floutee ne montre pas sa vignette`() {
        val masked = document(mimeType = "image/jpeg", isBlurred = true)

        assertThat(quoting(masked).replyToThumbnailUrl).isNull()
        assertThat(quoting(masked).replyToMediaKind).isEqualTo(ReplyMediaKind.Image)
        assertThat(quoting(masked.copy(isBlurred = false)).replyToThumbnailUrl).isEqualTo("https://cdn.example/f1")
    }

    @Test
    fun `un message cite protege ne dit que sa protection`() {
        val sealedVoice = quoting(voice()) { it.copy(isViewOnce = true) }
        val sealedFile = quoting(document()) { it.copy(isEncrypted = true) }

        assertThat(sealedVoice.replyToText).isEqualTo("👁️ 🎵")
        assertThat(sealedFile.replyToText).isEqualTo("🔒 📎")
    }

    @Test
    fun `un message cite ephemere ne livre ni transcription ni nom`() {
        assertThat(quoting(voice()) { it.copy(expiresAt = "2026-11-05T08:00:00Z") }.replyToText).isEmpty()
        assertThat(quoting(document()) { it.copy(expiresAt = "2026-11-05T08:00:00Z") }.replyToText).isEmpty()
    }

    /** Un éphémère dont le décompte n'a pas démarré n'a pas de date : ses bits ou sa durée le déclarent seuls. */
    private fun assertPieceStaysSilent(shape: (ApiMessageReplyPreview) -> ApiMessageReplyPreview) {
        val quotedVoice = quoting(voice(), shape = shape)
        val quotedFile = quoting(document(), shape = shape)

        assertThat(quotedVoice.replyToText).isEmpty()
        assertThat(quotedVoice.replyToAudio).isNull()
        assertThat(quotedVoice.replyToMediaKind).isEqualTo(ReplyMediaKind.Audio)
        assertThat(quotedFile.replyToText).isEmpty()
        assertThat(quotedFile.replyToMediaKind).isEqualTo(ReplyMediaKind.File)
    }

    @Test
    fun `le seul bit ephemere, sans date, ferme la piece citee`() =
        assertPieceStaysSilent { it.copy(effectFlags = MessageEffectFlags.EPHEMERAL) }

    @Test
    fun `le seul bit apres lecture, sans date, ferme la piece citee`() =
        assertPieceStaysSilent { it.copy(effectFlags = MessageEffectFlags.EPHEMERAL_AFTER_READ) }

    @Test
    fun `une duree sans date ferme la piece citee`() = assertPieceStaysSilent { it.copy(ephemeralDuration = 30) }

    @Test
    fun `des bits ephemeres sur la seule piece la ferment, meme portes par une autre piece du message`() {
        val flags = listOf(MessageEffectFlags.EPHEMERAL, MessageEffectFlags.EPHEMERAL_AFTER_READ)

        flags.forEach { bit ->
            assertPieceStaysSilent { reply -> reply.copy(attachments = reply.attachments?.map { it.copy(effectFlags = bit) }) }
            assertPieceStaysSilent { reply -> reply.copy(attachments = reply.attachments.orEmpty() + document().copy(id = "f2", effectFlags = bit)) }
        }
    }

    @Test
    fun `le texte ecrit d'un ephemere reste cite, sans sa piste`() {
        val content = quoting(voice(), content = "Écoute la fin") { it.copy(effectFlags = MessageEffectFlags.EPHEMERAL) }

        assertThat(content.replyToText).isEqualTo("Écoute la fin")
        assertThat(content.replyToAudio).isNull()
    }

    @Test
    fun `un message declare ordinaire dit toujours sa transcription, sa piste et son nom`() {
        val declared: (ApiMessageReplyPreview) -> ApiMessageReplyPreview =
            { it.copy(isViewOnce = false, isBlurred = false, effectFlags = 0L, isEncrypted = false) }

        assertThat(quoting(voice(effectFlags = 0L), shape = declared).replyToText).isEqualTo("La reunión se mueve")
        assertThat(quoting(voice(effectFlags = 0L), shape = declared).replyToAudio?.attachmentId).isEqualTo("v1")
        assertThat(quoting(document(), shape = declared).replyToText).isEqualTo("Devis toiture.pdf")
    }
}
