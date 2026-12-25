package me.meeshy.sdk.post

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import java.io.IOException
import javax.inject.Inject
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.RenderedKeepWork
import me.meeshy.sdk.net.NetworkResult

/** Une publication telle que la passerelle la sert MAINTENANT ; `null` : refusée ou retirée. Injoignable ou illisible, elle LÈVE. */
fun interface PublicationRereading {
    suspend fun reread(postId: String): ApiPost?
}

/**
 * **La permission de garder un rendu, relue au serveur juste avant de garder** (#22821, miroir de
 * `KernelRenderedKeep.permitted` d'iOS) : ce que l'écran montrait peut venir d'un cache. Sans
 * réponse, on ne sait pas : lever laisse la garde se réessayer, sans rien garder.
 */
class RenderedKeepPermits @Inject constructor(private val publications: PublicationRereading) {
    suspend fun allows(work: RenderedKeepWork): Boolean = publications.reread(work.postId)?.let(work::isPermittedBy) == true
}

/** `GET /posts/:postId`, jamais le cache. */
class PostRereading @Inject constructor(private val posts: PostRepository) : PublicationRereading {
    override suspend fun reread(postId: String): ApiPost? = when (val served = posts.getPost(postId)) {
        is NetworkResult.Success -> served.data
        is NetworkResult.Failure -> if (served.error.httpStatus in GONE) null else throw IOException("publication illisible")
    }

    private companion object {
        /** Ce que la passerelle a répondu, et qui ne changera pas en réessayant. */
        val GONE = setOf(403, 404, 410)
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface RenderedKeepPermitsModule {
    @Binds
    fun bindReading(reading: PostRereading): PublicationRereading
}
