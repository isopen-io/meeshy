package me.meeshy.app.stories

import me.meeshy.sdk.media.MediaLocationRefusal
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.UploadedMedia
import me.meeshy.sdk.model.composer.ComposerMediaPlacement
import me.meeshy.sdk.model.composer.ComposerMediaRole
import me.meeshy.sdk.model.media.MediaUploadProgress
import me.meeshy.sdk.net.ApiError

/**
 * The media-upload slice of the story composer's state (#13429): one line per media of the pick, each
 * with its own bytes in flight, from « waiting its turn » to attached. Pure — the view model only routes.
 */
internal object StoryComposerUploadReducer {

    /**
     * Where each of [count] picked media lands (R4 de #13863, [ComposerMediaPlacement]): the first of a slide without a
     * background becomes it, the next is posed ON the scene, a series founds one slide per media. Shorter than [count]
     * at the slide cap: what finds no slide is refused, never slipped onto the last one.
     */
    fun landings(state: StoryComposerUiState, count: Int, asBackground: Boolean = false): List<ComposerMediaPlacement.Landing> =
        ComposerMediaPlacement.plan(
            count = count,
            slideHasBackground = state.selectedSlideBackdropMediaId != null,
            freeSlides = if (state.canAddSlide) StorySlideDeck.MAX_SLIDES - state.deck.size else 0,
            asBackground = asBackground,
        )

    fun started(state: StoryComposerUiState, count: Int, asBackground: Boolean = false): StoryComposerUiState =
        started(state, landings(state, count, asBackground))

    /**
     * The pick is under way: one line per media, each knowing where it will land; [refused] media found no slide, and it is
     * said. [items] are the media in flight, whose preview and weight the placeholder on the scene shows (R5 de #13863).
     */
    fun started(
        state: StoryComposerUiState,
        landings: List<ComposerMediaPlacement.Landing>,
        refused: Int = 0,
        items: List<MediaUploadItem> = emptyList(),
        hints: List<IncomingMediaHint> = emptyList(),
    ): StoryComposerUiState =
        state.copy(
            isPreparingMedia = true,
            errorMessage = SLIDES_FULL.takeIf { refused > 0 },
            uploadingMedia = List(landings.size) { MediaUploadProgress.Idle },
            mediaLandings = landings,
            incomingMedia = items,
            incomingHints = hints,
            canRetryMedia = false,
        )

    fun progressed(state: StoryComposerUiState, index: Int, sent: Long, total: Long): StoryComposerUiState {
        if (index !in state.uploadingMedia.indices) return state
        return state.copy(
            uploadingMedia = state.uploadingMedia.mapIndexed { i, line ->
                if (i == index) MediaUploadProgress.Uploading(sent, total) else line
            },
        )
    }

    /**
     * The uploaded media take the places decided at the pick; nothing usable comes back as a said error, never silence.
     * [asBackground] (« ⋯ › Choisir un fond », #13845) : the first becomes the slide's designated background.
     */
    fun uploaded(state: StoryComposerUiState, uploaded: List<UploadedMedia>, asBackground: Boolean = false): StoryComposerUiState {
        if (uploaded.isEmpty()) return settled(state).copy(errorMessage = StoryComposerViewModel.MEDIA_UNUSABLE)
        val landings = state.mediaLandings.takeIf { it.size >= uploaded.size } ?: landings(state, uploaded.size, asBackground)
        val withMedia = state.copy(attachments = state.attachments + uploaded)
        val landed = uploaded.withIndex().fold(withMedia) { acc, (index, media) ->
            acc.landing(media.id, landings.getOrNull(index), asBackground && index == 0)
        }
        return settled(landed).mirrorDraftToSelection()
    }

    /**
     * A media kept on the device for the outbox to send: a placeholder id rides in the slide until then, at the place the
     * pick decided for it ([index] in the pick) — a background, posed on the scene, or the root of its own slide.
     */
    fun queued(
        state: StoryComposerUiState,
        cmid: String,
        item: MediaUploadItem,
        asBackground: Boolean = false,
        index: Int = 0,
    ): StoryComposerUiState {
        val landing = state.mediaLandings.getOrNull(index) ?: landings(state, 1, asBackground).firstOrNull()
        val kept = state.copy(pendingUploads = state.pendingUploads + PendingMediaUpload(cmid = cmid, item = item))
        return kept.landing(cmid, landing, asBackground && index == 0).mirrorDraftToSelection()
    }

    /** What the picker said of a chosen media [before] its type was read is replaced by what it turned out to be. */
    fun described(state: StoryComposerUiState, before: IncomingMediaHint, after: IncomingMediaHint): StoryComposerUiState =
        state.copy(incomingHints = state.incomingHints.map { if (it === before) after else it })

    /** The next media of the pick is on the device: it takes the first place still held, the others keep waiting for theirs. */
    fun landedNext(state: StoryComposerUiState, cmid: String, item: MediaUploadItem, asBackground: Boolean): StoryComposerUiState =
        queued(state, cmid, item, asBackground).let { landed ->
            landed.copy(
                mediaLandings = landed.mediaLandings.drop(1),
                incomingHints = landed.incomingHints.drop(1),
                uploadingMedia = landed.uploadingMedia.drop(1),
            )
        }

    /** A chosen media that could not be copied: it frees the LAST place held, so the next one takes the place it had. */
    fun lost(state: StoryComposerUiState): StoryComposerUiState = state.copy(
        mediaLandings = state.mediaLandings.dropLast(1),
        incomingHints = state.incomingHints.drop(1),
        uploadingMedia = state.uploadingMedia.dropLast(1),
    )

    /**
     * The pick is over: [landed] media of the [chosen] are on the scene, and what is missing is said, never silent. A refusal
     * met on the way ([SLIDES_FULL], [INTAKE_BUSY]) stays: the screen, held until now, can only show it from here on.
     */
    fun arrived(state: StoryComposerUiState, chosen: Int, landed: Int): StoryComposerUiState {
        val said = when (landed) {
            chosen -> state.errorMessage
            0 -> StoryComposerViewModel.MEDIA_FAILED
            else -> SOME_MEDIA_LOST
        }
        return settled(state).copy(errorMessage = said)
    }

    /** [id] joins the scene where [landing] says: its own new slide, the current slide's background, or posed on it and selected. */
    private fun StoryComposerUiState.landing(id: String, landing: ComposerMediaPlacement.Landing?, designates: Boolean): StoryComposerUiState {
        val onSlide = if (landing?.newSlide == true) withDeckTransform { it.addSlide(newSlideId()) } else this
        val attached = onSlide.copy(deck = onSlide.deck.addMediaToSelected(id).designatingBackground(id.takeIf { designates }))
        if (landing?.role != ComposerMediaRole.FOREGROUND) return attached
        return StoryComposerSelectionReducer.mediaSelected(StoryComposerPlacedMediaReducer.placed(attached, id), id)
    }

    private fun StorySlideDeck.designatingBackground(mediaId: String?): StorySlideDeck =
        if (mediaId == null || isSelectedBackgroundMedia(mediaId)) this else toggleSelectedBackgroundMedia(mediaId)

    fun settled(state: StoryComposerUiState): StoryComposerUiState =
        state.copy(isPreparingMedia = false, uploadingMedia = emptyList(), mediaLandings = emptyList(), incomingMedia = emptyList(), incomingHints = emptyList())

    /** The upload failed because a media's location cannot be removed ([MediaLocationRefusal]), not for a reason a retry could fix. */
    fun refusesForLocation(error: ApiError): Boolean = MediaLocationRefusal.isCode(error.code)

    /** The [StoryComposerUiState.errorMessage] key the screen renders as its localized refusal. */
    const val LOCATION_REFUSED: String = "media-location-not-removable"

    /** A series that met the slide cap: what found no slide was not taken, and the screen says why. */
    const val SLIDES_FULL: String = "media-slides-full"

    /** A second pick while another media is still being prepared (#26812): refused, and the screen says so. */
    const val INTAKE_BUSY: String = "media-intake-busy"

    /** Some of the media of a pick could not be read, the others are on the scene (#26812). */
    const val SOME_MEDIA_LOST: String = "media-some-lost"
}
