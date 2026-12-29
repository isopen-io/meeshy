package me.meeshy.sdk.translation

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import me.meeshy.sdk.lifecycle.AppLifecycleHook
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.preferences.PreferenceSnapshotStore
import me.meeshy.sdk.session.PerAccountCache
import java.time.Instant
import java.util.concurrent.CopyOnWriteArrayList

/** Un écran ouvert sur des contenus traduisibles : il dit ce que la personne a sous les yeux, et reçoit ce qui arrive. */
interface TranslationContentHost {
    fun shows(contentId: String): Boolean

    /** Un contenu protégé ou supprimé ne paraît dans aucune pilule. */
    fun isClosedToReader(contentId: String): Boolean

    suspend fun translationArrived(entry: TranslationRequestLedger.Entry)

    fun display(language: String, contentId: String)
}

/** La pilule : une demande conclue se dit une fois. */
fun interface TranslationAnnouncing {
    fun announce(entry: TranslationRequestLedger.Entry, announcement: TranslationAnnouncement, open: () -> Unit)
}

/**
 * **Les demandes de traduction de ce compte (#26314).** Elles survivent à la feuille, à l'écran et à l'app : le registre est
 * gardé par compte, repart au retour du réseau et s'efface à la déconnexion. Jumeau de `TranslationRequestCenter.swift` et
 * de `apps/web/src/lib/translation/{requests,live}.ts`. Aucun texte ne passe ici.
 *
 * [scope] n'exécute qu'une chose à la fois : le registre n'a qu'un écrivain.
 */
class TranslationRequestCenter(
    private val service: TranslationRequestsProviding,
    private val store: PreferenceSnapshotStore,
    private val currentAccount: () -> String?,
    private val nowMillis: () -> Long,
    private val announcer: TranslationAnnouncing,
    private val scope: CoroutineScope,
    val quality: TranslationQualityReporter? = null,
    /** Le temps de réunir les demandes d'un même geste (une suite de messages) en un seul envoi par langue ; `0` : aucune attente. */
    private val gatherMillis: Long = 0,
) : AppLifecycleHook, PerAccountCache {

    /** Les contenus à envoyer, par compte et par langue. Seul [scope] y touche. */
    private val gathered = LinkedHashMap<Pair<String?, String>, List<TranslationRequest.Target>>()

    /** Ce qui est en route vers le serveur, par compte : un retour pendant l'envoi ne le renvoie pas. Seul [scope] y touche. */
    private val leaving = mutableSetOf<Pair<String?, String>>()

    private val mutableLedger = MutableStateFlow(TranslationRequestLedger())
    val ledger: StateFlow<TranslationRequestLedger> = mutableLedger.asStateFlow()

    private val mutableSheetContentId = MutableStateFlow<String?>(null)

    /** Le contenu dont la feuille est à ouvrir, dit par la pilule d'un échec. L'écran qui le porte l'ouvre et l'efface. */
    val sheetContentId: StateFlow<String?> = mutableSheetContentId.asStateFlow()

    private val mutablePlaces = MutableSharedFlow<TranslationPlace>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    /** Le contenu qu'une pilule touchée demande d'ouvrir. */
    val placesToOpen: SharedFlow<TranslationPlace> = mutablePlaces.asSharedFlow()

    private val hosts = CopyOnWriteArrayList<TranslationContentHost>()
    private val awaitedLanguages = MutableStateFlow<Map<String, String>>(emptyMap())
    private val binding = Mutex()
    private val storage = Mutex()

    @Volatile
    private var account: String? = null
    private var lastSyncMillis: Long? = null

    /** L'attente en cours après un frein : une seule, quel que soit le nombre de demandes freinées. */
    @Volatile
    private var throttled: Job? = null

    @Volatile
    private var isForeground = false

    /** Ce que deviennent les demandes de chaque message d'une conversation : seules les rangées touchées se redessinent. */
    fun underWay(conversationId: String, online: Flow<Boolean>): Flow<Map<String, TranslationUnderWay>> =
        combine(ledger, online) { current, isOnline ->
            current.entries.values
                .filter { (it.place as? TranslationPlace.Message)?.conversationId == conversationId }
                .groupBy { it.contentId }
                .mapValues { (_, requests) -> TranslationUnderWay.of(requests, isOnline) }
                .filterValues { it.requests.isNotEmpty() }
        }.distinctUntilChanged()

    // Les écrans

    /** Un écran qui s'ouvre reçoit la langue choisie depuis une pilule, et redemande où en sont les demandes. */
    fun attach(host: TranslationContentHost) {
        hosts.addIfAbsent(host)
        awaitedLanguages.value.forEach { (contentId, language) -> host.display(language, contentId) }
        scope.launch { sync() }
    }

    fun detach(host: TranslationContentHost) {
        hosts.remove(host)
    }

    /** L'écran a montré ce contenu dans la langue attendue : elle ne se rejoue pas à la prochaine ouverture. */
    fun adopted(contentId: String) = awaitedLanguages.update { it - contentId }

    fun sheetOpened(contentId: String) = mutableSheetContentId.update { if (it == contentId) null else it }

    // Demander

    /** Demande à Meeshy. Redemander ce qui est en route ne lance rien. */
    fun ask(target: TranslationRequest.Target, language: String, place: TranslationPlace) {
        scope.launch {
            if (!bindAccount() || isRunning(target, language)) return@launch
            begin(target, language, place, TranslationEngine.MEESHY, mayReachServer = true)
            sendGathered(target, language)
        }
    }

    /** L'appareil traduit ce contenu. S'il n'y arrive pas, la demande passe à Meeshy quand le contenu peut sortir. */
    fun follow(
        target: TranslationRequest.Target,
        language: String,
        place: TranslationPlace,
        mayLeaveDevice: Boolean,
        translate: suspend () -> Boolean,
    ) {
        scope.launch {
            if (!bindAccount() || isRunning(target, language)) return@launch
            val owner = account
            begin(target, language, place, TranslationEngine.DEVICE, mayReachServer = mayLeaveDevice)
            val isDone = translate()
            if (account != owner) return@launch
            if (isDone || !mayLeaveDevice) {
                settle(TranslationRequestLedger.keyOf(target, language), TranslationRequest.Failure.UNAVAILABLE.takeUnless { isDone })
                return@launch
            }
            begin(target, language, place, TranslationEngine.MEESHY, mayReachServer = true)
            sendGathered(target, language)
        }
    }

    private fun isRunning(target: TranslationRequest.Target, language: String): Boolean =
        ledger.value.entries[TranslationRequestLedger.keyOf(target, language)]?.request?.state?.isSettled == false

    private suspend fun begin(
        target: TranslationRequest.Target, language: String, place: TranslationPlace?, engine: TranslationEngine, mayReachServer: Boolean,
    ) {
        mutableLedger.update { it.begin(target, language, place, engine, mayReachServer, nowMillis()) }
        save()
    }

    /** Le premier contenu d'un geste attend les suivants ; la première attente finie envoie toute la suite. */
    private suspend fun sendGathered(target: TranslationRequest.Target, language: String) {
        val owner = account
        val suite = owner to language
        gathered[suite] = gathered[suite].orEmpty() + target
        if (gatherMillis > 0) delay(gatherMillis)
        val targets = gathered.remove(suite) ?: return
        if (account == owner) send(targets, language)
    }

    /** Envoie ce qui attend encore, et rien de ce qu'un autre retour a déjà fait partir. `true` : le serveur a freiné la suite. */
    private suspend fun send(targets: List<TranslationRequest.Target>, language: String): Boolean {
        val owner = account
        val waiting = targets.map { TranslationRequestLedger.keyOf(it, language) to it }
            .filter { (key, _) -> (owner to key) !in leaving && ledger.value.entries[key]?.isToSend == true }
        if (waiting.isEmpty()) return false
        val departures = waiting.map { (key, _) -> owner to key }.toSet()
        leaving += departures
        val outcomes = try {
            service.askTogether(waiting.map { it.second }, language)
        } finally {
            leaving -= departures
        }
        waiting.zip(outcomes).forEach { (sent, outcome) ->
            if (account != owner) return false
            when (outcome) {
                is TranslationAskOutcome.Served -> adopt(outcome.request)
                is TranslationAskOutcome.Refused -> settle(sent.first, outcome.failure)
                TranslationAskOutcome.Throttled -> resendAfterThrottle()
                // Sans réponse du serveur, la demande reste « à envoyer » et repart au prochain retour.
                TranslationAskOutcome.NoAnswer -> Unit
            }
        }
        return outcomes.any { it == TranslationAskOutcome.Throttled }
    }

    /**
     * Ce qui attend part ensemble, une suite par langue. Le frein vaut pour tout le compte : au premier, le reste attend la
     * même minute au lieu d'être refusé à son tour. Rien ne part au nom du compte suivant.
     */
    private suspend fun sendUnsent() {
        val owner = account
        val suites = ledger.value.unsent.groupBy({ it.request.targetLanguage }, { it.request.target })
        for ((language, targets) in suites) {
            if (account != owner || send(targets, language)) return
        }
    }

    /**
     * Un frein n'a pas d'autre déclencheur que le temps : ni le réseau ni l'app ne sont partis. Une demande restée sans
     * réponse trop longtemps finit par se dire échouée ([sync]). Jumeau de `resendAfterThrottle` sur iOS (#26658).
     */
    private fun resendAfterThrottle() {
        if (throttled != null) return
        throttled = scope.launch {
            delay(THROTTLE_WINDOW_MILLIS)
            throttled = null
            lastSyncMillis = null
            sync()
        }
    }

    // Recevoir

    fun receive(served: TranslationRequest) {
        scope.launch { if (bindAccount()) adopt(served) }
    }

    private suspend fun adopt(served: TranslationRequest) {
        mutableLedger.update { it.receive(served) }
        save()
        conclude(TranslationRequestLedger.keyOf(served.target, served.targetLanguage))
    }

    private suspend fun settle(key: String, failure: TranslationRequest.Failure?) {
        mutableLedger.update { it.settle(key, failure, nowMillis()) }
        save()
        conclude(key)
    }

    private suspend fun conclude(key: String) {
        val entry = ledger.value.entries[key]?.takeIf { it.request.state.isSettled && !it.isAnnounced } ?: return
        mutableLedger.update { it.markAnnounced(key) }
        save()
        if (entry.request.state != TranslationRequest.State.FAILED) {
            hosts.forEach { host -> scope.launch { host.translationArrived(entry) } }
        }
        val announcement = TranslationAnnouncement.of(
            state = entry.request.state,
            failure = entry.request.failure,
            isAutomatic = false,
            isVisible = isForeground && isShown(entry),
            isProtected = entry.request.failure == TranslationRequest.Failure.CONTENT_GONE || hosts.any { it.isClosedToReader(entry.contentId) },
            wasAnnounced = false,
        ) ?: return
        announcer.announce(entry, announcement) { open(entry, announcement.opens) }
    }

    // Revenir

    override suspend fun onForeground() {
        isForeground = true
        resume()
    }

    override suspend fun onBackground() {
        isForeground = false
    }

    /** Au retour du réseau ou de l'app. */
    fun resume() {
        scope.launch { sync() }
    }

    /**
     * Ce qui n'est pas parti repart, et le serveur dit où en est le reste. Sans demande en cours, rien à lui demander
     * (#26647) : la fin d'une demande arrive par le socket, et celles d'un autre appareil entrent muettes.
     */
    private suspend fun sync() {
        if (!bindAccount()) return
        val now = nowMillis()
        if (lastSyncMillis?.let { now - it < SYNC_INTERVAL_MILLIS } == true) return
        lastSyncMillis = now
        val owner = account
        relaySilentDevices()
        sendUnsent()
        if (account != owner) return
        if (ledger.value.isAwaitingServer) {
            val served = service.mine()
            if (account != owner) return
            served?.forEach { adopt(it) }
        }
        mutableLedger.update { it.expire(nowMillis()) }
        save()
        ledger.value.toAnnounce.forEach { conclude(it.key) }
    }

    /** L'app a été fermée pendant que l'appareil traduisait : la demande reprend chez Meeshy, ou se dit échouée. */
    private suspend fun relaySilentDevices() {
        val silent = ledger.value.entries.filterValues { entry ->
            entry.request.engine == TranslationEngine.DEVICE && !entry.request.state.isSettled &&
                nowMillis() - Instant.parse(entry.request.requestedAt).toEpochMilli() >= DEVICE_SILENCE_MILLIS
        }
        silent.forEach { (key, entry) ->
            if (entry.isUnsent) {
                begin(entry.request.target, entry.request.targetLanguage, entry.place, TranslationEngine.MEESHY, mayReachServer = true)
            } else {
                settle(key, TranslationRequest.Failure.UNAVAILABLE)
            }
        }
    }

    // Ouvrir depuis la pilule

    private fun open(entry: TranslationRequestLedger.Entry, destination: TranslationAnnouncement.Destination) {
        val language = entry.request.targetLanguage
        when (destination) {
            TranslationAnnouncement.Destination.SHEET -> mutableSheetContentId.update { entry.contentId }
            TranslationAnnouncement.Destination.CONTENT -> {
                awaitedLanguages.update { it + (entry.contentId to language) }
                hosts.forEach { it.display(language, entry.contentId) }
            }
        }
        // Un contenu déjà sous les yeux ne s'ouvre pas une seconde fois.
        entry.place?.takeUnless { isShown(entry) }?.let(mutablePlaces::tryEmit)
    }

    private fun isShown(entry: TranslationRequestLedger.Entry): Boolean = hosts.any { it.shows(entry.contentId) }

    // Le compte

    /** Les demandes d'un compte ne se lisent jamais depuis un autre. `false` : personne n'est connecté. */
    private suspend fun bindAccount(): Boolean = binding.withLock {
        val current = currentAccount()?.takeIf { it.isNotBlank() }
        if (current == account) return@withLock current != null
        account = current
        lastSyncMillis = null
        awaitedLanguages.update { emptyMap() }
        mutableSheetContentId.update { null }
        val stored = current?.let { store.observe(keyOf(it)).first() }
        mutableLedger.update {
            stored?.let { raw -> runCatching { MeeshyApi.json.decodeFromString<TranslationRequestLedger>(raw) }.getOrNull() } ?: TranslationRequestLedger()
        }
        current != null
    }

    private suspend fun save() {
        storage.withLock {
            account?.let { store.save(keyOf(it), MeeshyApi.json.encodeToString(ledger.value), nowMillis()) }
        }
    }

    /** Déconnexion : rien de ce qui a été demandé ne reste, ni en mémoire ni sur l'appareil. */
    override suspend fun clear() {
        val owner = account
        account = null
        throttled?.cancel()
        throttled = null
        storage.withLock { owner?.let { store.save(keyOf(it), EMPTY, nowMillis()) } }
        lastSyncMillis = null
        mutableLedger.update { TranslationRequestLedger() }
        awaitedLanguages.update { emptyMap() }
        mutableSheetContentId.update { null }
    }

    internal companion object {
        /** Un appareil qui ne répond plus après ce délai rend la main à Meeshy. */
        const val DEVICE_SILENCE_MILLIS: Long = 45_000
        const val SYNC_INTERVAL_MILLIS: Long = 15_000
        const val GATHER_MILLIS: Long = 40

        /** La passerelle compte ces demandes à la minute. */
        const val THROTTLE_WINDOW_MILLIS: Long = 60_000
        private const val EMPTY = "{}"

        fun keyOf(account: String): String = "translation-requests:$account"
    }
}
