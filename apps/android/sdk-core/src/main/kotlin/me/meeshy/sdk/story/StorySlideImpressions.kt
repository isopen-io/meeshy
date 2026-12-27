package me.meeshy.sdk.story

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.sdk.model.analytics.ContentSurface
import me.meeshy.sdk.model.analytics.ImpressionSource
import me.meeshy.sdk.post.ReaderEvents

/** Une impression par slide de story affichée — chaque visionnage compte, contrairement à la vue (une par story). */
public fun interface StorySlideImpressions {
    public fun record(storyId: String)

    public companion object {
        public val None: StorySlideImpressions = StorySlideImpressions { }
    }
}

/**
 * Les impressions de slides partent groupées par `POST /social/events` (source `story`, surface `story`), comme
 * `recordStoryImpression` d'iOS (C3, #10399), dans la MÊME file que les vues ([ReaderEvents], #26654) : la vue d'une
 * slide emporte son impression. La file est partagée et survit au lecteur : elle part même quand on vient de le fermer.
 * Un identifiant local (story encore en file de publication) n'est jamais compté.
 */
@Singleton
public class BatchedStorySlideImpressions @Inject constructor(
    private val events: ReaderEvents,
) : StorySlideImpressions {

    override fun record(storyId: String) =
        events.impression(storyId, ImpressionSource.STORY, ContentSurface.STORY)
}

@Module
@InstallIn(SingletonComponent::class)
internal interface StorySlideImpressionsModule {
    @Binds
    fun slideImpressions(impl: BatchedStorySlideImpressions): StorySlideImpressions
}
