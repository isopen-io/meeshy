package me.meeshy.app.conversations

import android.os.SystemClock
import javax.inject.Inject
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.sdk.conversation.AppForegroundSignal
import me.meeshy.sdk.lock.ConversationKernelGate
import me.meeshy.sdk.lock.KernelConversations
import me.meeshy.sdk.lock.KernelDoor
import me.meeshy.sdk.lock.KernelReadiness

/** Aucun Kernel : tests, aperçus. */
internal object NoConversationKernelGate : ConversationKernelGate {
    override val isOffered: StateFlow<Boolean> = MutableStateFlow(false)
    override suspend fun revalidate() = Unit
    override suspend fun readiness(): KernelReadiness = KernelReadiness.UNKNOWN
}

/**
 * Les collaborateurs injectés de ce que la liste range à part (#26785), groupés pour que le ViewModel ne prenne qu'UN
 * paramètre de plus. [detached] câble un ensemble sans Kernel (tests, aperçus).
 */
class ConversationShelfDeps(
    val gate: ConversationKernelGate,
    val door: KernelDoor,
    val foreground: AppForegroundSignal,
    /** `null` : celui que le ViewModel compose sur son propre coffre. */
    val kernel: KernelConversations? = null,
    /** Reconnaître le code dérive une clé : jamais sur le fil principal. */
    val codeCheck: CoroutineDispatcher = Dispatchers.Unconfined,
    val nowMillis: () -> Long = System::currentTimeMillis,
) {
    @Inject
    constructor(
        gate: ConversationKernelGate,
        door: KernelDoor,
        foreground: AppForegroundSignal,
        kernel: KernelConversations,
    ) : this(gate, door, foreground, kernel, Dispatchers.Default, SystemClock::elapsedRealtime)

    companion object {
        fun detached(): ConversationShelfDeps = ConversationShelfDeps(NoConversationKernelGate, KernelDoor(), AppForegroundSignal())
    }
}
