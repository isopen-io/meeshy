package me.meeshy.app.chat.export

import android.content.Context
import android.graphics.Bitmap
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import me.meeshy.app.chat.LinkPreviewStore
import me.meeshy.sdk.link.LinkMetadata
import me.meeshy.sdk.link.LinkPreviewOutcome
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.contentcard.ContentCard
import me.meeshy.sdk.model.contentcard.ContentCardVisual
import me.meeshy.sdk.model.contentcard.ContentLinkCardState
import me.meeshy.sdk.model.deeplink.ContentLinkTarget
import me.meeshy.sdk.model.imagine.CardKind
import me.meeshy.sdk.util.resolveMediaUrl
import me.meeshy.ui.component.contentcard.ContentLinkCards

/**
 * Un site externe ne se demande que si l'utilisateur veut des aperçus et que l'échange n'est pas scellé ([sealed] : chiffré de bout
 * en bout, ou d'un auteur sans compte). Un contenu Meeshy garde sa carte dans tous les cas (#26089).
 */
internal fun mayAskSite(prefersPreviews: Boolean, sealed: Boolean): Boolean = prefersPreviews && !sealed

/** L'aperçu d'une adresse et ses pixels ; [settled] faux : son image arrive encore. */
internal class CardLinkAnswer(val preview: CardLinkPreview?, val picture: Bitmap?, val avatar: Bitmap?, val settled: Boolean)

/**
 * **CE QUE DIT UNE ADRESSE** (`docs/product/imager-vue-finale.md` § 4) : la publication Meeshy PUBLIQUE qu'elle désigne, dans sa carte de
 * conversation ; sinon l'aperçu du site, par le même magasin que le fil. Une publication réservée ne s'écrit jamais sur une image.
 */
internal class CardLinkSource(
    private val previews: LinkPreviewStore,
    private val cards: ContentLinkCards?,
    private val kindLabel: (CardKind) -> String,
    private val mediaBaseUrl: String?,
    private val asksSite: Boolean,
    private val load: suspend (CardMedia) -> Bitmap?,
) {
    constructor(context: Context, previews: LinkPreviewStore, cards: ContentLinkCards?, kindLabel: (CardKind) -> String, mediaBaseUrl: String?, asksSite: Boolean) :
        this(previews, cards, kindLabel, mediaBaseUrl, asksSite, { CardPictureLoader.one(context, it) })

    /** Ce que l'appareil tient déjà, sans rien demander. */
    fun held(url: String): CardLinkPreview? {
        val card = ContentLinkTarget.of(url)?.let { cards?.initial(it) } as? ContentLinkCardState.Card
        card?.card?.takeIf { it.isPublic }?.let { return previewOf(it, withImage = false) }
        if (!asksSite) return null
        return (previews.outcomeFor(url) as? LinkPreviewOutcome.Resolved)?.let { previewOf(it.metadata, image = null) }
    }

    /** L'aperçu demandé : son texte d'abord, son image ensuite. */
    suspend fun read(url: String, onAnswer: (CardLinkAnswer) -> Unit) {
        val card = publicCard(url)
        val preview = if (card != null) previewOf(card, withImage = true) else metadata(url)?.let { read ->
            previewOf(read, read.renderableImageUrl?.let { CardMedia(CardWebLink.MEDIA_ID, CardMediaKind.IMAGE, it) })
        }
        if (preview == null) return onAnswer(CardLinkAnswer(null, null, null, settled = true))
        val avatar = preview.content?.avatar
        if (preview.image != null || avatar != null) onAnswer(CardLinkAnswer(preview.copy(image = null), null, null, settled = false))
        val picture = preview.image?.let { load(it) }
        val face = avatar?.let { load(it) }
        onAnswer(CardLinkAnswer(preview.copy(image = preview.image.takeIf { picture != null }), picture, face, settled = true))
    }

    private suspend fun publicCard(url: String): ContentCard? {
        val target = ContentLinkTarget.of(url) ?: return null
        val state = cards?.states(target)?.first { it != ContentLinkCardState.Loading } as? ContentLinkCardState.Card
        return state?.card?.takeIf { it.isPublic }
    }

    private suspend fun metadata(url: String): LinkMetadata? {
        if (!asksSite) return null
        previews.request(url)
        return (previews.cache.map { previews.outcomeFor(url) }.first { it != LinkPreviewOutcome.Pending } as? LinkPreviewOutcome.Resolved)?.metadata
    }

    private fun previewOf(metadata: LinkMetadata, image: CardMedia?) = CardLinkPreview(metadata.title, metadata.description, image)

    private fun previewOf(card: ContentCard, withImage: Boolean): CardLinkPreview {
        val content = CardLinkContents.of(card, kindLabel, mediaBaseUrl)
        val image = card.media?.imageUrl?.takeIf { withImage }?.let { resolveMediaUrl(it, mediaBaseUrl) }
        return CardLinkPreview(
            title = card.author.name, description = content.text,
            image = image?.let { CardMedia(CardWebLink.MEDIA_ID, CardMediaKind.IMAGE, it) }, content = content,
        )
    }
}

/** La carte d'une conversation, réduite à ce qui en reste vrai demain pour tout le monde. */
internal object CardLinkContents {

    /** Un réel ou une story se montre en 2:3 ; le reste à son rapport, de 4:5 à 16:9. */
    fun of(card: ContentCard, kindLabel: (CardKind) -> String, mediaBaseUrl: String?): CardLinkContent {
        val kind = kindOf(card.type)
        val tall = kind == CardKind.REEL || kind == CardKind.STORY
        val sound = card.visual as? ContentCardVisual.Sound
        return CardLinkContent(
            kind = kind,
            label = kindLabel(kind),
            author = card.author.name,
            text = CardText.nonBlank(listOfNotNull(card.moodEmoji, CardText.nonBlank(card.text)).joinToString(" ")),
            ratio = if (tall) TALL else (card.media?.aspectRatio?.toDouble() ?: WIDEST).coerceIn(NARROWEST, WIDEST),
            video = card.media?.takeIf { it.isVideo }?.let { CardLinkPlay(it.durationSeconds?.toDouble()) },
            sound = sound?.let { CardLinkPlay(it.durationSeconds?.toDouble()) },
            likes = card.stats.likes,
            favorites = card.stats.bookmarks,
            avatar = card.author.avatarUrl?.let { resolveMediaUrl(it, mediaBaseUrl) }?.let { CardMedia(CardLinkContent.AVATAR_ID, CardMediaKind.IMAGE, it) },
        )
    }

    private fun kindOf(type: PostType): CardKind = when (type) {
        PostType.POST -> CardKind.POST
        PostType.REEL -> CardKind.REEL
        PostType.STORY -> CardKind.STORY
        PostType.STATUS -> CardKind.MOOD
    }

    private const val TALL = 2.0 / 3.0
    private const val NARROWEST = 4.0 / 5.0
    private const val WIDEST = 16.0 / 9.0
}
