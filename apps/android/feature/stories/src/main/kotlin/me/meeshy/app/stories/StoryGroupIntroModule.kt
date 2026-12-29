package me.meeshy.app.stories

import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.valueOrNull
import me.meeshy.sdk.status.StatusBarCache
import me.meeshy.sdk.status.StatusFeedMode
import me.meeshy.sdk.status.StatusRepository
import me.meeshy.sdk.user.PublicIdentityReader

@Module
@InstallIn(SingletonComponent::class)
object StoryGroupIntroModule {
    @Provides
    fun storyGroupIntroResolver(
        identities: PublicIdentityReader,
        statusCache: StatusBarCache,
        statuses: StatusRepository,
        clock: CacheClock,
    ): StoryGroupIntroResolver = StoryGroupIntroResolver(
        cachedProfile = identities::kept,
        fetchProfile = identities::served,
        moods = {
            statusCache.load(StatusFeedMode.FRIENDS).valueOrNull
                ?: statuses.list(StatusFeedMode.FRIENDS).getOrNull()?.statuses.orEmpty()
        },
        nowMillis = clock::nowMillis,
    )
}
