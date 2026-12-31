package me.meeshy.sdk.story

import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.sdk.friend.OutboxFlushScheduler
import me.meeshy.sdk.model.ObjectIdGuard
import me.meeshy.sdk.model.analytics.ContentSurface
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.outbox.MarkStoryViewedPayload
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxMutation
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.outbox.SendFailureClassifier
import me.meeshy.sdk.outbox.SendResult
import me.meeshy.sdk.post.ReaderEvents
import me.meeshy.sdk.post.RecentIds
import me.meeshy.sdk.session.SessionRepository

/** Le « vu » d'une story, sans savoir comment il part : en ligne, ou mis en file ([StoryViewReporter]). */
fun interface StoryViewReporting {
    suspend fun report(storyId: String)

    /** Grise la story sur l'appareil seulement : rien ne part (ma propre story, que la passerelle ne compte pas, #26654). */
    suspend fun seenHereOnly(storyId: String) = Unit
}

/**
 * Marque la story vue (iOS `markStoryViewed`) : le cache de la barre se grise d'abord (hors ligne comprise), puis la vue
 * part avec le lot des événements de lecture ([ReaderEvents], #26654). Sans réponse du serveur, le « vu » entre dans la
 * file — une ligne par story, quel que soit le nombre de vues — et part au retour du réseau. Un refus définitif (story
 * disparue) ne se rejoue pas.
 *
 * Revenir sur une slide ne renvoie pas sa vue : la passerelle ne la compte qu'une fois. Ce qui a été confié au lot n'est
 * retenu que pour la durée du processus, jamais lu dans le registre : une vue perdue avec l'app repart au passage suivant.
 */
@Singleton
class StoryViewReporter internal constructor(
    private val stories: StoryRepository,
    private val outbox: OutboxRepository,
    private val flush: OutboxFlushScheduler,
    private val ledger: StoryViewedLedger,
    private val events: ReaderEvents,
    private val viewer: () -> String?,
    private val nowMillis: () -> Long,
) : StoryViewReporting {

    @Inject
    constructor(
        stories: StoryRepository,
        outbox: OutboxRepository,
        flush: OutboxFlushScheduler,
        ledger: StoryViewedLedger,
        events: ReaderEvents,
        session: SessionRepository,
    ) : this(stories, outbox, flush, ledger, events, { session.currentUserId }, System::currentTimeMillis)

    /** Les vues confiées au lot depuis le lancement, par compte. */
    private val reported = RecentIds(REPORTED_CAP)

    /**
     * Le registre durable passe EN PREMIER (iOS #9804) : la vue est sur disque avant que l'app puisse être tuée, et
     * aucun réécrivain du cache du plateau ne peut l'effacer. Un identifiant local (`pending_…`) ne part jamais : le
     * serveur ne sait pas l'adresser, la ligne pourrirait en 500 — sa vue reste locale.
     */
    override suspend fun report(storyId: String) {
        seenHereOnly(storyId)
        if (!ObjectIdGuard.isValid(storyId)) return
        if (!reported.add("${viewer()}:$storyId")) return
        events.view(storyId, surface = ContentSurface.STORY) { error -> keepForLater(storyId, error) }
    }

    override suspend fun seenHereOnly(storyId: String) {
        ledger.record(storyId, nowMillis())
        if (ObjectIdGuard.isValid(storyId)) stories.markViewedLocally(storyId)
    }

    private suspend fun keepForLater(storyId: String, error: ApiError) {
        if (SendFailureClassifier.classify(error) is SendResult.PermanentFailure) return
        outbox.enqueue(
            OutboxMutation(
                kind = OutboxKind.MARK_STORY_VIEWED,
                lane = OutboxLanes.STORY_VIEW,
                targetId = storyId,
                payload = MeeshyApi.json.encodeToString(MarkStoryViewedPayload.serializer(), MarkStoryViewedPayload()),
            ),
        )
        flush.schedule()
    }

    private companion object {
        const val REPORTED_CAP = 500
    }
}

@Module
@InstallIn(SingletonComponent::class)
interface StoryViewReportingModule {
    @Binds
    fun viewReporting(impl: StoryViewReporter): StoryViewReporting
}
