package me.meeshy.sdk.post

import me.meeshy.sdk.model.PendingPostGestures
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.outbox.StoryReactionPayload

/**
 * Les likes encore dus au serveur (file durable, donc aussi apres un kill) : postId -> etat « aime » vise.
 * Un post qui porte a la fois un like et un unlike en attente est ambigu : il n'est pas rejoue.
 */
internal suspend fun OutboxRepository.pendingLikeStates(): Map<String, Boolean> {
    val liked = pendingTargets(OutboxKind.LIKE_POST)
    val unliked = pendingTargets(OutboxKind.UNLIKE_POST)
    return (liked - unliked).associateWith { true } + (unliked - liked).associateWith { false }
}

/** Les marque-pages encore dus au serveur : postId -> etat « marque » vise, meme regle d'ambiguite que les likes. */
internal suspend fun OutboxRepository.pendingBookmarkStates(): Map<String, Boolean> {
    val marked = pendingTargets(OutboxKind.BOOKMARK_POST)
    val unmarked = pendingTargets(OutboxKind.UNBOOKMARK_POST)
    return (marked - unmarked).associateWith { true } + (unmarked - marked).associateWith { false }
}

/**
 * Les gestes de [postId] encore dans la file : l'etat local qu'une relecture du serveur ne doit pas ecraser (#22630).
 * Une reaction ❤️ de story mise en file par le lecteur (`REACT_STORY`) y compte comme un j'aime du (#22635).
 */
internal suspend fun OutboxRepository.pendingGestures(postId: String): PendingPostGestures =
    PendingPostGestures(liked = pendingLikeStates()[postId], bookmarked = pendingBookmarkStates()[postId])
        .withQueuedStoryReactions(queuedStoryReactionEmojis(postId))

private suspend fun OutboxRepository.queuedStoryReactionEmojis(storyId: String): List<String> =
    unsentPayloads(OutboxKind.REACT_STORY, storyId).mapNotNull { payload ->
        runCatching { MeeshyApi.json.decodeFromString(StoryReactionPayload.serializer(), payload).emoji }.getOrNull()
    }
