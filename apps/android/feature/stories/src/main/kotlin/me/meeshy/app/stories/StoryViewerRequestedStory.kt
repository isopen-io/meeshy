package me.meeshy.app.stories

import kotlinx.coroutines.CancellationException
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.story.StoryRepository

/**
 * Propriétaire : lot android-story-visionneuse (#19364). La story NOMMÉE que le lecteur ouvre quand son plateau l'ignore :
 * [held] rend ce que l'appareil tient déjà — le cache des stories par id (lien déjà ouvert, notification préchargée), sinon
 * [PostRepository.knownPost] — sans réseau ; [fetched] la lit seule sur le réseau (iOS `fetchStoryPost`) au lieu de
 * retélécharger tout le plateau. Une entrée rangée sous une autre clé n'est pas cette story ; un échec vaut « rien ».
 */
internal class StoryViewerRequestedStory(
    private val storyRepository: StoryRepository,
    private val postRepository: PostRepository,
) {
    suspend fun held(id: String): List<ApiPost>? {
        val held = quietly { storyRepository.cachedPost(id) }?.takeIf { it.id == id }
            ?: quietly { postRepository.knownPost(id) }?.takeIf { it.id == id }
        return held?.let(::listOf)
    }

    suspend fun fetched(id: String): List<ApiPost>? =
        quietly { (postRepository.getPost(id) as? NetworkResult.Success)?.data }?.let(::listOf)

    private inline fun <T> quietly(block: () -> T?): T? =
        try {
            block()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            null
        }
}
