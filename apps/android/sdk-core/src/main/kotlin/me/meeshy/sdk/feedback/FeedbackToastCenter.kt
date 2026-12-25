package me.meeshy.sdk.feedback

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import me.meeshy.sdk.model.feedback.FeedbackToast
import me.meeshy.sdk.model.feedback.FeedbackToastInfo
import me.meeshy.sdk.model.feedback.FeedbackToastKind

/** Comment un toast s'en va sans avoir été touché : fermé (délai, glissé, session finie), ou remplacé par un autre. */
public enum class FeedbackToastEnd { DISMISSED, REPLACED }

/**
 * Le présentateur UNIQUE des toasts de retour : miroir de `FeedbackToastManager` (iOS). Un seul toast à la fois,
 * un nouveau remplace le courant, un message identique dans la fenêtre de 2 s n'est pas ré-affiché. L'hôte
 * (`FeedbackToastCenterHost`) projette [current] et planifie la fermeture ; ce type n'a ni horloge de fermeture ni UI.
 */
@Singleton
public class FeedbackToastCenter internal constructor(private val clock: () -> Long) {

    @Inject public constructor() : this(System::currentTimeMillis)

    private val lock = Any()
    private var nextId = 1L
    private var lastShown: FeedbackToast? = null
    private var tapHandler: (() -> Unit)? = null
    private var endHandler: ((FeedbackToastEnd) -> Unit)? = null
    private val state = MutableStateFlow<FeedbackToast?>(null)

    public val current: StateFlow<FeedbackToast?> = state.asStateFlow()

    /**
     * Montre [message] ; [onTap] rend le toast cliquable (tap = action puis fermeture) ; [info] range sa précision derrière un
     * (i) ; [onEnd] dit qu'il s'en est allé sans être touché, à qui tient quelque chose pour lui.
     */
    public fun show(
        message: String,
        kind: FeedbackToastKind = FeedbackToastKind.SUCCESS,
        onTap: (() -> Unit)? = null,
        info: FeedbackToastInfo? = null,
        onEnd: ((FeedbackToastEnd) -> Unit)? = null,
    ) {
        if (message.isBlank()) return
        val replaced = synchronized(lock) {
            val now = clock()
            if (lastShown?.isDuplicateOf(message, kind, now) == true) return
            val toast = FeedbackToast(nextId++, message, kind, isTappable = onTap != null, shownAtMillis = now, info = info)
            lastShown = toast
            tapHandler = onTap
            endHandler.also {
                endHandler = onEnd
                state.value = toast
            }
        }
        replaced?.invoke(FeedbackToastEnd.REPLACED)
    }

    /**
     * Le tap de l'utilisateur : l'action s'exécute UNE fois, puis le toast se ferme. Sans effet sur un toast déjà remplacé.
     * Toucher l'ACTION est une nouvelle demande : la déduplication l'oublie, sans quoi « Réessayer » qui échoue de nouveau
     * dans les 2 s ne dirait plus rien (relecture 2 de la PR #24615).
     */
    public fun tap(id: Long) {
        val action = synchronized(lock) {
            if (state.value?.id != id) return
            tapHandler.also {
                if (it != null) lastShown = null
                tapHandler = null
                endHandler = null
                state.value = null
            }
        }
        action?.invoke()
    }

    /** Fermeture (délai écoulé, glissé vers le haut) : ne vise que le toast [id], jamais son successeur. */
    public fun dismiss(id: Long) {
        val ended = synchronized(lock) {
            if (state.value?.id != id) return
            close()
        }
        ended?.invoke(FeedbackToastEnd.DISMISSED)
    }

    /** Purge le toast, son action et la mémoire de déduplication : un toast de A ne survit pas à sa session. */
    public fun clear() {
        val ended = synchronized(lock) {
            lastShown = null
            close()
        }
        ended?.invoke(FeedbackToastEnd.DISMISSED)
    }

    /** Sous [lock]. Rend à qui dire que le toast est parti. */
    private fun close(): ((FeedbackToastEnd) -> Unit)? = endHandler.also {
        tapHandler = null
        endHandler = null
        state.value = null
    }
}
