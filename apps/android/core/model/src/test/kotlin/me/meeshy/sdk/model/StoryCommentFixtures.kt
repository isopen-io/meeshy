package me.meeshy.sdk.model

import me.meeshy.sdk.lang.LanguageResolver

internal fun storyComment(
    id: String,
    parentId: String? = null,
    replyCount: Int = 0,
    reactions: Map<String, Int> = emptyMap(),
    mine: Set<String> = emptySet(),
    content: String = "texte $id",
) = StoryComment(
    id = id,
    clientId = null,
    authorName = "Alice",
    avatarUrl = null,
    content = content,
    isTranslated = false,
    createdAt = null,
    status = StoryCommentStatus.Sent,
    parentId = parentId,
    replyCount = replyCount,
    reactions = reactions,
    myReactions = mine,
)

internal fun storyPage(vararg comments: StoryComment, next: String? = null, more: Boolean = next != null) =
    StoryCommentPage(comments.toList(), next, more)

internal data class StoryPrefs(
    override val systemLanguage: String? = null,
    override val regionalLanguage: String? = null,
    override val customDestinationLanguage: String? = null,
) : LanguageResolver.ContentLanguagePreferences
