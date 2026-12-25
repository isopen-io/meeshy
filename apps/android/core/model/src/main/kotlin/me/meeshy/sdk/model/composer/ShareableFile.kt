package me.meeshy.sdk.model.composer

import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.AudioKind
import me.meeshy.sdk.model.MessageExit
import me.meeshy.sdk.model.exitOffer
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import me.meeshy.sdk.model.translation.DeviceTranslationEligibility

/**
 * Un fichier déjà passé par Meeshy (#23090, iOS `ShareableFileAttachment`) : un document ou un son envoyé ou reçu, tel que
 * l'onglet Meeshy du panneau d'ajout le propose. Ses octets ne se cherchent qu'au choix.
 */
data class ShareableFile(
    val attachmentId: String,
    val conversationId: String,
    val senderId: String?,
    val senderName: String?,
    val name: String,
    val mimeType: String,
    val fileUrl: String,
    val fileSize: Long,
    val kind: ConversationMediaKind,
    val passedAtMillis: Long,
    /** Servis avec les pièces de mes conversations : où elle est passée, et sa miniature. */
    val conversationTitle: String? = null,
    val thumbnailUrl: String? = null,
) {
    /** Ce que la ligne offre à la recherche, replié une fois : son nom, et qui l'a envoyé. */
    val folded: String = ComposerPanelQuery.haystack(name, senderName)

    /** Ce qui le reconnaît dans la zone des pièces jointes, pour le numéroter et le retirer. */
    val sourceKey: String get() = "attachment:$attachmentId"

    /** Un média d'une de mes publications (#24446) : il n'est passé par aucune conversation, son adresse est publique et le reste. */
    val isPublished: Boolean get() = conversationId.isEmpty()

    val isPdf: Boolean get() = mimeType.equals(PDF_MIME, ignoreCase = true) || extension == "pdf"

    val isArchive: Boolean get() = mimeType.lowercase(Locale.ROOT) in ARCHIVE_MIMES || extension in ARCHIVE_EXTENSIONS

    private val extension: String get() = name.substringAfterLast('.', "").lowercase(Locale.ROOT)

    /** L'extension, quand elle tient dans la pastille ; `null` : la pastille dit la famille. */
    val badge: String? get() = extension.uppercase(Locale.ROOT).takeIf { it.length in 1..BADGE_LENGTH }

    fun isSentBy(me: String?): Boolean = !me.isNullOrEmpty() && me.equals(senderId, ignoreCase = true)

    /** Son nom comme feuille d'un dossier à nous : jamais un chemin. */
    val leafName: String?
        get() = name.substringAfterLast('/').substringAfterLast('\\').trim().takeUnless { it.isEmpty() || it == "." || it == ".." }

    /** L'adresse gardée est signée et son échéance est passée ; une adresse non signée n'échoit pas. */
    fun isAddressExpired(nowMillis: Long): Boolean {
        val token = fileUrl.substringAfter(SIGNED_ROUTE, "").substringBefore('/')
        if (token.isEmpty()) return SIGNED_ROUTE in fileUrl
        val deadline = token.split('.').takeIf { it.size == SIGNED_PARTS }?.get(DEADLINE_PART)?.toLongOrNull() ?: return true
        return deadline * 1_000 <= nowMillis
    }

    companion object {
        /** Ce que [message] laisse re-joindre ailleurs : rien s'il est supprimé, protégé, ou illisible par le serveur. */
        fun of(message: ApiMessage): List<ShareableFile> {
            if (withholds(message)) return emptyList()
            return message.attachments.mapNotNull { it.asShareableFile(message) }
        }

        /** Rien ne sort de ce message : supprimé, protégé, ou illisible par le serveur. */
        fun withholds(message: ApiMessage): Boolean = message.deletedAt != null || !message.mayRejoinPieces()

        /** Un par fichier : même adresse, ou même nom et même taille. Le premier reste. */
        fun distinct(files: List<ShareableFile>): List<ShareableFile> {
            val addresses = mutableSetOf<String>()
            val sameFiles = mutableSetOf<Pair<String, Long>>()
            return files.filter { addresses.add(it.fileUrl) && sameFiles.add(it.name.lowercase(Locale.ROOT) to it.fileSize) }
        }

        private fun ApiMessage.mayRejoinPieces(): Boolean {
            val offer = exitOffer()
            return offer.offers(MessageExit.FORWARD) && offer.offers(MessageExit.SAVE) &&
                DeviceTranslationEligibility.serverReadsMessage(null, isEncrypted, encryptionMode)
        }

        /** Un vocal, un talkie ou une messagerie est un message, jamais un fichier : seul un son déclaré tel en est un. */
        private fun ApiMessageAttachment.asShareableFile(message: ApiMessage): ShareableFile? {
            val kind = ConversationMediaKind.ofMime(mimeType)
            val isFile = kind == ConversationMediaKind.DOCUMENT || (kind == ConversationMediaKind.AUDIO && audioKind == AudioKind.FILE.wire)
            val url = fileUrl
            if (!isFile || voicemailCallId != null || url.isNullOrEmpty()) return null
            val sender = message.sender
            return ShareableFile(
                attachmentId = id,
                conversationId = message.conversationId,
                senderId = sender?.resolvedUserId ?: message.senderId,
                senderName = sender?.name?.takeUnless { it.isBlank() || it == sender.id },
                name = originalName?.takeIf(String::isNotBlank) ?: fileName.orEmpty(),
                mimeType = mimeType.orEmpty(),
                fileUrl = url,
                fileSize = (fileSize ?: 0).toLong(),
                kind = kind,
                passedAtMillis = isoToEpochMillisOrNull(message.createdAt) ?: 0L,
            )
        }

        private const val PDF_MIME = "application/pdf"
        private const val BADGE_LENGTH = 4

        /** `/attachments/signed/<pièce>.<lecteur>.<échéance>.<mac>/…` (`readerFileSignature.ts`). */
        private const val SIGNED_ROUTE = "/attachments/signed/"
        private const val SIGNED_PARTS = 4
        private const val DEADLINE_PART = 2
        private val ARCHIVE_EXTENSIONS = setOf("zip", "rar", "7z", "gz", "tgz", "tar", "bz2", "xz")
        private val ARCHIVE_MIMES = setOf(
            "application/zip", "application/x-zip-compressed", "application/x-7z-compressed", "application/vnd.rar",
            "application/x-rar-compressed", "application/gzip", "application/x-gzip", "application/x-tar", "application/x-bzip2",
        )
    }
}

/**
 * Les puces de fichier de l'onglet Meeshy. Récents, PDF et Archives se lisent sur l'appareil ; les autres cherchent dans toutes
 * mes conversations par le serveur (#23090), [family] étant la famille qu'il filtre. [scenes] : les genres de MES publications
 * que la puce lit (#24446) ; elles ne passent par aucune conversation, et leur page est la leur.
 */
enum class ComposerFilesFilter(val isServed: Boolean = false, val family: String? = null, val scenes: Set<String> = emptySet()) {
    RECENTS,
    SCENES(scenes = setOf("story", "reel", "post")),
    STORIES(scenes = setOf("story")),
    REELS(scenes = setOf("reel")),
    POSTS(scenes = setOf("post")),
    CONVERSATIONS(isServed = true),
    MEDIA(isServed = true, family = "media"),
    AUDIOS(isServed = true, family = "audio"),
    DOCUMENTS(isServed = true, family = "document"),
    PDF,
    ARCHIVES,
    ;

    /** Une passerelle d'avant les familles sert tout : la page se filtre encore ici. */
    fun admits(file: ShareableFile): Boolean = when (this) {
        RECENTS, CONVERSATIONS -> true
        SCENES, STORIES, REELS, POSTS -> false
        MEDIA -> file.kind == ConversationMediaKind.VISUAL
        AUDIOS -> file.kind == ConversationMediaKind.AUDIO
        DOCUMENTS -> file.kind != ConversationMediaKind.VISUAL && file.kind != ConversationMediaKind.AUDIO
        PDF -> file.isPdf
        ARCHIVES -> file.isArchive
    }
}

/** Un repère de la poignée : un mois, et le premier fichier qui l'ouvre. */
data class ShareableFilesMark(val year: Int, val month: Int, val fileId: String) {
    val id: String get() = "%04d-%02d".format(Locale.ROOT, year, month)

    companion object {
        fun of(files: List<ShareableFile>, zone: ZoneId): List<ShareableFilesMark> = files.map { file ->
            val day = Instant.ofEpochMilli(file.passedAtMillis).atZone(zone)
            ShareableFilesMark(day.year, day.monthValue, file.attachmentId)
        }.distinctBy { it.id }
    }
}
