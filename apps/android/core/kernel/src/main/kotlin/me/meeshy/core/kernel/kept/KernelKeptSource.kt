package me.meeshy.core.kernel.kept

import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import me.meeshy.core.kernel.keep.KernelKeepAddress
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.sdk.model.ApiAttachmentTranslation
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.AttachmentPieceClass
import me.meeshy.sdk.model.AttachmentProtection
import me.meeshy.sdk.model.AttachmentProtectionVerdict
import me.meeshy.sdk.model.ContentExitLaw
import me.meeshy.sdk.model.ConversationEventDeltas
import me.meeshy.sdk.model.EffectiveAudioTrack
import me.meeshy.sdk.model.MessageSegment
import me.meeshy.sdk.model.MessageTextParser
import me.meeshy.sdk.model.contentExitLaw
import me.meeshy.sdk.model.declaresBlur
import me.meeshy.sdk.model.declaresViewOnce
import me.meeshy.sdk.model.holdsBlur
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.mayHoldLivePlace
import me.meeshy.sdk.model.poll.PollReading
import me.meeshy.sdk.model.poll.PollResults
import me.meeshy.sdk.model.poll.PollView
import me.meeshy.sdk.model.quotesProtectedContent
import me.meeshy.sdk.model.sticker.ref.PackStickerRef
import me.meeshy.sdk.model.sticker.ref.StickerRef
import me.meeshy.sdk.model.sticker.ref.UserStickerRef
import me.meeshy.sdk.model.text.LinkDisplayLaw
import me.meeshy.sdk.model.text.TextBlock
import me.meeshy.sdk.model.text.TextBlocks

/** Un instant gardé : `YYYY-MM-DDTHH:MM:SS.mmmZ`, la seule forme que le contrat accepte. */
internal object KernelKeptInstant {
    private val FORMAT = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).withZone(ZoneOffset.UTC)

    fun of(epochMs: Long): String = FORMAT.format(Instant.ofEpochMilli(epochMs))

    fun of(served: String?): String? = isoToEpochMillisOrNull(served)?.let(::of)
}

/**
 * Tout ce que l'app sait d'un message au moment du geste (#26055, miroir de `KernelKeptSource` d'iOS) : rien d'arrivé après
 * n'entre dans la copie. [recheck] relit le portillon sur l'état LOCAL, avant de lire les fichiers puis juste avant la
 * validation ; il ne dépend d'aucun écran.
 */
public data class KernelKeptSource(
    public val message: ApiMessage,
    /** L'auteur tel que l'écran le nomme. */
    public val authorName: String,
    /** Le message cité, quand le fil l'a en mémoire. */
    public val quoted: ApiMessage? = null,
    /** Les réponses du sondage telles que l'écran les montre ; `null` : il ne les a pas, ou ce n'en est pas un ([lacksPoll]). */
    public val poll: PollResults? = null,
    /** Relit les réponses d'un sondage que l'écran n'a pas encore, comme un fichier du message (#26612). */
    public val readPoll: suspend () -> PollReading,
    /** Le prisme du lecteur, ordonné. */
    public val preferredLanguages: List<String> = emptyList(),
    public val conversationTitle: String? = null,
    public val conversationType: String? = null,
    public val wasE2EE: Boolean = false,
    /** L'adresse entière d'un média servi. */
    internal val resolve: (String) -> String,
    /** Ce son est-il déjà sur l'appareil ? */
    internal val isOnDevice: (String) -> Boolean,
    public val recheck: suspend () -> KernelKeptRefusal?,
) {
    /** Un sondage sans ses options n'en est pas la copie : elles viennent, ou rien ne se garde. */
    public val lacksPoll: Boolean get() = poll?.options.isNullOrEmpty() && message.messageType.lowercase() == POLL_TYPE

    override fun toString(): String = "KernelKeptSource"

    private companion object {
        const val POLL_TYPE = "poll"
    }
}

/** Le corps d'un message gardé et ses fichiers, un par pièce, dans le même ordre. */
public class KernelKeptComposed(
    public val message: KernelKeptMessage,
    public val files: List<KernelKeepRequest>,
    /** Le visage de l'auteur tel que l'écran le montre : à prendre sur l'appareil, jamais à télécharger. */
    public val portrait: KernelKeepRequest? = null,
)

/** Fige un message d'un seul tenant : une règle par nature de message (conception D2). Pur : aucun réseau. */
public object KernelKeptComposer {
    /** La langue d'un message qui n'en déclare pas, comme partout dans l'app. */
    private const val UNDECLARED_LANGUAGE = "fr"

    public fun compose(source: KernelKeptSource, nowEpochMs: Long): KernelKeptComposed {
        val message = source.message
        val links = KernelKeptLinks(message.trackedLinkMap)
        val pieces = pieces(source, links)
        val kept = KernelKeptMessage(
            keptAt = KernelKeptInstant.of(nowEpochMs),
            sentAt = KernelKeptInstant.of(message.createdAt).orEmpty(),
            editedAt = KernelKeptInstant.of(message.editedAt).takeIf { message.isEdited },
            messageType = message.messageType,
            text = text(message, links),
            author = author(source),
            pieces = pieces.map { it.piece },
            sticker = sticker(message),
            place = place(message),
            poll = source.poll?.let { poll(it, nowEpochMs) },
            quote = quote(source, links),
            forward = message.forwardedFrom?.let { KernelKeptForward(filled(it.sender?.displayName) ?: filled(it.sender?.username)) },
            ref = KernelKeptOrigin(message.conversationId, message.id, source.wasE2EE, filled(source.conversationTitle), source.conversationType),
        )
        val portrait = message.sender?.resolvedAvatar?.let { file(it, null, null, source) }?.takeIf { it.url.isNotEmpty() }
        return KernelKeptComposed(kept, pieces.map { it.file }, portrait)
    }

    private fun filled(text: String?): String? = text?.takeIf { it.isNotBlank() }

    private fun languageOf(message: ApiMessage): String = filled(message.originalLanguage) ?: UNDECLARED_LANGUAGE

    // Texte, auteur, citation

    private fun text(message: ApiMessage, links: KernelKeptLinks): KernelKeptText? {
        val content = filled(message.content) ?: return null
        val translations = message.translations.filter { it.isEncrypted != true }
            .mapNotNull { served -> filled(served.translatedContent)?.let { KernelKeptTranslation(served.targetLanguage, links.restored(it)) } }
        return KernelKeptText(links.restored(content), languageOf(message), translations)
    }

    private fun author(source: KernelKeptSource): KernelKeptAuthor {
        val sender = source.message.sender
        if (sender?.isAnonymous == true) return KernelKeptAuthor(source.authorName, isGuest = true)
        return KernelKeptAuthor(source.authorName, userId = sender?.resolvedUserId, username = filled(sender?.username ?: sender?.user?.username))
    }

    private fun quote(source: KernelKeptSource, links: KernelKeptLinks): KernelKeptQuote? {
        val message = source.message
        message.postReplyTo?.let { target ->
            return target.moodEmoji?.let { KernelKeptQuote(KernelKeptQuote.MOOD, emoji = it) } ?: KernelKeptQuote(KernelKeptQuote.STORY)
        }
        if (message.storyReplyToId != null) return KernelKeptQuote(KernelKeptQuote.STORY)
        val reply = message.replyTo ?: return null
        val real = source.quoted?.takeIf { it.id == reply.id }
        if (!mayLeave(message, real)) return KernelKeptQuote(KernelKeptQuote.MESSAGE, withheld = true)
        val author = filled(reply.senderDisplayName) ?: filled(reply.sender?.displayName) ?: filled(reply.sender?.username)
        return KernelKeptQuote(
            KernelKeptQuote.MESSAGE, author = author, sentAt = KernelKeptInstant.of(real?.createdAt), text = filled(reply.content)?.let(links::restored),
        )
    }

    /** Fermé par défaut : une citation dont le fil ne dit pas la nature ne prouve pas qu'elle est ordinaire. */
    private fun mayLeave(message: ApiMessage, real: ApiMessage?): Boolean {
        val reply = message.replyTo ?: return false
        if (reply.deletedAt != null || message.quotesProtectedContent) return false
        if (real != null) {
            return real.deletedAt == null && real.contentExitLaw.nature == ContentExitLaw.Nature.ORDINARY && !real.holdsBlur && !real.isCiphertext
        }
        return AttachmentProtection.verdict(reply.isViewOnce, reply.isBlurred, reply.effectFlags) == AttachmentProtectionVerdict.Open
    }

    // Lieu, sondage, sticker

    private fun ApiMessageAttachment.isPin() = AttachmentPieceClass.classify(mimeType, fileName) == AttachmentPieceClass.Location

    private fun place(message: ApiMessage): KernelKeptPlace? {
        message.location?.let { return KernelKeptPlace(it.latitude, it.longitude, filled(it.name), filled(it.address), it.category) }
        val pin = message.attachments.firstOrNull { it.isPin() } ?: return null
        return KernelKeptPlace(pin.latitude ?: return null, pin.longitude ?: return null)
    }

    /** Les comptes que l'écran montrait, et mon choix ; jamais qui a voté. */
    private fun poll(poll: PollResults, nowEpochMs: Long): KernelKeptPoll = KernelKeptPoll(
        question = poll.question,
        options = poll.options.map { KernelKeptPoll.Option(it.text, it.votes.toLong(), mine = it.id in poll.myOptionIds) },
        closedAt = if (PollView.isOpen(poll, nowEpochMs)) null else KernelKeptInstant.of(poll.closedAt ?: poll.closesAt),
    )

    private fun ref(message: ApiMessage): StickerRef? = StickerRef.read(message.servedSticker?.ref)

    private fun sticker(message: ApiMessage): KernelKeptSticker? = message.servedSticker?.let {
        val ref = ref(message)
        KernelKeptSticker(ref, filled(it.emoji), filled((ref as? PackStickerRef)?.alt))
    }

    /** Un sticker de pack, un emoji ou une image de fournisseur se garde par sa RÉFÉRENCE : son image n'est pas à la personne. */
    private fun keepsFiles(message: ApiMessage): Boolean = ref(message).let { it == null || it is UserStickerRef }

    // Pièces

    private class Placed(val piece: KernelKeptPiece, val file: KernelKeepRequest)

    private fun pieces(source: KernelKeptSource, links: KernelKeptLinks): List<Placed> {
        if (!keepsFiles(source.message)) return emptyList()
        val originals = source.message.attachments.filterNot { it.isPin() }
        return originals.map { original(it, source, links) } + originals.mapIndexedNotNull { rank, attachment -> translatedTrack(attachment, rank, source) }
    }

    private fun original(attachment: ApiMessageAttachment, source: KernelKeptSource, links: KernelKeptLinks): Placed {
        val transcript = transcript(attachment, links)
        val name = filled(attachment.originalName) ?: filled(attachment.fileName)
        val piece = KernelKeptPiece(
            role = KernelKeptPiece.ORIGINAL, offset = 0, size = 0, mimeType = attachment.mimeType.orEmpty(), name = name, language = transcript?.language,
            width = measured(attachment.width), height = measured(attachment.height), durationMs = measured(attachment.duration),
            alt = alt(attachment, links), transcript = transcript,
        )
        return Placed(piece, file(attachment.fileUrl, name, attachment.mimeType, source))
    }

    private fun measured(value: Int?): Long? = value?.takeIf { it > 0 }?.toLong()

    private fun alt(attachment: ApiMessageAttachment, links: KernelKeptLinks): KernelKeptCaption? {
        val text = filled(attachment.alt) ?: return null
        val translations = attachment.altTranslations.orEmpty().toSortedMap()
            .mapNotNull { (language, served) -> filled(served.text)?.let { KernelKeptTranslation(language, links.restored(it)) } }
        return KernelKeptCaption(links.restored(text), attachment.altLanguage, translations.takeIf { it.isNotEmpty() })
    }

    private fun transcript(attachment: ApiMessageAttachment, links: KernelKeptLinks): KernelKeptCaption? {
        val served = attachment.transcription ?: return null
        val text = filled(served.text) ?: filled(served.transcribedText) ?: return null
        val translations = attachment.translations.orEmpty().toSortedMap()
            .mapNotNull { (language, track) -> filled(track.transcription)?.let { KernelKeptTranslation(language, links.restored(it)) } }
        return KernelKeptCaption(links.restored(text), served.language, translations.takeIf { it.isNotEmpty() })
    }

    /** La piste que la personne écoute, et seulement si elle est déjà sur l'appareil. */
    private fun translatedTrack(attachment: ApiMessageAttachment, rank: Int, source: KernelKeptSource): Placed? {
        if (AttachmentPieceClass.classify(attachment.mimeType, attachment.fileName) != AttachmentPieceClass.Audio) return null
        val tracks = attachment.translations.orEmpty().filterValues { filled(it.url) != null }
        val elected = EffectiveAudioTrack.resolve(
            manualOverride = null,
            originalLanguage = EffectiveAudioTrack.originLanguage(attachment.transcription?.language, languageOf(source.message)),
            preferredLanguages = source.preferredLanguages,
            availableLanguages = tracks.keys.toList(),
        ) ?: return null
        val (language, track) = tracks.entries.first { it.key.equals(elected, ignoreCase = true) }
        val mime = mimeType(track)
        val file = file(track.url, null, mime, source)
        if (file.url.isEmpty() || !source.isOnDevice(file.url)) return null
        val piece = KernelKeptPiece(
            role = KernelKeptPiece.TRANSLATED_AUDIO, offset = 0, size = 0, mimeType = mime, of = rank, language = language, durationMs = measured(track.durationMs),
        )
        return Placed(piece, file)
    }

    private fun mimeType(track: ApiAttachmentTranslation): String = when (track.format?.lowercase(Locale.ROOT)) {
        "wav" -> "audio/wav"
        "ogg", "opus" -> "audio/ogg"
        "m4a", "mp4", "aac" -> "audio/mp4"
        else -> "audio/mpeg"
    }

    /** Une adresse que le SERVEUR sert ne désigne jamais un fichier de l'appareil : vide, la lecture se refuse. */
    private fun file(served: String?, name: String?, mimeType: String?, source: KernelKeptSource): KernelKeepRequest {
        val url = filled(served)?.let(source.resolve)?.takeIf(KernelKeepAddress::isFetchable).orEmpty()
        return KernelKeepRequest(url, KernelKeepSource.CONVERSATION, name = name, mimeType = mimeType)
    }
}

/**
 * **Les liens suivis redeviennent l'adresse d'origine** : `m+jeton` et `…/l/jeton` disent à Meeshy qui ouvre quoi. Une copie
 * gardée n'en porte aucun ; un jeton inconnu reste écrit, et le lecteur ne l'ouvre pas. Le texte se lit de gauche à droite,
 * comme l'app en fait des liens : du code, un e-mail ou l'adresse d'un autre domaine passent en entier, sans changer. Une
 * adresse s'arrête avant une marque d'emphase collée à un autre lien ; sans `https://`, elle s'arrête aussi à son nom de
 * domaine, sauf si `/`, `?` ou `#` la suit. Mêmes morceaux et mêmes cas que l'iPhone et le web
 * (`kernel-kept-links.vectors.json`).
 */
public class KernelKeptLinks(tokensByAddress: Map<String, String>) {
    private val addresses = buildMap { tokensByAddress.forEach { (address, token) -> putIfAbsent(token, address) } }

    public fun restored(text: String): String =
        if (addresses.isEmpty()) text else LINKS.replace(text) { link -> tokenOf(link)?.let(addresses::get) ?: link.value }

    public companion object {
        private const val FENCE = """(?:^|\n)[ \t]{0,3}```[ \t]*[A-Za-z0-9_+#.-]*[ \t]*(?=\n)[\s\S]*?(?:\n[ \t]{0,3}```[ \t]*(?=\n|$)|$)"""
        private const val CODE = """`[^`\n]+`"""
        private const val CLOSING = """(?:\*+|~~+|__+)(?:m\+|https?://|www\.)"""
        private const val LABEL = "[A-Za-z0-9-]*(?:(?!$CLOSING)_[A-Za-z0-9-]*)*"
        private const val DOMAIN = "(?=[A-Za-z0-9_-])$LABEL(?:\\.(?=[A-Za-z0-9_-])$LABEL)+"
        private const val EMAIL = """(?<![\p{L}\p{N}_.+-])[\p{L}\p{N}_.+-]+@""" + DOMAIN
        private const val HTTP = """(?:(?<![@A-Za-z0-9_])|(?<=__))https?://"""
        private const val WWW = """(?:(?<![\p{L}\p{N}_./@-])|(?<=__))www\."""
        private const val MEESHY = """(?:[A-Za-z0-9-]+\.)*[mM][eE][eE][sS][hH][yY]\.[mM][eE]\.?(?::[0-9]+)?/[lL]/"""
        private const val TOKEN = "($LABEL(?<=[A-Za-z0-9]))"
        private const val AFTER_CHARS = """[A-Za-z0-9.:/?#@!$&'+,;=%-]*"""
        private const val AFTER = "(?:(?=[/?#])$AFTER_CHARS(?:(?!$CLOSING)_$AFTER_CHARS)*(?<=[A-Za-z0-9/=&%+$-]))?"
        private const val REST = "$AFTER_CHARS(?:(?!$CLOSING)[*_~]$AFTER_CHARS)*"
        private const val TAIL = "$REST(?:(?:\\($REST\\)|\\[$REST\\])$REST)*"
        private const val TRACKED = "(?:$HTTP(?:[A-Za-z0-9_.~!$&'+,;=:%-]*@)?|$WWW)$MEESHY$TOKEN$AFTER"
        private const val SHORT = """(?<![A-Za-z0-9])m\+""" + TOKEN
        private const val OTHER = "(?:$HTTP$TAIL|$WWW$DOMAIN(?:(?=[/?#])$TAIL)?)"

        private val LINKS = Regex(listOf(FENCE, CODE, EMAIL, TRACKED, SHORT, OTHER).joinToString("|"))
        private val TRACKED_ADDRESS = Regex(TRACKED)

        private fun tokenOf(link: MatchResult): String? = link.groupValues.drop(1).firstOrNull(String::isNotEmpty)

        /**
         * Un lien suivi que la carte ne connaissait pas : le texte s'affiche alors sans lien. C'est l'analyseur de l'écran qui
         * répond : une seconde lecture du texte laisserait passer ce que lui ouvre.
         */
        public fun tracks(text: String): Boolean = TextBlocks.parse(text).flatMap(::written).any { words ->
            MessageTextParser.parse(words, validUsernames = emptySet()).any(::opensTracked)
        }

        private fun written(block: TextBlock): List<String> = when (block) {
            is TextBlock.Code -> emptyList()
            is TextBlock.ListBlock -> block.items
            is TextBlock.Paragraph -> listOf(block.text)
            is TextBlock.Heading -> listOf(block.text)
            is TextBlock.Quote -> listOf(block.text)
        }

        private fun opensTracked(segment: MessageSegment): Boolean = when (segment) {
            is MessageSegment.MeeshyTokenLink -> true
            is MessageSegment.UrlLink -> TRACKED_ADDRESS.matchesAt(segment.url, 0)
            is MessageSegment.Link -> LinkDisplayLaw.resolve(segment.written, trackedLinks = null).let { it.isTracked || TRACKED_ADDRESS.matchesAt(it.url, 0) }
            is MessageSegment.Text, is MessageSegment.Code, is MessageSegment.MentionLink, is MessageSegment.HashtagLink -> false
        }
    }
}

/** Les faits d'un message, lus dans sa fiche LOCALE ; [message] absent : il n'est plus là. */
public fun KernelKeptFacts.Companion.reading(message: ApiMessage?, isSent: Boolean, hasAccess: Boolean, nowEpochMs: Long): KernelKeptFacts {
    val isViewOnce = message != null && ConversationEventDeltas.holdsViewOnce(message)
    return KernelKeptFacts(
        messageType = message?.messageType.orEmpty(),
        messageSource = message?.let { it.messageSource ?: "user" }.orEmpty(),
        isDeleted = message == null || message.deletedAt != null,
        hasExpired = message?.expiresAt?.let { (isoToEpochMillisOrNull(it) ?: 0L) <= nowEpochMs } ?: false,
        hasAccess = hasAccess,
        isEphemeral = message != null && !isViewOnce && message.contentExitLaw.nature != ContentExitLaw.Nature.ORDINARY,
        isViewOnce = isViewOnce,
        isBlurred = message?.holdsBlur == true,
        hasProtectedPiece = message?.attachments.orEmpty().any { it.declaresViewOnce || it.declaresBlur || it.sealedProtectionUnknown },
        hasLivePlace = message?.mayHoldLivePlace == true,
        isSent = isSent,
        // Le fichier d'une pièce chiffrée n'est pas en clair sur l'appareil : elle se garde seule, ouverte ici (#24618).
        isDecrypted = message != null && !message.isCiphertext && message.attachments.none { it.isEncrypted == true || it.openedOnDevice },
    )
}

/**
 * Le portillon relu sur la fiche STOCKÉE, qui ne porte jamais le clair d'un message chiffré : ce qui était lisible au geste
 * l'est resté, tout le reste se relit.
 */
public fun KernelKeptGate.recheck(stored: ApiMessage?, hasAccess: Boolean, nowEpochMs: Long): KernelKeptRefusal? =
    refusal(KernelKeptFacts.reading(stored, isSent = true, hasAccess, nowEpochMs).copy(isDecrypted = true))
