package me.meeshy.sdk.session

import javax.inject.Inject
import javax.inject.Provider
import javax.inject.Singleton
import kotlin.coroutines.coroutineContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import timber.log.Timber

/** Ce qui doit se défaire SOUS la session qui finit ; [order] croissant. Un lot contribue par `@Provides @IntoSet`. */
public interface SessionEndingHook {
    public val order: Int get() = 0

    public suspend fun beforeCredentialsLeave()
}

/**
 * Les crochets de fin de session, miroir de `SessionEndingHooks` d'iOS (#24619) : ils tournent dans l'ordre, AVANT que les
 * jetons ne quittent l'appareil. Passé le délai, ils sont annulés et la sortie continue : un réseau lent ou absent ne la
 * retient jamais, et un crochet qui échoue n'empêche ni les suivants ni la sortie. Fermer l'écran qui a demandé la sortie
 * ne la coupe pas en route : les jetons s'effacent toujours.
 */
@Singleton
public class SessionEndingHooks internal constructor(
    private val hooks: () -> Collection<SessionEndingHook>,
    private val timeoutMillis: Long,
) {
    /** Résolus à la sortie seulement : ce qu'un crochet ferme peut lui-même dépendre de la session. */
    @Inject
    public constructor(hooks: Provider<Set<@JvmSuppressWildcards SessionEndingHook>>) : this({ hooks.get() }, TIMEOUT_MILLIS)

    public constructor(hooks: Collection<SessionEndingHook>) : this({ hooks }, TIMEOUT_MILLIS)

    public suspend fun runAll() {
        val pending = hooks().sortedBy { it.order }
        if (pending.isEmpty()) return
        withContext(NonCancellable) {
            withTimeoutOrNull(timeoutMillis) { pending.forEach { play(it) } }
        }
    }

    private suspend fun play(hook: SessionEndingHook) {
        try {
            hook.beforeCredentialsLeave()
        } catch (cancelled: CancellationException) {
            coroutineContext.ensureActive()
        } catch (error: Exception) {
            Timber.w(error, "Un crochet de fin de session a échoué")
        }
    }

    public companion object {
        public const val TIMEOUT_MILLIS: Long = 4_000L
    }
}
