package me.meeshy.app.chat

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.flow.Flow
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.nameableUnder
import me.meeshy.sdk.model.ApiConversation

/** Les chats où un message se transfère (#26785) : la liste suivie, sans ceux que le Kernel range. */
class NameableConversationsController @Inject constructor(private val locks: ConversationLockStore) : ChatController {

    override fun attach(host: ChatControllerHost) = Unit

    fun of(conversations: Flow<CacheResult<List<ApiConversation>>>): Flow<CacheResult<List<ApiConversation>>> =
        conversations.nameableUnder(locks)
}

internal fun ChatControllers.nameable(
    conversations: Flow<CacheResult<List<ApiConversation>>>,
): Flow<CacheResult<List<ApiConversation>>> = find<NameableConversationsController>()?.of(conversations) ?: conversations

@Module
@InstallIn(SingletonComponent::class)
internal abstract class NameableConversationsControllerModule {
    @Binds
    @IntoSet
    abstract fun controller(impl: NameableConversationsController): ChatController
}
