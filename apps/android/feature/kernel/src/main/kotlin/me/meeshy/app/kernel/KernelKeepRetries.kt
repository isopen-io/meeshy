package me.meeshy.app.kernel

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import me.meeshy.core.kernel.deposit.KernelDepositPins
import me.meeshy.core.kernel.keep.KernelKeepRefusal
import me.meeshy.core.kernel.keep.KernelKeepRun
import me.meeshy.core.kernel.vault.KernelDepositor
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelProblem

/**
 * Ce que les gardes arrêtées ont laissé à reprendre (#24653) : le SEUL détenteur de ces médias, le toast ne fait que pointer
 * vers eux. Un second échec s'ajoute au premier, et « Réessayer » reprend tout. Personne ne les reprendra — toast parti,
 * Kernel verrouillé ou détruit, compte sorti : leurs clés et leurs octets quittent la mémoire, et un doute se dit.
 */
@Singleton
class KernelKeepRetries @Inject constructor(
    private val depositor: KernelDepositor,
    private val pins: KernelDepositPins,
    private val account: KernelKeepAccount,
    private val announcer: KernelKeepAnnouncing,
    @KernelAppScope private val appScope: CoroutineScope,
) {
    private data class Lot(
        val rank: Long,
        val owner: String?,
        val items: List<KernelIncoming>,
        val problem: KernelProblem?,
        val kept: Int,
        val total: Int,
        val retry: (List<KernelIncoming>) -> Unit,
    ) {
        fun without(taken: Set<KernelIncoming>): Lot = copy(items = items - taken, total = total - items.count(taken::contains))
    }

    private val lock = Any()
    private var ranks = 0L
    private var waiting: List<Lot> = emptyList()

    init {
        appScope.launch { account.owners.collect { owner -> remove { it.owner != owner }.forEach { KernelKeepRun.discard(it.items) } } }
    }

    /** Une garde de [total] médias s'est arrêtée après [kept] : [rest] attend un nouvel essai, qui se propose. */
    fun offer(rest: List<KernelIncoming>, owner: String?, problem: KernelProblem?, kept: Int, total: Int, retry: (List<KernelIncoming>) -> Unit) {
        val lot = synchronized(lock) {
            if (account.current() != owner) null else Lot(++ranks, owner, rest, problem, kept, total, retry).also { waiting = waiting + it }
        } ?: return KernelKeepRun.discard(rest)
        say(lot)
    }

    private fun say(lot: Lot) {
        val forget = { forget(remove { it.rank <= lot.rank }) }
        val doubtful = lot.items.filter { it.mayBeKept }.map { it.name }
        if (doubtful.isEmpty()) {
            announcer.stopped(lot.problem, lot.kept, lot.total, lot.items.map { it.name }, forget, ::resume)
        } else {
            announcer.maybeKept(lot.kept, lot.total, doubtful, forget, ::resume)
        }
    }

    /**
     * Un nouveau geste redemande [items] : ce qui en attendait un nouvel essai ne l'attend plus. Une pièce peut-être déjà
     * gardée repart elle-même, sous le même élément ; sinon la copie que le geste vient de lire la remplace, la pièce a pu
     * changer. « Réessayer » ne propose plus que le reste, ou s'en va.
     */
    fun takeUp(items: List<KernelIncoming>, owner: String): List<KernelIncoming> {
        val (before, left) = synchronized(lock) {
            val before = waiting
            waiting = before
                .map { lot -> if (lot.owner == owner) lot.without(lot.items.filter { held -> items.any(held::isSamePieceAs) }.toSet()) else lot }
                .filter { it.items.isNotEmpty() }
            before to waiting
        }
        val held = before.flatMap { it.items } - left.flatMap { it.items }.toSet()
        if (held.isEmpty()) return items
        val taken = items.map { item -> held.firstOrNull { it.mayBeKept && it.isSamePieceAs(item) } ?: item }.distinct()
        when (val last = left.lastOrNull()) {
            null -> announcer.retryWithdrawn()
            before.last() -> Unit
            else -> say(last)
        }
        discard(held + items - taken.toSet(), owner)
        return taken
    }

    /** La feuille s'est fermée sans garder [items] : on y renonce, sauf si l'un est peut-être déjà gardé — le doute se redit. */
    fun giveBack(items: List<KernelIncoming>, owner: String?, retry: (List<KernelIncoming>) -> Unit) {
        if (items.any { it.mayBeKept }) offer(items, owner, problem = null, kept = 0, total = items.size, retry) else discard(items, owner)
    }

    /** Le Kernel se ferme pour tous les appareils : plus rien ici n'attend. */
    fun withdraw() {
        forget(remove { true })
        announcer.retryWithdrawn()
    }

    /**
     * On ne gardera pas [items]. Ce qui était parti sans code se retire, sauf si le code est exigé : rien ne part alors sans
     * lui. Rien ne part non plus sous un autre compte que [owner], et rien ne s'y dit.
     */
    fun discard(items: List<KernelIncoming>, owner: String?) {
        KernelKeepRun.discard(items)
        if (items.isEmpty() || owner == null || account.current() != owner) return
        if (pins.of(owner).read().setting.requiresCode) return sayDoubts(items.filter { it.mayBeKept }, owner)
        appScope.launch { sayDoubts(depositor.abandon(items), owner) }
    }

    /** L'auteur a retiré sa permission au moment de garder [items] : rien n'est gardé, et ça se dit. */
    fun refuse(items: List<KernelIncoming>, owner: String?) {
        discard(items, owner)
        items.forEach { announcer.refused(KernelKeepRefusal.UNREADABLE, it.name, forget = {}, retry = {}) }
    }

    private fun sayDoubts(doubtful: List<KernelIncoming>, owner: String) {
        if (doubtful.isNotEmpty() && account.current() == owner) announcer.unconfirmed()
    }

    /** « Réessayer » : tout ce qui attend, chaque média sous la même instance. Un second toucher ne trouve plus rien. */
    private fun resume() = remove { true }.forEach { lot ->
        if (account.current() == lot.owner) lot.retry(lot.items) else KernelKeepRun.discard(lot.items)
    }

    private fun forget(lots: List<Lot>) = lots.groupBy { it.owner }.forEach { (owner, theirs) -> discard(theirs.flatMap { it.items }, owner) }

    private fun remove(concerned: (Lot) -> Boolean): List<Lot> = synchronized(lock) {
        val (removed, left) = waiting.partition(concerned)
        waiting = left
        removed
    }
}
