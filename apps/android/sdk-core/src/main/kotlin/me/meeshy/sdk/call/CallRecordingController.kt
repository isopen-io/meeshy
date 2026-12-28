package me.meeshy.sdk.call

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.call.CallRecordingAdmission
import me.meeshy.sdk.model.call.CallRecordingCapture
import me.meeshy.sdk.model.call.CallRecordingKind
import me.meeshy.sdk.model.call.CallRecordingNotice
import me.meeshy.sdk.model.call.CallRecordingPhase
import me.meeshy.sdk.model.call.CallRecordingRefusal
import me.meeshy.sdk.model.call.CallRecordingReduction
import me.meeshy.sdk.model.call.CallRecordingRegime
import me.meeshy.sdk.model.call.CallRecordingRules
import me.meeshy.sdk.model.call.CallRecordingSocketEvent
import me.meeshy.sdk.model.call.CallRecordingState
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.CallRecordingApi
import java.io.File
import java.util.concurrent.atomic.AtomicLong
import javax.inject.Inject
import javax.inject.Singleton

/**
 * L'enregistrement d'un appel, côté appareil : demander, consentir, montrer à TOUS qu'on
 * enregistre, capter chez l'enregistreur, puis déposer le fichier et le rattacher à la bulle.
 *
 * La passerelle est l'autorité. Ce contrôleur ne démarre JAMAIS la capture sur sa propre
 * décision : seule la diffusion `call:recording-started` qui nomme ce lecteur enregistreur
 * l'allume, et toute diffusion d'arrêt (refus, délai de 30 s, arrivée d'un participant, fin
 * d'appel) l'éteint. Les règles sont [CallRecordingRules] ; ici, les effets. Miroir de
 * `CallRecordingController` (iOS) et de `call-recording.ts` (web).
 */
@Singleton
class CallRecordingController internal constructor(
    private val signals: CallRecordingSignals,
    private val capturer: CallRecordingCapturer,
    private val uploader: CallRecordingUploader,
    private val linker: CallRecordingApi,
    private val viewer: CallRecordingViewer,
    private val encryption: CallRecordingEncryptionGate,
    private val scope: CoroutineScope,
    private val wait: suspend (Long) -> Unit,
    private val fileDirectory: () -> File,
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
    private val _state: MutableStateFlow<CallRecordingState> = MutableStateFlow(CallRecordingState()),
) {
    @Inject
    constructor(
        signals: CallRecordingSignals,
        capturer: CallRecordingCapturer,
        uploader: CallRecordingUploader,
        linker: CallRecordingApi,
        viewer: CallRecordingViewer,
        encryption: CallRecordingEncryptionGate,
    ) : this(
        signals, capturer, uploader, linker, viewer, encryption,
        CoroutineScope(SupervisorJob() + Dispatchers.Default),
        { delay(it) },
        { File(System.getProperty("java.io.tmpdir") ?: ".") },
    )

    val state: StateFlow<CallRecordingState> = _state.asStateFlow()

    private val _regime = MutableStateFlow(CallRecordingRegime.Unread)

    /** #22294 — le régime de la conversation de l'appel : le panneau n'offre ses choix que s'il est [CallRecordingRegime.Open]. */
    val regime: StateFlow<CallRecordingRegime> = _regime.asStateFlow()

    @Volatile
    private var regimeConversationId: String? = null

    private var regimeRead: Job? = null

    private val regimeReads = AtomicLong()

    @Volatile
    var host: CallRecordingHost? = null

    /** Les conversations où l'appel a vécu depuis le début de la capture ; `null`, sans conversation, refusera l'envoi. */
    private class ActiveCapture(val callId: String, val recordingId: String, val file: File, conversationId: String?) {
        val conversations = MutableStateFlow(setOf(conversationId))
    }

    @Volatile
    private var activeCapture: ActiveCapture? = null

    private var saving: Job? = null

    init {
        scope.launch {
            signals.events.collect { event ->
                try {
                    reduce { CallRecordingRules.onSocketEvent(it, event, host?.recordingCallId, viewer.id(), clock()) }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    // une diffusion illisible ne doit pas éteindre l'écoute
                }
            }
        }
    }

    /** Le bouton Enregistrer n'est proposé qu'une fois l'appel établi, et si l'appareil sait capter. */
    fun mayRequest(): Boolean = capturer.isAvailable && host?.isEstablished == true && !_state.value.phase.isActive

    /** Lu quand l'appel s'établit, puis à l'ouverture du panneau ; la demande le relit avant de partir. */
    fun verifyRegime(): Job? {
        val callHost = host ?: return null
        if (callHost.recordingCallId == null) return null
        val conversationId = callHost.conversationId
        follow(conversationId)
        regimeRead?.cancel()
        return scope.launch { readRegime(conversationId) }.also { regimeRead = it }
    }

    /** Le régime lu d'une autre conversation ne vaut rien pour celle-ci. */
    private fun follow(conversationId: String?) {
        if (conversationId == regimeConversationId) return
        regimeConversationId = conversationId
        _regime.value = CallRecordingRegime.Unread
    }

    /** Seule la lecture la plus récente parle : une réponse partie avant une autre, ou avant la fin de l'appel, se tait. */
    private suspend fun readRegime(conversationId: String?): CallRecordingRegime {
        val ticket = regimeReads.incrementAndGet()
        val read = CallRecordingRules.regimeOf(encryption.isEndToEnd(conversationId))
        if (ticket == regimeReads.get() && conversationId == regimeConversationId) _regime.value = read
        return read
    }

    fun request(kind: CallRecordingKind): Job? {
        val callHost = host ?: return null
        val callId = callHost.recordingCallId
        if (callId == null || !callHost.isEstablished) return null
        val asked = commit { CallRecordingRules.ask(it, callId, kind)?.let(::CallRecordingReduction) } ?: return null
        val ticket = asked.state.askTicket
        val conversationId = callHost.conversationId
        follow(conversationId)
        return scope.launch {
            val admission = CallRecordingRules.admission(
                connected = true,
                callId = callId,
                endToEnd = readRegime(conversationId) == CallRecordingRegime.Refused,
            )
            if (admission == CallRecordingAdmission.EndToEnd) {
                _state.update { current ->
                    if (CallRecordingRules.isAwaiting(current, callId, ticket)) {
                        CallRecordingRules.refusedEndToEnd(current.copy(phase = CallRecordingPhase.Idle))
                    } else {
                        CallRecordingRules.askAbandoned(current, ticket)
                    }
                }
                return@launch
            }
            if (ticket in _state.value.cancelledAsks) {
                _state.update { CallRecordingRules.askAbandoned(it, ticket) }
                return@launch
            }
            signals.request(callId, kind).fold(
                onSuccess = { recordingId ->
                    reduce { CallRecordingRules.askAccepted(it, callId, ticket, recordingId, viewer.id().orEmpty()) }
                },
                onFailure = { failure ->
                    val code = (failure as? CallRecordingRefusal)?.code ?: "INTERNAL_ERROR"
                    _state.update { CallRecordingRules.askRefused(it, callId, ticket, code, clock()) }
                },
            )
        }
    }

    fun answer(accepted: Boolean): Job? {
        val pending = _state.value.phase as? CallRecordingPhase.Pending ?: return null
        if (!CallRecordingRules.mayAnswer(_state.value)) return null
        _state.update { CallRecordingRules.answered(it) }
        if (!accepted) return scope.launch { signals.answer(pending.callId, pending.recordingId, false) }
        val conversationId = host?.conversationId
        follow(conversationId)
        return scope.launch {
            val consents = readRegime(conversationId) == CallRecordingRegime.Open
            if (!consents && host?.recordingCallId == pending.callId) _state.update(CallRecordingRules::refusedEndToEnd)
            signals.answer(pending.callId, pending.recordingId, consents)
        }
    }

    /** L'appel vient de changer de conversation : la capture en cours s'en souvient, même une fois l'appel oublié. */
    fun conversationMoved(callId: String, conversationId: String) {
        activeCapture?.takeIf { it.callId == callId }?.conversations?.update { it + conversationId }
    }

    fun stop(): Job? = reduce(CallRecordingRules::stop)

    fun dismissNotice() {
        _state.update { CallRecordingRules.withNotice(it, null) }
    }

    fun callEnded() {
        regimeRead?.cancel()
        regimeReads.incrementAndGet()
        regimeConversationId = null
        _regime.value = CallRecordingRegime.Unread
        reduce(CallRecordingRules::callEnded)
    }

    private fun reduce(transform: (CallRecordingState) -> CallRecordingReduction): Job? = applyEffects(commit(transform))

    /**
     * Écrit une réduction sans écraser une écriture venue d'un autre fil (la diffusion, le geste
     * et l'accusé se croisent) : l'état a changé entre-temps, [transform] est rejouée sur le
     * courant ; `null`, elle renonce et rien n'est écrit.
     */
    private fun <R : CallRecordingReduction?> commit(transform: (CallRecordingState) -> R): R {
        while (true) {
            val current = _state.value
            val reduction = transform(current)
            if (reduction == null || _state.compareAndSet(current, reduction.state)) return reduction
        }
    }

    private fun applyEffects(reduction: CallRecordingReduction): Job? {
        when (val capture = reduction.capture) {
            CallRecordingCapture.None -> Unit
            is CallRecordingCapture.Begin -> beginCapture(capture)
            CallRecordingCapture.Finish -> finishCapture()
        }
        return reduction.emitStopFor?.let { (callId, recordingId) -> scope.launch { signals.stop(callId, recordingId) } }
    }

    private fun beginCapture(capture: CallRecordingCapture.Begin) {
        val conversationId = host?.conversationId
        if (encryption.remembersEndToEnd(conversationId)) {
            reduce(CallRecordingRules::captureRefusedEndToEnd)
            return
        }
        val extension = if (capture.kind == CallRecordingKind.VIDEO) "mp4" else "m4a"
        val file = File(fileDirectory(), "appel-${capture.callId}-${capture.recordingId}.$extension")
        if (capturer.start(file, capture.kind)) {
            activeCapture = ActiveCapture(capture.callId, capture.recordingId, file, conversationId)
            // la bascule a pu passer pendant que la capture démarrait
            host?.takeIf { it.recordingCallId == capture.callId }?.conversationId?.let { conversationMoved(capture.callId, it) }
            return
        }
        reduce(CallRecordingRules::captureFailed)
    }

    private fun finishCapture() {
        val capture = activeCapture ?: return
        activeCapture = null
        val file = capturer.stop() ?: return
        saving = scope.launch { save(capture, file) }
    }

    /** La conversation a pu passer au bout en bout, ou changer, pendant la capture : le fichier reste ici, puis s'efface. */
    private suspend fun mayLeaveTheDevice(conversations: Set<String?>): Boolean =
        conversations.all { CallRecordingRules.regimeOf(encryption.isEndToEnd(it)) == CallRecordingRegime.Open }

    private suspend fun save(capture: ActiveCapture, file: File) {
        val mime = if (file.extension == "mp4") "video/mp4" else "audio/mp4"
        try {
            if (!mayLeaveTheDevice(capture.conversations.value)) {
                _state.update(CallRecordingRules::refusedEndToEnd)
                return
            }
            val attachmentId = uploader.upload(file, mime).getOrThrow()
            val linked = linker.link(capture.callId, capture.recordingId, attachmentId, wait)
            _state.update { CallRecordingRules.withNotice(it, if (linked is NetworkResult.Success) CallRecordingNotice.Saved else CallRecordingNotice.SaveFailed) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            _state.update { CallRecordingRules.withNotice(it, CallRecordingNotice.SaveFailed) }
        } finally {
            file.delete()
        }
    }
}
