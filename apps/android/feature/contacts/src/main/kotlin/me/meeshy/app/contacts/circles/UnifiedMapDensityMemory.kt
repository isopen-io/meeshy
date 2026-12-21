package me.meeshy.app.contacts.circles

import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.sdk.friend.BlockCache
import me.meeshy.sdk.model.NearbyDensityCell
import me.meeshy.sdk.model.NearbyDensityCellSize
import me.meeshy.sdk.model.relation.UnifiedMapFrameMemory
import me.meeshy.sdk.model.relation.UnifiedMapMemoryOwner
import me.meeshy.sdk.session.SessionRepository

/** Des cellules et LEUR maille (iso `UnifiedMapDensityGrid`) : ce qui reste peint garde la taille sous laquelle il a été servi. */
data class MapDensityGrid(val cells: List<NearbyDensityCell>, val cellSize: NearbyDensityCellSize)

/** La mémoire de densité que la couche publications lit et nourrit, cadre par cadre. */
interface UnifiedMapDensityMemory {
    fun latest(): MapDensityGrid?
    fun grid(key: String): MapDensityGrid?
    fun keep(key: String, grid: MapDensityGrid)

    companion object {
        /** Aucune mémoire : chaque ouverture repart du réseau. */
        val NONE: UnifiedMapDensityMemory = object : UnifiedMapDensityMemory {
            override fun latest(): MapDensityGrid? = null
            override fun grid(key: String): MapDensityGrid? = null
            override fun keep(key: String, grid: MapDensityGrid) = Unit
        }
    }
}

/**
 * LA MÉMOIRE DE DENSITÉ DE LA SESSION (#22649), iso `UnifiedMapDensityStoreHolder` (iOS) : en RAM seulement, bornée par
 * cadre ([UnifiedMapFrameMemory]), UNE par compte. La passerelle écarte les auteurs bloqués de ce qu'elle sert au lecteur :
 * une déconnexion, un autre compte ou un blocage neuf (quel que soit l'écran qui l'a posé) vident la mémoire avant qu'elle
 * ne serve.
 */
@Singleton
class SessionDensityMemory @Inject constructor(
    private val session: SessionRepository,
    private val blocks: BlockCache,
) : UnifiedMapDensityMemory {
    private val lock = Any()
    private var owner: UnifiedMapMemoryOwner? = null
    private var memory = UnifiedMapFrameMemory<MapDensityGrid>()

    override fun latest(): MapDensityGrid? = synchronized(lock) { current()?.latest }

    override fun grid(key: String): MapDensityGrid? = synchronized(lock) { current()?.value(key) }

    override fun keep(key: String, grid: MapDensityGrid) {
        synchronized(lock) {
            val kept = current() ?: return
            memory = kept.keep(key, grid)
        }
    }

    /** La mémoire du compte connecté, vidée si elle appartenait à un autre lecteur ; `null` sans compte. */
    private fun current(): UnifiedMapFrameMemory<MapDensityGrid>? {
        val userId = session.currentUserId ?: return null.also { reset(null) }
        val blocked = blocks.currentBlockedIds
        if (owner?.serves(userId, blocked) != true) reset(UnifiedMapMemoryOwner(userId, blocked))
        return memory
    }

    private fun reset(next: UnifiedMapMemoryOwner?) {
        owner = next
        memory = UnifiedMapFrameMemory()
    }
}
