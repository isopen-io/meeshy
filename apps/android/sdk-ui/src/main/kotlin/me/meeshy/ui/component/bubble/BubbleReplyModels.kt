package me.meeshy.ui.component.bubble

import androidx.compose.runtime.Immutable

/** The kind of media a quoted-reply target carries, for previewing a media-only reply. */
@Immutable
public enum class ReplyMediaKind { None, Image, Video, Audio, File }

/**
 * Frozen preview of the post/story a message replies to — port of the
 * story/mood branch of iOS `BubbleQuotedReply`. A non-null [moodEmoji] means the
 * quoted target is a mood/status (emoji + preview text render); otherwise it is
 * a story reply (thumbnail + reaction/comment/share metrics).
 */
@Immutable
public data class BubbleStoryReply(
    val previewText: String = "",
    val reactionCount: Int = 0,
    val commentCount: Int = 0,
    val shareCount: Int = 0,
    val thumbnailUrl: String? = null,
    val moodEmoji: String? = null,
    /** The quoted post's id — what the citation card opens; `null` when the bubble only knows it was a story. */
    val postId: String? = null,
    /** When the story was published (ISO-8601): the citation survives its expiry WITH its date. */
    val publishedAtIso: String? = null,
    /** The quoted story was withdrawn (`message:cited-post-withdrawn`): the card says so and opens nothing. */
    val isUnavailable: Boolean = false,
) {
    /** The tap has a target: an id, and a story still there (iOS `ReplyReference.opensQuotedTarget`). */
    val opensTarget: Boolean get() = !postId.isNullOrEmpty() && !isUnavailable

    /** True when the quoted target is a mood/status rather than a story. */
    val isMood: Boolean get() = moodEmoji != null

    /** True when at least one engagement metric is worth surfacing. */
    val hasMetrics: Boolean get() = reactionCount > 0 || commentCount > 0 || shareCount > 0
}
