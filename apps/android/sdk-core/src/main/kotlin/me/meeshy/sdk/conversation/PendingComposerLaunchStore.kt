package me.meeshy.sdk.conversation

import java.util.concurrent.atomic.AtomicReference
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.sdk.model.composer.ComposerLaunch
import me.meeshy.sdk.model.composer.PendingComposerLaunch

/**
 * Le relais « ouvrir la conversation ET son appareil photo » (#22022) : la surface qui ouvre une conversation y pose
 * ce que le composeur doit lancer, le fil qui s'affiche le prend UNE fois. Une seule demande à la fois : la dernière
 * remplace la précédente, et elle s'oublie au-delà de [PendingComposerLaunch.WINDOW_MILLIS]. Même forme que le relais
 * de « Laisser un message » (`PendingVoicemailStore`, #21180).
 */
@Singleton
class PendingComposerLaunchStore internal constructor(private val clock: () -> Long) {

    @Inject constructor() : this(System::currentTimeMillis)

    private val pending = AtomicReference<PendingComposerLaunch?>(null)

    fun post(conversationId: String, launch: ComposerLaunch) {
        if (conversationId.isBlank()) return
        pending.set(PendingComposerLaunch(conversationId, launch, clock()))
    }

    /** Ce que le composeur de [conversationId] doit lancer, ou `null` ; la demande est consommée. */
    fun take(conversationId: String): ComposerLaunch? {
        while (true) {
            val current = pending.get() ?: return null
            if (!current.isFor(conversationId, clock())) return null
            if (pending.compareAndSet(current, null)) return current.launch
        }
    }
}
