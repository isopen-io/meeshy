package me.meeshy.app.stories

import kotlinx.coroutines.CancellationException
import me.meeshy.sdk.story.FailedStoryPublish

/**
 * Projects exhausted outbox publishes ([FailedStoryPublish]) onto compact
 * "failed to post" items for the tray's failure strip. Pure product rule:
 * newest failure first, content collapsed to a single-line preview.
 *
 * Surpasses iOS: iOS's optimistic story silently evaporates when a publish
 * fails — no signal, no recovery. Android surfaces every exhausted publish
 * (derived from the durable outbox, so it survives process death) with an
 * explicit retry / discard keyed by [FailedStoryPublish.cmid].
 *
 * This object holds only the presentation rule; the queue semantics
 * (which rows are failed, how to retry/discard) live in the SDK
 * [me.meeshy.sdk.story.StoryRepository].
 */
object StoryPublishFailures {

    /**
     * La clé d'erreur du composer quand AUCUN format n'est parti : la scène nomme chacun (`publishFailedFormats`), comme iOS
     * (`StoryPublishCopy.publishFailed`), jamais le message brut de l'exception (#22290).
     */
    const val PUBLISH_FAILED = "publish-failed"

    /**
     * A failed publish rendered for the strip — [cmid] targets the retry/discard.
     *
     * [preview] is the collapsed text; it is **blank** for a media-only (RAW
     * background) publish, in which case the row falls back to a media summary
     * driven by [mediaCount] (the localised label lives in the Composable, not
     * here, so this stays pure and language-agnostic).
     */
    data class Item(
        val cmid: String,
        val preview: String,
        val failedAtMillis: Long,
        val mediaCount: Int,
    )

    /**
     * Failure items for [failed], most-recently-failed first (stable for ties so a
     * batch that failed together keeps its enqueue order). Each caption is collapsed
     * to a single-line [PREVIEW_MAX]-char preview, ellipsised when truncated, so a
     * long story stays one tidy strip row; a media-only publish yields a blank
     * preview and its [Item.mediaCount], so the strip can label it without losing it.
     */
    fun from(failed: List<FailedStoryPublish>): List<Item> =
        failed
            .sortedByDescending { it.failedAtMillis }
            .map {
                Item(
                    cmid = it.cmid,
                    preview = it.content.orEmpty().preview(),
                    failedAtMillis = it.failedAtMillis,
                    mediaCount = it.mediaIds.size,
                )
            }

    private fun String.preview(): String {
        val single = trim().replace(WHITESPACE_RUN, " ")
        return if (single.length <= PREVIEW_MAX) single else single.take(PREVIEW_MAX).trimEnd() + ELLIPSIS
    }

    const val PREVIEW_MAX: Int = 80
    private const val ELLIPSIS = "…"
    private val WHITESPACE_RUN = Regex("\\s+")
}

/** L'échec d'un format n'arrête pas les autres ; l'annulation, elle, remonte. */
internal suspend fun <T> runCatchingPublish(block: suspend () -> T): Result<T> =
    try { Result.success(block()) } catch (e: CancellationException) { throw e } catch (e: Throwable) { Result.failure(e) }
