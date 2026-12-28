package me.meeshy.sdk.post

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.UpdatePostRequest

/** `PUT /posts/:postId` avec la seule clé `allowKeeping` ; une passerelle qui ne la sert pas l'a refusée. */
class PostKeepingPermissionWriter @Inject constructor(private val posts: PostRepository) : KeepingPermissionWriting {
    override suspend fun write(postId: String, allowed: Boolean): Boolean? =
        when (val result = posts.update(postId, UpdatePostRequest(allowKeeping = allowed))) {
            is NetworkResult.Success -> result.data.allowKeeping
            is NetworkResult.Failure -> null
        }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface KeepingPermissionModule {
    @Binds
    fun bindWriter(writer: PostKeepingPermissionWriter): KeepingPermissionWriting
}
