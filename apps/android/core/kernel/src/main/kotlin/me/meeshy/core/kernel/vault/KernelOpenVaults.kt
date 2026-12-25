package me.meeshy.core.kernel.vault

import java.util.Collections
import java.util.WeakHashMap
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.joinAll

/**
 * Les coffres vivants du processus, d'où qu'ils viennent — l'écran, la feuille « Ajouter au Kernel », une garde sans écran —
 * et les révocations encore en vol. Chaque coffre s'y inscrit à sa création : une fin de session les atteint TOUS, sans que
 * chaque surface ait à y penser (#23870, #24619). Tenus faiblement : ce registre ne garde aucune clé en mémoire.
 */
public class KernelOpenVaults {
    private val lock = Any()
    private val vaults: MutableSet<KernelVault> = Collections.newSetFromMap(WeakHashMap<KernelVault, Boolean>())
    private val revocations = HashSet<Job>()

    internal fun add(vault: KernelVault) {
        synchronized(lock) { vaults.add(vault) }
    }

    internal fun revoking(job: Job) {
        synchronized(lock) { revocations.add(job) }
        job.invokeOnCompletion { synchronized(lock) { revocations.remove(job) } }
    }

    /**
     * Sort de chaque coffre : les clés s'effacent d'abord, partout, puis on attend ce qui court encore — une ouverture en
     * vol se révoque en apprenant la sortie — et chaque révocation, celle d'un écran fermé à l'instant comprise. Sans délai
     * propre : l'appelant le borne.
     */
    public suspend fun leaveAll() {
        val open = synchronized(lock) { vaults.toList() }
        open.forEach { it.leave() }
        open.forEach { vault -> vault.state.first { !it.isWorking } }
        synchronized(lock) { revocations.toList() }.joinAll()
    }

    public companion object {
        public val process: KernelOpenVaults = KernelOpenVaults()
    }
}
