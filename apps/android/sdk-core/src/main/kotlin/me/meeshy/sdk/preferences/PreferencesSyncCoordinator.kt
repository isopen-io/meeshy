package me.meeshy.sdk.preferences

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import me.meeshy.sdk.audio.AudioPreferencesStore
import me.meeshy.sdk.model.PreferenceCategory
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.PreferencesApi
import me.meeshy.sdk.net.apiCall
import me.meeshy.sdk.notification.NotificationPreferencesStore
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.privacy.PrivacyPreferencesStore
import me.meeshy.sdk.socket.PreferencesSocketManager
import me.meeshy.sdk.socket.SocketConnectionState
import me.meeshy.sdk.socket.SocketManager
import timber.log.Timber

/**
 * Keeps the device-local user-level preference stores in step with the blocks the same
 * account edits on another device — the read side of `user:preferences-updated`
 * (**category scope**), issue #4133, hydrated on every (re)connection for issue #4197.
 *
 * ## Why a coordinator and not a collector in a ViewModel
 *
 * `NotificationPreferencesStore` and `PrivacyPreferencesStore` are the UI source of truth
 * AND the behavioural one: the notification block gates what this device shows and sounds,
 * long after any settings screen is gone. Collecting in `SettingsViewModel` would sync the
 * stores only while the user happens to be *looking* at them — precisely the window in
 * which they least need it. This owner lives for the session instead, started by
 * `RealtimeSessionCoordinator` alongside the socket managers.
 *
 * ## Two triggers, because a broadcast only reaches a device that is there to hear it
 *
 * - **A broadcast** (`categoryPreferencesUpdated`) names one category that just changed.
 * - **A connection** re-reads every cached block, in ONE conditional request ([PreferencesCatchUp], #26646) that the
 *   return to the foreground and the opening of an account share instead of sending their own. A phone is normally backgrounded or
 *   offline when its owner changes a setting on the web or on their iPhone, so the
 *   broadcast for that change is simply never delivered — and nothing replays it: the
 *   socket manager registers a listener, it does not fetch a backlog. Without this second
 *   trigger the block stayed stale *indefinitely*, which is the very symptom #4133 closed,
 *   one window further out.
 *
 * The connection trigger reads [SocketManager.connectionState] rather than the
 * [SocketManager.connected] signal, and the difference is the whole reliability of it: the
 * state is a `StateFlow`, so a collector that subscribes *after* the socket has already
 * landed still sees `CONNECTED` and still hydrates. The signal is a replayless
 * `SharedFlow` — the session opens by calling `connect()` and *then* `attach()`, so a
 * connection that completes before this collector starts would be missed, silently, on the
 * one path (cold start) that needs it most. Conflation also gives the rule its shape for
 * free: one hydration per genuine connection, none for a state that merely repeats.
 *
 * ## Why it re-reads instead of applying the payload
 *
 * `UserPreferencesCategoryUpdatedEventData` carries `{ userId, category }` — the NAME of
 * the block and nothing else. There is no snapshot to fold and no version to arbitrate
 * (unlike the conversation arm), so the only correct response is a targeted re-read of the
 * named category. Fabricating a value from the event is not an option the payload offers.
 *
 * ## Why a pending local write vetoes the re-read
 *
 * Preference writes are durable, not online-first: a toggle lands in the local store and an
 * outbox row carries it to the gateway whenever the network allows. So at the exact moment
 * this coordinator hydrates — a reconnection — the outbox is draining the very same lane,
 * and the two race. Fold the server's block first and the device paints the value the user
 * just replaced; the outbox then delivers the right one, leaving the SERVER correct and the
 * SCREEN reverted, with no further broadcast to undo it. A store that silently reverts a
 * setting is worse than one that is briefly stale, so a category with a still-deliverable
 * row of its kind is skipped: this device holds the newer value, and the outbox is already
 * on its way to say so.
 *
 * This veto guards the broadcast path too, and always did need to — the gateway echoes a
 * PATCH back to the account that sent it, so a toggle flipped twice in quick succession
 * could already race its own echo. The connection trigger only turns a narrow race into the
 * nominal one.
 *
 * ## Which categories are handled
 *
 * All seven (`privacy`, `audio`, `message`, `notification`, `video`, `document`, `application`). Notification, privacy
 * and audio fold onto their own stores; the four others are read and merged by [CategorySyncRepository], which also
 * holds the persisted list of categories edited locally and not yet confirmed. Every category is vetoed by that list
 * and by a deliverable outbox row of its kind, so a re-read never overwrites a change this device still owes the server.
 * An unknown name is ignored, not logged as an error.
 *
 * Constructed by `SdkModule` rather than by `@Inject`, for the reason every store in
 * that module is: the graph binds no `CoroutineScope`, so each owner of a long-lived
 * collector makes its own.
 *
 * A failed re-read is dropped silently: the local block keeps the value it had, which is
 * the same degradation as being offline. The next broadcast, or the next connection,
 * catches up — never a crash, and never a store reset to defaults on a network blip. This
 * is also what makes the hydration cache-first: the store paints from DataStore the instant
 * a screen asks, and this correction lands behind it or not at all.
 */
class PreferencesSyncCoordinator(
    private val socketManager: PreferencesSocketManager,
    private val connectionManager: SocketManager,
    private val preferencesApi: PreferencesApi,
    private val outboxRepository: OutboxRepository,
    private val notificationStore: NotificationPreferencesStore,
    private val privacyStore: PrivacyPreferencesStore,
    private val audioStore: AudioPreferencesStore,
    private val scope: CoroutineScope,
    /**
     * Le côté durable des sept catégories : le veto des attentes locales et la relecture des quatre blocs que seul
     * lui tient. Absent (`null`), le coordinateur se comporte comme avant — trois catégories, veto par la file.
     */
    private val categorySync: CategorySyncRepository? = null,
) {
    private var job: Job? = null
    private val catchUp: PreferencesCatchUp? =
        categorySync?.let { PreferencesCatchUp(it, notificationStore, privacyStore, audioStore) }

    /** Idempotent: a second call while already collecting is a no-op, not a second collector. */
    @Synchronized
    fun start() {
        if (job?.isActive == true) return
        job = scope.launch {
            launch {
                socketManager.categoryPreferencesUpdated.collect { category -> refreshCategory(category) }
            }
            launch { hydrateOnEachConnection() }
        }
    }

    /** Stops collecting (logout). Safe to call when never started. */
    @Synchronized
    fun stop() {
        job?.cancel()
        job = null
        catchUp?.invalidate()
    }

    /** Une coupure périme la lecture partagée : ce qui a changé pendant qu'elle durait n'est rejoué par personne. */
    private suspend fun hydrateOnEachConnection() {
        var wasConnected = false
        connectionManager.connectionState.collect { state ->
            val connected = state == SocketConnectionState.CONNECTED
            if (wasConnected && !connected) catchUp?.invalidate()
            wasConnected = connected
            if (connected) hydrateCachedCategories()
        }
    }

    /**
     * Relit les préférences à chaque compte qui s'ouvre (démarrage à froid, connexion, changement de compte), sans
     * attendre la socket : la bulle d'un vocal reçu suit le choix fait sur iOS ou le web dès l'ouverture. Une déconnexion
     * (`null`) a remis les blocs aux défauts : la même personne qui revient relit aussi.
     */
    suspend fun hydrateOnEachAccount(accountIds: Flow<String?>) {
        accountIds.distinctUntilChanged().collect { account ->
            if (account == null) catchUp?.invalidate() else hydrateCachedCategories()
        }
    }

    /**
     * Re-reads every block this device keeps a copy of — the catch-up a connection owes to
     * whatever changed while it was gone.
     *
     * One conditional request for the seven of them, shared by every trigger that fires while
     * it is in flight or just after it landed. A gateway that does not know that route gets the
     * per-category reads instead, one at a time: no screen is waiting on them, and a flapping
     * connection must not double its own burst.
     */
    suspend fun hydrateCachedCategories() {
        if (catchUp != null && catchUp.run() != PreferencesCatchUpOutcome.UNKNOWN_ROUTE) return
        CACHED_CATEGORIES.forEach { refreshCategory(it) }
    }

    /** Les règles de traduction jointes à la même lecture ; `false` : elle n'en répond pas, leur route s'en charge (#26646). */
    suspend fun readTranslationRules(): Boolean = catchUp?.translationRulesRead() ?: false

    /**
     * Re-read [category] and fold it onto its store, or do nothing when this client keeps
     * no copy of that block or still owes the server a write for it.
     *
     * `internal` rather than private on purpose: this is the whole behaviour, and the
     * collectors above are only triggers. Driving it directly is what lets every rule —
     * which categories are handled, what a failure does, what a projection preserves, what
     * a pending write vetoes — be asserted without staging a flow emission through a
     * background coroutine, where a missed delivery reads exactly like a missing write.
     */
    internal suspend fun refreshCategory(category: String) {
        when (category) {
            NOTIFICATION -> refreshNotification()
            PRIVACY -> refreshPrivacy()
            AUDIO -> refreshAudio()
            else -> refreshOtherBlock(category)
        }
    }

    /** Message, vidéo, document, application : relus par le dépôt de catégories, qui porte aussi leur veto. */
    private suspend fun refreshOtherBlock(category: String) {
        val repository = categorySync ?: return
        val named = me.meeshy.sdk.model.PendingPreferenceCategories.categoryNamed(category) ?: return
        repository.refreshBlock(named)
    }

    internal suspend fun refreshNotification() {
        if (owesWrite(PreferenceCategory.NOTIFICATION, OutboxKind.UPDATE_SETTINGS)) return
        when (val result = apiCall { preferencesApi.getNotification() }) {
            is NetworkResult.Success ->
                notificationStore.setPreferences(
                    result.data.toPreferences(notificationStore.preferences.value),
                )
            is NetworkResult.Failure ->
                Timber.w("Notification preferences refresh failed: %s", result.error.message)
        }
    }

    internal suspend fun refreshPrivacy() {
        if (owesWrite(PreferenceCategory.PRIVACY, OutboxKind.UPDATE_PRIVACY_SETTINGS)) return
        when (val result = apiCall { preferencesApi.getPrivacy() }) {
            is NetworkResult.Success ->
                privacyStore.setPreferences(result.data.toPreferences(privacyStore.preferences.value))
            is NetworkResult.Failure ->
                Timber.w("Privacy preferences refresh failed: %s", result.error.message)
        }
    }

    internal suspend fun refreshAudio() {
        if (owesWrite(PreferenceCategory.AUDIO, OutboxKind.UPDATE_AUDIO_SETTINGS)) return
        when (val result = apiCall { preferencesApi.getAudio() }) {
            is NetworkResult.Success ->
                audioStore.setPreferences(result.data.toPreferences(audioStore.preferences.value))
            is NetworkResult.Failure ->
                Timber.w("Audio preferences refresh failed: %s", result.error.message)
        }
    }

    /**
     * An unreadable queue answers `true` — skip. The two outcomes are not symmetric: a
     * needless skip leaves a block stale until the next connection, while a needless read
     * can overwrite a change the user made and this device has not pushed yet. Fail towards
     * the one the user can still recover from.
     *
     * `CancellationException` is re-thrown rather than answered: a cancelled collector is
     * not a queue that failed to answer, and swallowing it here would let a stopped
     * coordinator run one more fold on its way out.
     */
    private suspend fun owesWrite(category: PreferenceCategory, legacyKind: OutboxKind): Boolean =
        owesServerAWrite(legacyKind) || (categorySync?.owesWrite(category) ?: false)

    private suspend fun owesServerAWrite(kind: OutboxKind): Boolean =
        try {
            outboxRepository.hasDeliverable(OutboxLanes.SETTINGS, kind)
        } catch (cancellation: CancellationException) {
            throw cancellation
        } catch (error: Exception) {
            Timber.w(error, "Outbox unreadable; skipping %s preferences refresh", kind)
            true
        }

    private companion object {
        const val NOTIFICATION = "notification"
        const val PRIVACY = "privacy"
        const val AUDIO = "audio"

        /** The blocks this device caches, and therefore the only ones a connection re-reads. */
        val CACHED_CATEGORIES = listOf(NOTIFICATION, PRIVACY, AUDIO, "message", "video", "document", "application")
    }
}
