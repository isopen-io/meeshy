package me.meeshy.app.chat

import me.meeshy.sdk.model.MessageExit
import me.meeshy.sdk.model.sharpestFirst
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.viewer.ImageViewerAuthor

/**
 * One page of the fullscreen media gallery: the image [url] plus the optional
 * [caption] to overlay while it is on screen (the owning message's text) and the
 * optional author [senderName] / [createdAtIso] sent-timestamp of that message.
 * Port of iOS `ConversationMediaGalleryView`, whose bottom chrome surfaces each
 * media's author (name + `sentAt`) above the message-content caption. A media-only
 * message with no text has a null caption (no overlay); an author-less / undated
 * media (own outgoing image, missing timestamp) holds null for those too.
 */
public data class GalleryPage(
    val url: String,
    /**
     * Vignette basse résolution, portée séparément du plein format ([url]) — le
     * fond flou assumé pendant que le plein format charge (#3878), jamais
     * l'image affichée nette elle-même. `null` sans vignette disponible (média
     * chiffré, ancien format sans variantes).
     */
    val thumbnailUrl: String? = null,
    /** Les variantes de l'image, de la plus nette à la plus étroite : celle que la bulle montrait couvre l'attente (#26656). */
    val previewUrls: List<String> = emptyList(),
    val caption: String? = null,
    val senderName: String? = null,
    /** Le compte et la photo de l'auteur (point de présence vivant) ; `null` sans auteur nommé. */
    val author: ImageViewerAuthor? = null,
    val createdAtIso: String? = null,
    /** Author-authored accessibility description (`MessageAttachment.alt`, #6813); `null` falls back to the viewer's generic label. */
    val alt: String? = null,
    /**
     * A view-once or blurred piece (iOS `mediaExitGate`): shown because its own bubble
     * opened it, but never saved nor shared out of Meeshy.
     */
    val isProtected: Boolean = false,
    /**
     * La page peut-elle entrer au Kernel ? La même chose que sortir de Meeshy, sauf pour une photo chiffrée OUVERTE ici, qui
     * ne s'enregistre ni ne se partage mais que le coffre rescelle ([MessageExitOffer.mayBeKept], #24618).
     */
    val mayBeKept: Boolean = !isProtected,
    /**
     * Une pièce qui disparaît (vue unique, flou, flamme — #9574) : la visionneuse, fenêtre à part, s'exclut des
     * captures et ne copie rien dans le cache disque d'images tant qu'elle la montre.
     */
    val shieldsCapture: Boolean = false,
    /** Le message qui porte la pièce et la pièce elle-même : les actions du plein écran s'y appliquent (#21926). */
    val messageId: String? = null,
    val attachmentId: String? = null,
    /** La pièce vient d'une vue unique : fermer la visionneuse consomme son message (#26446). */
    val isViewOnce: Boolean = false,
)

/**
 * The fullscreen media gallery resolved for a conversation: every image across
 * every (non-deleted) message, flattened in conversation order as [pages], plus
 * the [startIndex] of the image the viewer tapped.
 *
 * Port of iOS `ConversationMediaGalleryView`, which pages across ALL of a
 * conversation's visual media — not just the tapped message's — so a single
 * swipe carries the viewer through the whole conversation. Android previously
 * scoped the viewer to one message; this widens it to the conversation.
 */
public data class ConversationGallery(
    val pages: List<GalleryPage>,
    val startIndex: Int,
) {
    /** The flat image URLs, one per page, in conversation order. */
    val imageUrls: List<String> get() = pages.map { it.url }

    /**
     * The per-page thumbnail URLs, positionally aligned with [imageUrls]; a page
     * with no thumbnail holds `null` (the viewer shows no blurred backdrop for
     * it — the sharp [imageUrls] entry is the only thing it ever renders).
     */
    val thumbnailUrls: List<String?> get() = pages.map { it.thumbnailUrl }

    /** The per-page lighter forms, sharpest first, positionally aligned with [imageUrls]; empty when the page has none. */
    val previewUrls: List<List<String>> get() = pages.map { it.previewUrls }

    /**
     * The per-page captions, positionally aligned with [imageUrls]; a page with
     * no caption holds `null` (the viewer shows no overlay for it).
     */
    val captions: List<String?> get() = pages.map { it.caption }

    /**
     * The per-page author names, positionally aligned with [imageUrls]; a page
     * whose owning message has no resolvable sender holds `null` (no author line).
     */
    val senderNames: List<String?> get() = pages.map { it.senderName }

    /** The per-page author faces, positionally aligned with [imageUrls]; `null` where no author is named. */
    val authorIdentities: List<ImageViewerAuthor?> get() = pages.map { it.author }

    /**
     * The per-page sent-timestamps (ISO-8601), positionally aligned with
     * [imageUrls]; a page whose owning message has no timestamp holds `null`.
     */
    val createdAtIsos: List<String?> get() = pages.map { it.createdAtIso }

    /**
     * The per-page author-authored accessibility descriptions, positionally
     * aligned with [imageUrls]; a page with no alt text holds `null` (the
     * viewer falls back to its generic localized image label).
     */
    val altTexts: List<String?> get() = pages.map { it.alt }

    /** Per page, whether the piece may leave Meeshy (save, share) — false for a protected one. */
    val exportable: List<Boolean> get() = pages.map { !it.isProtected }

    /** Per page, whether the piece may enter the Kernel ([GalleryPage.mayBeKept]). */
    val keepable: List<Boolean> get() = pages.map { it.mayBeKept }

    /** Android ne protège qu'une fenêtre entière : une seule page qui disparaît ferme celle de la visionneuse. */
    val shieldsCapture: Boolean get() = pages.any { it.shieldsCapture }

    /** Les vues uniques que cette visionneuse a montrées : sa fermeture les consomme. */
    val viewOnceMessageIds: Set<String> get() = pages.filter { it.isViewOnce }.mapNotNullTo(LinkedHashSet()) { it.messageId }

    /** True when the conversation carries no showable image — nothing to open. */
    val isEmpty: Boolean get() = pages.isEmpty()

    public companion object {
        /** Une page seule, celle d'une pièce ouverte hors de la galerie (la vidéo du fil) : ses actions visent cette pièce. */
        public fun ofPiece(url: String, messageId: String, attachmentId: String): ConversationGallery =
            ConversationGallery(pages = listOf(GalleryPage(url = url, messageId = messageId, attachmentId = attachmentId)), startIndex = 0)
    }
}

/**
 * Pure SSOT that flattens a conversation's bubbles into the fullscreen image
 * gallery and resolves where a tap lands.
 *
 * The flatten walks the bubbles in conversation order, concatenating each
 * non-deleted message's images (a deleted bubble contributes none — its media
 * must never resurface in the gallery). The [startIndex] is the flat position of
 * the tapped image: the running image count before the tapped message plus the
 * tapped [imageIndex] within it (clamped into the message's own bounds, so an
 * out-of-range or negative index never escapes the message). When the tapped
 * message is unknown, deleted, or carries no image, the gallery still opens on
 * the whole conversation from its first image rather than collapsing to nothing.
 *
 * A view-once or blurred message (iOS `galleryAttachments`) never joins the series
 * opened from another photo: its bubble hides it, and a swipe must not show it in
 * the clear. It enters only when its OWN bubble opened the viewer — then as a
 * non-exportable page — and never again once this reader has burnt it.
 *
 * A photo still waiting to upload is painted from its local preview; [sharpOf] hands its sanitized full-resolution copy
 * when one is ready (#15970) — the page then shows it sharp over the preview as backdrop. Never for a protected piece.
 *
 * Each page carries its owning message's text as the caption (trimmed, null when
 * blank) — every image of a multi-image message shares that one caption, exactly
 * as iOS's `captionMap` keys every attachment of a message to the message body.
 */
public object ConversationMediaGallery {

    private val EMPTY = ConversationGallery(emptyList(), 0)

    public fun of(
        messages: List<BubbleContent>,
        messageId: String,
        imageIndex: Int,
        sharpOf: (attachmentId: String) -> String? = { null },
    ): ConversationGallery {
        val pages = mutableListOf<GalleryPage>()
        var startIndex = 0
        var matched = false
        for (message in messages) {
            if (message.isDeleted) continue
            val isTapped = message.messageId == messageId
            val isProtected = message.isProtectedMedia
            if (isProtected && (!isTapped || message.isViewOnceOpenedByMe)) continue
            val images = message.images
            if (!matched && isTapped && images.isNotEmpty()) {
                startIndex = pages.size + imageIndex.coerceIn(0, images.lastIndex)
                matched = true
            }
            val caption = message.text.trim().ifBlank { null }
            val senderName = message.senderName?.trim()?.ifBlank { null }
            val author = senderName?.let {
                ImageViewerAuthor(
                    userId = message.senderProfile?.userId?.takeUnless { message.isOutgoing },
                    avatarUrl = message.senderAvatarUrl,
                )
            }
            val createdAtIso = message.createdAtIso?.trim()?.ifBlank { null }
            images.forEach {
                val sharp = if (isProtected || it.isBlurred || it.isViewOnce || !it.url.startsWith(LOCAL_SCHEME)) null else sharpOf(it.attachmentId)
                pages.add(
                    GalleryPage(
                        url = sharp ?: it.url,
                        thumbnailUrl = if (sharp != null) it.thumbnailUrl ?: it.url else it.thumbnailUrl,
                        previewUrls = it.variants.sharpestFirst(),
                        caption = caption,
                        senderName = senderName,
                        author = author,
                        createdAtIso = createdAtIso,
                        alt = it.alt,
                        isProtected = isProtected || !message.exitOffer.offers(MessageExit.SAVE),
                        mayBeKept = !isProtected && message.exitOffer.mayBeKept,
                        shieldsCapture = isProtected || message.exitOffer.capture.shieldsCapture(),
                        messageId = message.messageId,
                        attachmentId = it.attachmentId,
                        isViewOnce = message.isViewOnce,
                    ),
                )
            }
        }
        if (pages.isEmpty()) return EMPTY
        return ConversationGallery(pages, startIndex.coerceIn(0, pages.lastIndex))
    }
}

private const val LOCAL_SCHEME = "file://"

private val BubbleContent.isProtectedMedia: Boolean
    get() = isViewOnce || isBlurred || blurReveal != null
