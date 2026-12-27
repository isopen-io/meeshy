package me.meeshy.app.feed

import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import me.meeshy.app.feed.SocialTranslations.Companion.versionIn
import me.meeshy.sdk.conversation.ConversationPreferenceActions
import me.meeshy.sdk.friend.OutboxFlushScheduler
import me.meeshy.sdk.model.conversationoptions.ConversationTranslationChoice
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.network.NetworkMonitor
import me.meeshy.sdk.post.PostRepository
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.SocialSocketManager
import me.meeshy.sdk.translation.TranslatableContent
import me.meeshy.sdk.translation.TranslationDisplayPreference
import me.meeshy.sdk.translation.TranslationPlace
import me.meeshy.sdk.translation.TranslationRequest
import me.meeshy.sdk.translation.TranslationRequestCenter
import me.meeshy.sdk.translation.TranslationSheetLaw

/** Relit chez le serveur la version d'un contenu que le socket n'a pas portée. */
class SocialTranslationReread @Inject constructor(private val posts: PostRepository) {

    suspend fun version(content: TranslatableContent, language: String): String? {
        val versions = when (val place = content.place) {
            is TranslationPlace.Post -> place.commentId?.let { commentVersions(place.postId, it) } ?: postVersions(place.postId, content.target)
            // Les textes d'une story vivent dans sa scène : le lecteur de stories la relit lui-même.
            is TranslationPlace.Story -> place.commentId?.let { commentVersions(place.storyId, it) } ?: return null
            is TranslationPlace.Message -> return null
        }
        return versions.versionIn(language)
    }

    private suspend fun commentVersions(postId: String, commentId: String): Map<String, String> =
        served(posts.getComments(postId, limit = COMMENT_PAGE))?.firstOrNull { it.id == commentId }
            ?.translations.orEmpty().mapValues { it.value.text }

    private suspend fun postVersions(postId: String, target: TranslationRequest.Target): Map<String, String> {
        val post = served(posts.getPost(postId)) ?: return emptyMap()
        if (target.kind != TranslationRequest.Kind.MEDIA_CAPTION) return post.translations.orEmpty().mapValues { it.value.text }
        return post.media.orEmpty().firstOrNull { it.id == target.id }?.captionTranslations.orEmpty().mapValues { it.value.text }
    }

    private fun <T> served(result: NetworkResult<T>): T? = (result as? NetworkResult.Success)?.data

    private companion object {
        const val COMMENT_PAGE = 50
    }
}

/** Tient le réglage choisi en tête de la feuille (#26428) : montré tout de suite, envoyé par la file, hors ligne compris. */
class SocialTranslationSettingWriter @Inject constructor(
    private val account: TranslationDisplayPreference,
    private val conversations: ConversationPreferenceActions,
    private val flushScheduler: OutboxFlushScheduler,
) {
    suspend fun write(setting: TranslationSheetLaw.Setting, conversationId: String?) {
        val choice = ConversationTranslationChoice.of(setting.writes)
        when (setting) {
            is TranslationSheetLaw.Setting.Account -> {
                val queued = account.setAutomatic(choice == ConversationTranslationChoice.TRANSLATED, setting.language)
                if (queued) flushScheduler.schedule()
            }
            is TranslationSheetLaw.Setting.Conversation -> conversationId?.let { conversations.setTranslationDisplay(it, choice) }
        }
    }
}

/** Les versions que la passerelle pousse, quelle que soit la famille du texte. */
internal fun SocialSocketManager.translationArrivals(): Flow<SocialTranslationArrival> = merge(
    postTranslationUpdated.map {
        SocialTranslationArrival(TranslationRequest.Target(TranslationRequest.Kind.POST, it.postId), it.language, it.translation.text)
    },
    commentTranslationUpdated.map {
        SocialTranslationArrival(TranslationRequest.Target(TranslationRequest.Kind.COMMENT, it.commentId), it.language, it.translation.text)
    },
    mediaCaptionTranslationUpdated.map {
        SocialTranslationArrival(TranslationRequest.Target(TranslationRequest.Kind.MEDIA_CAPTION, it.mediaId), it.language, it.translation.text)
    },
)

@Module
@InstallIn(SingletonComponent::class)
internal object SocialTranslationModule {
    @OptIn(ExperimentalCoroutinesApi::class)
    @Provides
    @Singleton
    fun provide(
        requests: TranslationRequestCenter,
        session: SessionRepository,
        socket: SocialSocketManager,
        network: NetworkMonitor,
        reread: SocialTranslationReread,
        settings: SocialTranslationSettingWriter,
    ): SocialTranslations = SocialTranslations(
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Default.limitedParallelism(1)),
        reader = session.currentUser,
        requests = requests,
        arrivals = socket.translationArrivals(),
        isOnline = network.isOnline,
        reread = reread::version,
        writeSetting = settings::write,
    ).also(SocialTranslations::start)
}

@Module
@InstallIn(SingletonComponent::class)
internal interface SocialTranslationBindingsModule {
    @Binds
    @IntoSet
    fun accountCache(translations: SocialTranslations): PerAccountCache
}
