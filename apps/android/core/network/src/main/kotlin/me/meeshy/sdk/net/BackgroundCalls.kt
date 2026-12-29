package me.meeshy.sdk.net

import me.meeshy.sdk.model.net.RetryDecision
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Request
import okhttp3.Response
import okio.Timeout
import java.io.IOException

/** Combien d'appels de fond courent de front ; les suivants attendent leur tour, premier demandé premier parti. */
internal class BackgroundLane(private val width: Int) {
    private val lock = Any()
    private val waiting = ArrayDeque<() -> Unit>()
    private var running = 0

    /** Lance [start] dès qu'une place se libère ; chaque départ rend sa place par [release]. */
    fun submit(start: () -> Unit) {
        val startsNow = synchronized(lock) {
            (running < width).also { hasRoom -> if (hasRoom) running++ else waiting.addLast(start) }
        }
        if (startsNow) start()
    }

    /** Retire un départ encore en attente ; `false` s'il est déjà parti. */
    fun withdraw(start: () -> Unit): Boolean = synchronized(lock) { waiting.remove(start) }

    fun release() {
        val next = synchronized(lock) {
            waiting.removeFirstOrNull().also { if (it == null) running-- }
        }
        next?.invoke()
    }
}

/** Jusqu'à quand chaque serveur demande qu'on le laisse : le dernier `Retry-After` reçu, d'où qu'il vienne (#26657). */
internal class ServerHolds(private val clock: () -> Long) {
    private val until = mutableMapOf<String, Long>()

    @Synchronized
    fun note(response: Response, refusalCode: () -> String?) {
        if (response.code !in RetryDecision.RETRYABLE_STATUS_CODES) return
        val retryAfter = response.header("Retry-After") ?: return
        val hold = RetryDecision.holdMillis(response.code, retryAfter, clock(), refusalCode()) ?: return
        val host = response.request.url.host
        until[host] = maxOf(until[host] ?: 0L, clock() + hold)
    }

    @Synchronized
    fun remainingMillis(request: Request): Long = ((until[request.url.host] ?: 0L) - clock()).coerceAtLeast(0L)
}

/** Ce que les appels de fond d'une même fabrique partagent. */
internal class BackgroundTraffic(val holds: ServerHolds, val pause: ReplayPause, val generation: () -> Long) {
    val lane = BackgroundLane(BACKGROUND_WIDTH)

    private companion object {
        /** Assez pour rattraper vite, assez peu pour que l'écran garde toujours des créneaux libres. */
        const val BACKGROUND_WIDTH = 4
    }
}

/**
 * Une LECTURE de rattrapage : jamais rejouée, elle attend que le serveur ait passé l'heure de son dernier `Retry-After`, puis
 * une place dans la file de fond. Une lecture d'écran ne traverse ni l'une ni l'autre (#26657).
 */
internal class BackgroundCall(
    private val call: Call,
    private val traffic: BackgroundTraffic,
    private val renew: () -> Call,
) : Call {
    private val askedUnder = traffic.generation()
    private val lock = Any()
    private var pending: Callback? = null
    private var canceled = false
    private val start: () -> Unit = ::run

    @Volatile
    private var disarm: () -> Unit = {}

    override fun request(): Request = call.request()

    override fun execute(): Response = call.execute()

    override fun enqueue(responseCallback: Callback) {
        val abandoned = synchronized(lock) {
            if (!canceled) pending = responseCallback
            canceled
        }
        if (abandoned) return responseCallback.onFailure(this, IOException("Canceled"))
        val hold = traffic.holds.remainingMillis(request())
        if (hold > 0) disarm = traffic.pause.arm(hold) { traffic.lane.submit(start) } else traffic.lane.submit(start)
    }

    private fun run() {
        val callback = synchronized(lock) { pending.also { pending = null } }
        when {
            callback == null -> traffic.lane.release()
            traffic.generation() != askedUnder -> settle { callback.onFailure(this, SessionEndedDuringRequestException()) }
            else -> call.enqueue(Relay(callback))
        }
    }

    private inline fun settle(deliver: () -> Unit) = try {
        deliver()
    } finally {
        traffic.lane.release()
    }

    override fun cancel() {
        val interrupted = synchronized(lock) {
            canceled = true
            pending.also { pending = null }
        }
        call.cancel()
        if (interrupted == null) return
        disarm()
        traffic.lane.withdraw(start)
        interrupted.onFailure(this, IOException("Canceled"))
    }

    override fun isExecuted(): Boolean = call.isExecuted() || synchronized(lock) { pending != null }

    override fun isCanceled(): Boolean = synchronized(lock) { canceled }

    override fun timeout(): Timeout = call.timeout()

    override fun clone(): Call = renew()

    private inner class Relay(private val callback: Callback) : Callback {
        override fun onFailure(call: Call, e: IOException) = settle { callback.onFailure(this@BackgroundCall, e) }

        override fun onResponse(call: Call, response: Response) = settle {
            traffic.holds.note(response) { refusalCodeOf(response) }
            callback.onResponse(this@BackgroundCall, response)
        }
    }
}
