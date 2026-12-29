package me.meeshy.sdk.net

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.ThreadContextElement
import kotlinx.coroutines.asContextElement
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.model.net.EndpointRetryPolicy
import me.meeshy.sdk.model.net.RetryDecision
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Request
import okhttp3.Response
import okio.Timeout
import java.io.IOException
import kotlin.random.Random

/** Le marqueur « rattrapage de fond » de la coroutine appelante, lu quand Retrofit construit l'appel sur son fil. */
private object BackgroundCatchUp {
    private val current = ThreadLocal<Boolean?>()

    val isRunning: Boolean get() = current.get() == true

    fun element(): ThreadContextElement<Boolean?> = current.asContextElement(true)
}

/**
 * Exécute [block] sans qu'aucune de ses requêtes ne soit rejouée (#26657) : un rattrapage de fond
 * laisse son déclencheur (reconnexion, retour au premier plan, passe suivante) le relancer. Ses lectures passent par une file
 * étroite ([BackgroundCall]) : elles ne prennent jamais les créneaux d'une lecture d'écran.
 */
public suspend fun <T> withoutReplay(block: suspend () -> T): T = withContext(BackgroundCatchUp.element()) { block() }

/**
 * La relecture qu'un ÉCRAN fait à la reconnexion (#26657) : un rattrapage de fond ([withoutReplay]) dès que [isShown], parce
 * que le contenu reste sous les yeux du lecteur ; une lecture d'écran, rejouée, quand l'écran n'a encore rien à montrer.
 */
public suspend fun <T> catchingUp(isShown: Boolean, block: suspend () -> T): T = if (isShown) withoutReplay(block) else block()

/** `true` dans un bloc [withoutReplay] : la requête construite ici ne sera pas rejouée. */
public val runsWithoutReplay: Boolean get() = BackgroundCatchUp.isRunning

/** Arme `resume` dans `delayMillis` sans occuper de fil, et rend de quoi le désarmer. */
public fun interface ReplayPause {
    public fun arm(delayMillis: Long, resume: () -> Unit): () -> Unit

    public companion object {
        public fun onCoroutines(scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)): ReplayPause =
            ReplayPause { delayMillis, resume ->
                val waiting = scope.launch {
                    delay(delayMillis)
                    resume()
                }
                return@ReplayPause { waiting.cancel() }
            }
    }
}

/**
 * **Le rejeu (429, 503, et 502 / 504 d'une lecture) vit AUTOUR de l'appel Retrofit, jamais dedans** (#26657). Un appel
 * refusé est TERMINÉ : son fil et son créneau du répartiteur sont rendus, l'attente de [RetryDecision] ne tient aucun
 * fil, et annuler la coroutine appelante la réveille aussitôt. Un intercepteur, lui, dormait jusqu'à 90 s dans le fil de
 * l'appel.
 *
 * N'y passent que les appels asynchrones de Retrofit : la poignée de main de la socket, qui prend le client nu, a sa propre
 * échelle. Jamais rejoués : une route dont la politique est « jamais » (`/signal/…`), une méthode [NeverRetried], un
 * corps qui ne s'émet qu'une fois, un rattrapage de fond ([withoutReplay]), et les refus que [RetryDecision] nomme.
 *
 * Chaque essai traverse tout le socle, donc prend le jeton COURANT. D'où la borne de session : un appel demandé sous une
 * session finie pendant l'attente ne repart pas sous la suivante ([SessionEndedDuringRequestException]).
 */
public class ReplayingCallFactory(
    public val delegate: Call.Factory,
    private val transition: SessionTransitionFlags = SessionTransitionFlags(),
    private val pause: ReplayPause = ReplayPause.onCoroutines(),
    private val clock: () -> Long = System::currentTimeMillis,
    private val jitter: () -> Double = { Random.nextDouble() },
) : Call.Factory {

    private val holds = ServerHolds(clock)
    private val background = BackgroundTraffic(holds, pause) { transition.generation }

    override fun newCall(request: Request): Call = when {
        BackgroundCatchUp.isRunning -> if (request.method == "GET") backgroundCall(request) else delegate.newCall(request)
        request.mayBeReplayed() -> ReplayingCall(request)
        else -> delegate.newCall(request)
    }

    private fun backgroundCall(request: Request): Call =
        BackgroundCall(delegate.newCall(request), background) { backgroundCall(request) }

    private fun Request.mayBeReplayed(): Boolean =
        !isNeverRetried() && routePolicy().retryPolicy == EndpointRetryPolicy.STANDARD && body?.isOneShot() != true

    private fun Request.isRead(): Boolean = method == "GET" || method == "HEAD"

    private fun delayBeforeReplay(response: Response, attempt: Int, isRead: Boolean): Long? {
        if (!RetryDecision.isRetryable(response.code, isRead)) return null
        val refusalCode = refusalCodeOf(response)
        holds.note(response) { refusalCode }
        if (!RetryDecision.shouldRetry(response.code, attempt, EndpointRetryPolicy.STANDARD, refusalCode, isRead)) return null
        return RetryDecision.delayMillis(response.code, attempt, response.header("Retry-After"), clock(), jitter(), refusalCode)
    }

    private inner class ReplayingCall(private val request: Request) : Call {
        private val askedUnder = transition.generation
        private val lock = Any()
        private var current: Call = delegate.newCall(request)
        private var replays = 0
        private var waiting: Callback? = null

        @Volatile
        private var disarm: () -> Unit = {}
        private var canceled = false

        override fun request(): Request = request

        /** Un appel bloquant ne se rejoue pas : l'attente tiendrait le fil de l'appelant. */
        override fun execute(): Response = inFlight().execute()

        override fun enqueue(responseCallback: Callback) = inFlight().enqueue(Relay(responseCallback))

        override fun cancel() {
            val (call, interrupted) = synchronized(lock) {
                canceled = true
                (current to waiting).also { waiting = null }
            }
            call.cancel()
            if (interrupted == null) return
            disarm()
            interrupted.onFailure(this, IOException("Canceled"))
        }

        override fun isExecuted(): Boolean = inFlight().isExecuted()

        override fun isCanceled(): Boolean = synchronized(lock) { canceled }

        override fun timeout(): Timeout = inFlight().timeout()

        override fun clone(): Call = ReplayingCall(request)

        private fun inFlight(): Call = synchronized(lock) { current }

        private fun replayLater(delayMillis: Long, callback: Callback) {
            val abandoned = synchronized(lock) {
                if (!canceled) waiting = callback
                canceled
            }
            if (abandoned) return callback.onFailure(this, IOException("Canceled"))
            disarm = pause.arm(delayMillis) { resume() }
        }

        private fun resume() {
            val callback = synchronized(lock) {
                waiting?.also {
                    waiting = null
                    replays++
                    if (transition.generation == askedUnder) current = delegate.newCall(request)
                }
            } ?: return
            if (transition.generation != askedUnder) return callback.onFailure(this, SessionEndedDuringRequestException())
            inFlight().enqueue(Relay(callback))
        }

        private inner class Relay(private val callback: Callback) : Callback {
            override fun onFailure(call: Call, e: IOException) = callback.onFailure(this@ReplayingCall, e)

            override fun onResponse(call: Call, response: Response) {
                val delayMillis = delayBeforeReplay(response, synchronized(lock) { replays }, request.isRead())
                    ?: return callback.onResponse(this@ReplayingCall, response)
                response.close()
                replayLater(delayMillis, callback)
            }
        }
    }
}

private const val PEEK_LIMIT_BYTES = 8_192L

/** Le code machine d'un refus, lu sans consommer le corps. */
internal fun refusalCodeOf(response: Response): String? = runCatching {
    val body = response.peekBody(PEEK_LIMIT_BYTES).string()
    MeeshyApi.json.parseToJsonElement(body).jsonObject["code"]?.jsonPrimitive?.contentOrNull
}.getOrNull()
