package me.meeshy.app.stories

import me.meeshy.sdk.model.MobileTranscriptionPayload
import me.meeshy.sdk.model.PostMentionInput
import me.meeshy.sdk.model.StoryAudioPlayerObject
import me.meeshy.sdk.model.StoryBackgroundValue
import me.meeshy.sdk.model.StoryDrawingStroke
import me.meeshy.sdk.model.StoryEffects
import me.meeshy.sdk.model.StoryFilter
import me.meeshy.sdk.model.StoryLocationObject
import me.meeshy.sdk.model.StoryMediaObject
import me.meeshy.sdk.model.composer.ComposerAudienceSelection
import me.meeshy.sdk.model.composer.MediaDescriptionLaw
import me.meeshy.sdk.model.composer.scene.SceneFrame
import me.meeshy.sdk.model.composer.sound.SoundTranscriptions
import me.meeshy.sdk.model.scene.CanvasMediaAdoption
import me.meeshy.sdk.model.scene.StoryFilterMatrix
import me.meeshy.sdk.model.scene.wireValue
import me.meeshy.sdk.net.api.CreateStoryRequest

/** L'audience d'une publication — l'enum est celui du modèle (six modes du serveur). */
typealias StoryVisibility = me.meeshy.sdk.model.StoryVisibility

/**
 * Pure, immutable model of an in-progress text story. It owns the single product
 * rule that gates publishing — "is this draft sendable?" — and the mapping to the
 * wire request, so the ViewModel/Screen stay glue and the rule is fully unit-tested.
 *
 * This slice covers the text story; media composition (canvas/slides) layers on
 * later via `storyEffects`/`mediaIds`, which this request already leaves null.
 */
data class StoryComposerDraft(
    val text: String = "",
    val visibility: StoryVisibility = StoryVisibility.PUBLIC,
    val mediaIds: List<String> = emptyList(),
    val textElements: List<StoryTextElement> = emptyList(),
    val stickers: List<StoryStickerElement> = emptyList(),
    val strokes: List<StoryDrawingStroke> = emptyList(),
    val filter: StoryFilter? = null,
    val filterIntensity: Float = StoryFilterMatrix.DEFAULT_INTENSITY,
    val durationSecondsPin: Double? = null,
    val background: StoryBackgroundValue? = null,
    /**
     * Le fond que la scène montre quand l'auteur n'en a choisi aucun — le dégradé de l'auteur (#14244). Il s'écrit seulement
     * sous une scène qui pose quelque chose : un texte seul reste un texte, jamais une couleur.
     */
    val floor: StoryBackgroundValue? = null,
    val backgroundMedia: StoryBackgroundMedia? = null,
    /** Les médias de premier plan posés sur la scène, déjà résolus en objets du fil (#13630). */
    val placedMedia: List<StoryMediaObject> = emptyList(),
    val repostOfId: String? = null,
    /** La liste « visible par » / « sauf » : n'a de sens que sous ONLY / EXCEPT. */
    val visibilityUserIds: List<String> = emptyList(),
    /** Les personnes que la publication NOMME hors du texte (jamais INLINE : le serveur le dérive). */
    val mentions: List<PostMentionInput> = emptyList(),
    /** Texte alternatif par média (clé = id de média), distinct de [mediaCaption] et du texte. */
    val mediaAlt: Map<String, String> = emptyMap(),
    /** Légende par média (clé = id de média). */
    val mediaCaption: Map<String, String> = emptyMap(),
    /** `null` = l'auteur n'a rien décidé ; la passerelle applique son défaut. */
    val allowSoundExtraction: Boolean? = null,
    /** La publication naît commentaires fermés (#16541) ; `false` : ouverts, le défaut du serveur. */
    val commentsDisabled: Boolean = false,
    /** L'auteur laisse garder le rendu dans le Kernel d'un autre (#22821) ; `false` : refusé, le défaut. */
    val allowKeeping: Boolean = false,
    /** Les sons de la slide : le fond (emprunté à l'étagère ou capté) et les pistes de premier plan. */
    val audio: List<StoryAudioPlayerObject> = emptyList(),
    val frame: SceneFrame = SceneFrame(),
    /** Les pastilles de lieu de la slide (#13846) : elles partent en `storyEffects.locationObjects`. */
    val places: List<StoryLocationObject> = emptyList(),
    /** La transcription de chaque piste (identifiant -> charge du fil), faite sur l'appareil ou écrite par l'auteur. */
    val soundTranscriptions: Map<String, MobileTranscriptionPayload> = emptyMap(),
    /** Les vidéos de la slide s'atténuent sous le son de fond ; `false` les laisse à leur niveau. */
    val videosDuckUnderSound: Boolean = true,
) {
    /** The content actually sent — surrounding whitespace is never published. */
    val trimmedText: String get() = text.trim()

    /** Within the gateway's content cap (`CreatePostSchema` allows up to [MAX_CHARS]). */
    val isWithinLimit: Boolean get() = text.length <= MAX_CHARS

    /** Remaining budget; negative once the limit is exceeded so the UI can warn. */
    val charactersRemaining: Int get() = MAX_CHARS - text.length

    /** True once at least one uploaded media is attached to the draft. */
    val hasMedia: Boolean get() = mediaIds.isNotEmpty()

    /** The on-canvas text elements that carry publishable (non-blank) content. */
    val publishableTextElements: List<StoryTextElement> get() = textElements.filter { it.isPublishable }

    /** True once at least one on-canvas text element carries publishable content. */
    val hasTextElements: Boolean get() = publishableTextElements.isNotEmpty()

    /** The on-canvas stickers that carry a publishable (non-blank) emoji. */
    val publishableStickers: List<StoryStickerElement> get() = stickers.filter { it.isPublishable }

    /** True once at least one on-canvas sticker carries a publishable emoji. */
    val hasStickers: Boolean get() = publishableStickers.isNotEmpty()

    /** True once at least one freehand stroke has been drawn on the canvas. */
    val hasDrawing: Boolean get() = strokes.isNotEmpty()

    /** Within the per-story media cap ([MAX_MEDIA]) — parity with iOS's ≤10 rule. */
    val isWithinMediaLimit: Boolean get() = mediaIds.size <= MAX_MEDIA

    /** Free media slots left, never negative so the UI can size a picker request. */
    val remainingMediaSlots: Int get() = (MAX_MEDIA - mediaIds.size).coerceAtLeast(0)

    /** No more media may be attached — the cap is reached. */
    val isMediaFull: Boolean get() = mediaIds.size >= MAX_MEDIA

    /**
     * A draft is publishable when it carries real content — text **or** attached
     * media **or** a publishable on-canvas text element — within both the character
     * and media limits. A media-only or text-element-only story (no caption) is valid.
     */
    val canPublish: Boolean
        get() = (trimmedText.isNotEmpty() || hasMedia || hasTextElements || hasStickers || hasDrawing || audio.isNotEmpty() || places.isNotEmpty()) &&
            isWithinLimit && isWithinMediaLimit &&
            ComposerAudienceSelection.isPublishable(visibility, visibilityUserIds)

    fun withText(value: String): StoryComposerDraft = copy(text = value)

    fun withVisibility(value: StoryVisibility): StoryComposerDraft = copy(visibility = value)

    fun withVisibilityUserIds(value: List<String>): StoryComposerDraft = copy(visibilityUserIds = value)

    fun withMediaIds(value: List<String>): StoryComposerDraft = copy(mediaIds = value)

    fun withTextElements(value: List<StoryTextElement>): StoryComposerDraft = copy(textElements = value)

    fun withStickers(value: List<StoryStickerElement>): StoryComposerDraft = copy(stickers = value)

    fun withFilter(value: StoryFilter?): StoryComposerDraft = copy(filter = value)

    /**
     * Links this draft to the story it reposts. A blank/whitespace [value] (or `null`)
     * clears the link — an empty source id must never ride the wire and read as a repost
     * of "nothing". The reader half renders the attribution badge from the published
     * story's server-resolved fields, so the author side only has to carry this id.
     */
    fun withRepostOf(value: String?): StoryComposerDraft =
        copy(repostOfId = value?.takeIf { it.isNotBlank() })

    /**
     * Maps the draft to the create-story wire request. [originalLanguage] is the
     * publisher's resolved content language (Prisme) so the gateway can seed
     * translations. [content] is omitted (null) for a media-only story; attached
     * [mediaIds] ride along when present; publishable on-canvas text elements are
     * serialised into `storyEffects.textObjects` (blank elements are dropped),
     * publishable stickers into `storyEffects.stickerObjects`, the selected photo
     * [filter] (+ its strength) rides on `storyEffects.filter`, and `storyEffects`
     * stays null when there is nothing to carry.
     *
     * The post's `mediaIds` are the attached media **plus everything the canvas
     * designates** ([CanvasMediaAdoption.publicationMediaIds]) — a canvas must only
     * name rows the post owns, and a designated sound or sticker left out would be
     * swept server-side a day later as an abandoned upload.
     */
    fun toCreateStoryRequest(originalLanguage: String): CreateStoryRequest {
        val effects = storyEffects(originalLanguage)
        val publishedMediaIds = CanvasMediaAdoption.publicationMediaIds(mediaIds, effects)
        val content = trimmedText.takeIf { it.isNotEmpty() }
        val transcription = SoundTranscriptions.published(audio, soundTranscriptions)
        return CreateStoryRequest(
            type = STORY_TYPE,
            content = content,
            storyEffects = effects,
            visibility = visibility.wire,
            originalLanguage = if (content == null) transcription?.language ?: originalLanguage else originalLanguage,
            mediaIds = publishedMediaIds.takeIf { it.isNotEmpty() },
            repostOfId = repostOfId?.takeIf { it.isNotBlank() },
            visibilityUserIds = ComposerAudienceSelection.wireUserIds(visibility, visibilityUserIds),
            mentions = mentions.takeIf { it.isNotEmpty() },
            mediaAlt = MediaDescriptionLaw.wire(mediaAlt, publishedMediaIds),
            mediaCaption = MediaDescriptionLaw.wire(mediaCaption, publishedMediaIds),
            allowSoundExtraction = allowSoundExtraction,
            mobileTranscription = transcription,
            commentsDisabled = commentsDisabled.takeIf { it },
            allowKeeping = keepingAllowed.takeIf { it },
        )
    }

    /** Une republication suit la permission de l'original : elle ne déclare jamais la sienne. */
    val keepingAllowed: Boolean get() = allowKeeping && repostOfId.isNullOrBlank()

    private fun storyEffects(originalLanguage: String): StoryEffects? {
        val textObjects = publishableTextElements.map { it.toTextObject(originalLanguage) }
        val stickerObjects = publishableStickers.map { it.toSticker() }
        val mediaObjects = StoryPublishPlacedMedia.withinCaps(backgroundMedia?.toMediaObject(), placedMedia)
            .map { if (!videosDuckUnderSound && it.mediaType == VIDEO_TYPE) it.copy(isDuckingDisabled = true) else it }
        val hasNothing = textObjects.isEmpty() && stickerObjects.isEmpty() && strokes.isEmpty() &&
            filter == null && durationSecondsPin == null && background == null && mediaObjects.isEmpty() &&
            audio.isEmpty() && frame.isNeutral && places.isEmpty()
        if (hasNothing) return null
        val posesSomething = textObjects.isNotEmpty() || stickerObjects.isNotEmpty() || strokes.isNotEmpty() ||
            mediaObjects.isNotEmpty() || audio.isNotEmpty() || places.isNotEmpty()
        return StoryEffects(
            background = (background ?: floor?.takeIf { posesSomething })?.serialized(),
            textObjects = textObjects,
            stickerObjects = stickerObjects.takeIf { it.isNotEmpty() },
            mediaObjects = mediaObjects.takeIf { it.isNotEmpty() },
            drawingStrokes = strokes.takeIf { it.isNotEmpty() },
            filter = filter?.wireValue(),
            filterIntensity = filter?.let { StoryFilterMatrix.clampIntensity(filterIntensity).toDouble() },
            timelineDuration = durationSecondsPin,
            audioPlayerObjects = audio.takeIf { it.isNotEmpty() },
            locationObjects = places,
            backgroundTransform = frame.backgroundTransform(),
            opening = frame.opening,
            closing = frame.closing,
        )
    }

    companion object {
        const val MAX_CHARS: Int = 5000

        /** Maximum media attachments per story — 50, la décision porteur 2026-10-28 (#13590). */
        const val MAX_MEDIA: Int = me.meeshy.sdk.model.composer.SceneObjectCaps.MEDIA
        private const val STORY_TYPE = "STORY"
        private const val VIDEO_TYPE = "video"
    }
}
