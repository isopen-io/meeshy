package me.meeshy.ui.component.bubble

import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.link.LinkPreviewParser
import me.meeshy.sdk.model.contentcard.ContentLinkDisplayText
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.AttachmentPieceClass
import me.meeshy.sdk.model.ContentExitLaw
import me.meeshy.sdk.model.contentExitLaw
import me.meeshy.sdk.model.declaredProtection
import me.meeshy.sdk.model.isEndToEndBlob
import me.meeshy.sdk.model.ApiMessageReplyPreview
import me.meeshy.sdk.model.EndToEndRegime
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.QuotedNoticeText
import me.meeshy.sdk.model.isProtected
import me.meeshy.sdk.model.link.MessageLinkExposure
import me.meeshy.sdk.model.media.QuotedMediaFace
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind
import me.meeshy.sdk.util.resolveMediaUrl

/**
 * Ce que la citation d'une réponse affiche : le texte servi, la nature du média cité,
 * sa vignette et son auteur.
 */
internal data class BubbleQuotedReply(
    val text: String?,
    val isDeleted: Boolean,
    val mediaKind: ReplyMediaKind,
    val thumbnailUrl: String?,
    val senderName: String?,
    /** Le vocal cité jouable, avec sa piste servie ; `null` pour tout autre média et pour un cité protégé ou éphémère. */
    val audio: BubbleAudio? = null,
    /**
     * Le contenu Meeshy (post, réel, story, humeur, lien suivi) que porte le message cité : répondre à un
     * message-carte montre la carte dans la citation, la réponse dessous, comme une image citée (iOS
     * `QuotedReplyPresentation.contentCard(for:)`). Le [text] a alors perdu l'adresse que la carte remplace.
     */
    val contentLink: ContentLinkTarget? = null,
)

/**
 * Le SEUL constructeur de la citation côté Android — miroir de
 * `APIMessageReplyTo.toReplyReference(currentUserId:preferredLanguages:)` (iOS), qui décide
 * protection et Prisme au même endroit.
 *
 * - Un message cité PROTÉGÉ (vue unique, flouté, chiffré — [ApiMessageReplyPreview.isProtected])
 *   ne republie rien : le texte devient le placeholder iOS (« 👁️ 🖼️ », « 🌫️ 💬 », « 🔒 🎵 »),
 *   et aucune vignette ni URL du média ne part.
 * - Sinon le texte est élu par le Prisme du lecteur ; une traduction chiffrée n'est pas une
 *   traduction et se saute ; aucune traduction servie ⇒ l'original.
 * - Un média cité sans texte dit ce qu'il porte (#6122) : la transcription d'un vocal, le nom d'un fichier.
 * - L'auteur retombe sur `sender.displayName`, puis `username`.
 */
internal object BubbleQuotedReplyBuilder {

    fun build(
        reply: ApiMessageReplyPreview?,
        preferences: LanguageResolver.ContentLanguagePreferences,
        mediaBaseUrl: String?,
        viewerId: String? = null,
        noticeLanguage: String? = null,
    ): BubbleQuotedReply? {
        if (reply == null) return null
        val senderName = listOf(reply.senderDisplayName, reply.sender?.displayName, reply.sender?.username)
            .firstOrNull { !it.isNullOrBlank() }
        if (reply.deletedAt != null) {
            return BubbleQuotedReply(
                text = null,
                isDeleted = true,
                mediaKind = ReplyMediaKind.None,
                thumbnailUrl = null,
                senderName = senderName,
            )
        }
        // #17441 — un avis cité se dit dans la langue du lecteur, de son point de vue ; illisible ⇒ son `content`.
        QuotedNoticeText.of(reply.notice, viewerId, noticeLanguage)?.let { text ->
            return BubbleQuotedReply(
                text = text,
                isDeleted = false,
                mediaKind = ReplyMediaKind.None,
                thumbnailUrl = null,
                senderName = senderName,
            )
        }
        // #13106 — un blob chiffré de bout en bout ne se cite ni en vignette ni en fichier.
        val attachments = reply.attachments.orEmpty().filterNot { it.isEndToEndBlob }
        val representative = representativeOf(reply, attachments)
        if (reply.isProtected) {
            return BubbleQuotedReply(
                text = protectedPlaceholder(reply, representative),
                isDeleted = false,
                mediaKind = ReplyMediaKind.None,
                thumbnailUrl = null,
                senderName = senderName,
            )
        }
        val face = representative?.let { QuotedMediaFace.of(it.mimeType) } ?: QuotedMediaFace.None
        val served = servedText(reply, preferences)
        val card = quotedContentLink(reply, representative)
        val voice = ordinaryVoice(reply, representative, preferences, mediaBaseUrl)
        return BubbleQuotedReply(
            text = card?.let { (url, _) -> ContentLinkDisplayText.hiding(url, served) }
                ?: served.ifBlank { pieceText(reply, representative, voice).orEmpty() },
            isDeleted = false,
            mediaKind = when (face) {
                QuotedMediaFace.Image -> ReplyMediaKind.Image
                QuotedMediaFace.Video -> ReplyMediaKind.Video
                QuotedMediaFace.File -> if (representative?.isQuotedAudio == true) ReplyMediaKind.Audio else ReplyMediaKind.File
                QuotedMediaFace.None -> ReplyMediaKind.None
            },
            thumbnailUrl = representative
                ?.takeUnless { it.declaredProtection == true }
                ?.let { face.thumbnail(it.thumbnailUrl, it.fileUrl, pieceProtected = it.isProtected) }
                ?.let { resolveMediaUrl(it, mediaBaseUrl) },
            senderName = senderName,
            audio = voice?.takeIf { it.isPlayable },
            contentLink = card?.second,
        )
    }

    /**
     * Le premier lien de contenu Meeshy du texte ORIGINAL du cité, et son adresse. Jamais pour un média cité (il garde
     * sa face), et seulement quand la loi de la bulle ([MessageLinkExposure], #19120) laisse sortir ses liens : un
     * auteur sans compte ou un cité de bout en bout garde son adresse en texte, et le serveur n'apprend pas quel contenu
     * il citait. Un cité protégé n'arrive pas jusqu'ici.
     */
    private fun quotedContentLink(
        reply: ApiMessageReplyPreview,
        representative: ApiMessageAttachment?,
    ): Pair<String, ContentLinkTarget>? {
        if (representative != null || reply.linkExposure != MessageLinkExposure.OPEN) return null
        return LinkPreviewParser.urls(reply.content).firstNotNullOfOrNull { url -> ContentLinkTarget.of(url)?.let { url to it } }
    }

    /** Fermé par défaut, comme la bulle et iOS (`authorIsAnonymous`) : sans auteur servi ni type prouvé, le cité est inerte. */
    private val ApiMessageReplyPreview.linkExposure: MessageLinkExposure
        get() = MessageLinkExposure.of(
            senderHasAccount = sender?.hasAccount == true,
            readOnlyOnDevice = isEncrypted == true || EndToEndRegime.isEndToEnd(encryptionMode),
        )

    /**
     * Le vocal cité : la pièce représentative, si elle est un vocal ORDINAIRE d'un message ordinaire ([letsPieceSpeak]).
     * Sa piste et sa transcription sont celles du Prisme, d'une seule élection ; la citation le joue quand il est adressable.
     */
    private fun ordinaryVoice(
        reply: ApiMessageReplyPreview,
        representative: ApiMessageAttachment?,
        preferences: LanguageResolver.ContentLanguagePreferences,
        mediaBaseUrl: String?,
    ): BubbleAudio? {
        if (!reply.letsPieceSpeak) return null
        val voice = representative?.takeIf { it.isQuotedAudio && !it.isProtected } ?: return null
        return BubbleAttachmentBuilder.buildAudio(voice, preferences, mediaBaseUrl)
    }

    /**
     * La pièce d'un message qui disparaît ne dit rien d'elle : ni transcription, ni piste, ni nom. C'est [ContentExitLaw]
     * qui le juge, sur le message et toutes ses pièces : la date d'un éphémère n'est servie qu'une fois son décompte lancé.
     */
    private val ApiMessageReplyPreview.letsPieceSpeak: Boolean
        get() = contentExitLaw.nature == ContentExitLaw.Nature.ORDINARY

    /** Sans texte, ce que dit la pièce citée ([QuotedPieceText]) ; rien d'une pièce protégée ou d'un message éphémère. */
    private fun pieceText(reply: ApiMessageReplyPreview, piece: ApiMessageAttachment?, voice: BubbleAudio?): String? {
        if (voice != null) return QuotedPieceText.of(voice)
        if (piece == null || piece.isProtected || !reply.letsPieceSpeak) return null
        val name = piece.originalName?.takeIf { it.isNotBlank() } ?: piece.fileName
        return when (AttachmentPieceClass.classify(piece.mimeType, name)) {
            AttachmentPieceClass.File, AttachmentPieceClass.Contact -> QuotedPieceText.ofFile(piece.mimeType, name)
            else -> null
        }
    }

    private fun representativeOf(
        reply: ApiMessageReplyPreview,
        attachments: List<ApiMessageAttachment>,
    ): ApiMessageAttachment? {
        val named = reply.attachmentReplyTo?.attachmentId
        if (named != null) return attachments.firstOrNull { it.id == named }
        return QuotedMediaFace.representativeIndex(attachments.map { it.mimeType })?.let(attachments::get)
    }

    private fun servedText(
        reply: ApiMessageReplyPreview,
        preferences: LanguageResolver.ContentLanguagePreferences,
    ): String {
        val readable = reply.translations.orEmpty().filter { it.isEncrypted != true }
        return LanguageResolver
            .preferredTranslation(readable, preferences, reply.originalLanguage, ContentKind.MESSAGE)
            ?.translatedContent
            ?: reply.content
    }

    private fun protectedPlaceholder(
        reply: ApiMessageReplyPreview,
        representative: ApiMessageAttachment?,
    ): String {
        val flags = reply.effectFlags ?: 0L
        val protectionIcon = when {
            reply.isViewOnce == true || (flags and MessageEffectFlags.VIEW_ONCE) != 0L -> "👁️"
            reply.isBlurred == true || (flags and MessageEffectFlags.BLURRED) != 0L -> "🌫️"
            else -> "🔒"
        }
        return "$protectionIcon ${contentTypeIcon(representative?.mimeType)}"
    }

    private fun contentTypeIcon(mimeType: String?): String = when {
        mimeType == null -> "💬"
        mimeType.startsWith("image/") -> "🖼️"
        mimeType.startsWith("video/") -> "🎬"
        mimeType.startsWith("audio/") -> "🎵"
        mimeType == "application/x-location" -> "📍"
        else -> "📎"
    }

    private val ApiMessageAttachment.isQuotedAudio: Boolean
        get() = mimeType?.startsWith("audio/") == true
}

/** La fiche de l'auteur cité : jamais pour soi, un message supprimé ni un auteur sans compte (rien à ouvrir). */
internal fun quotedAuthorProfile(
    reply: ApiMessageReplyPreview?,
    senderName: String?,
    currentUserId: String?,
): me.meeshy.sdk.model.profile.ProfileSheetUser? {
    if (reply == null || reply.deletedAt != null) return null
    val userId = reply.authorUserId?.takeIf { it.isNotBlank() } ?: return null
    if (userId == currentUserId) return null
    return me.meeshy.sdk.model.profile.ProfileSheetUser(
        userId = userId,
        username = reply.sender?.username ?: senderName.orEmpty(),
        displayName = senderName,
        avatarUrl = reply.authorAvatarUrl,
    )
}
