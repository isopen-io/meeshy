package me.meeshy.sdk.identity

import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.ListSerializer
import me.meeshy.sdk.cache.KeyedJsonCache
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.identity.IdentityRef
import me.meeshy.sdk.model.identity.KnownPeopleTable
import me.meeshy.sdk.model.identity.KnownPerson
import me.meeshy.sdk.session.AccountTicket
import me.meeshy.sdk.session.PerAccountCache
import timber.log.Timber

/**
 * LE cache des personnes du client Android (#23241, miroir de `KnownPeopleCache` iOS) : nom, pseudo, avatar et contour par
 * identifiant, appris de toute charge qui sert une personne, lu sans attente par toute surface qui n'a qu'un identifiant.
 *
 * La table ([KnownPeopleTable], bornée à 4 000) vit en mémoire ; elle est persistée dans `keyed_json_cache` (la base
 * SQLCipher, donc chiffrée, et hors sauvegarde comme elle), relue au démarrage hors du fil appelant, et vidée avec le compte
 * ([PerAccountCache], appelé par `SessionTeardown.wipe` en plus de `clearAllTables`). [cache] `null` : mémoire seule.
 */
class KnownPeopleStore(
    private val cache: KeyedJsonCache?,
    private val scope: CoroutineScope,
    capacity: Int = KnownPeopleTable.DEFAULT_CAPACITY,
    private val saveDelayMillis: Long = SAVE_DELAY_MILLIS,
) : PerAccountCache {

    private val table = AtomicReference(KnownPeopleTable.empty(capacity))
    private val emptyTable = KnownPeopleTable.empty(capacity)
    private val pendingSave = AtomicReference<Job?>(null)
    private val restore: Job = scope.launch { restoreFromDisk() }

    fun person(userId: String): KnownPerson? = table.get().person(userId)

    /** Le contour qu'une surface dessine : celui que sa charge a servi, sinon celui que le client connaît déjà. */
    fun ring(userId: String, served: ServedProfileDecorItem?): ServedProfileDecorItem? = served ?: person(userId)?.ring

    fun idsNeedingIdentity(refs: List<IdentityRef>): List<String> = table.get().idsNeedingIdentity(refs)

    fun remember(people: List<KnownPerson>) {
        if (people.none { it.id.isNotEmpty() }) return
        table.updateAndGet { it.remembering(people) }
        scheduleSave()
    }

    /** Attend la fin de la lecture du disque (tests, et l'appelant qui veut résoudre avant de demander au réseau). */
    suspend fun awaitRestored() = restore.join()

    /** Quelqu'un est déjà connu, disque relu : sans personne, demander une page réduite coûterait une requête d'identités de plus. */
    suspend fun knowsSomeone(): Boolean {
        awaitRestored()
        return table.get().size > 0
    }

    /** Écrit tout de suite ce que la table sait (passage en arrière-plan, tests). */
    suspend fun flush() {
        val cache = cache ?: return
        pendingSave.getAndSet(null)?.cancel()
        write(cache, cache.ticket())
    }

    override suspend fun clear() {
        restore.cancel()
        pendingSave.getAndSet(null)?.cancel()
        table.set(emptyTable)
        cache?.clearNamespace(NAMESPACE)
    }

    private suspend fun restoreFromDisk() {
        val stored = cache?.get(NAMESPACE, KEY, SERIALIZER)?.value ?: return
        table.updateAndGet { it.restoring(stored) }
    }

    private fun scheduleSave() {
        val cache = cache ?: return
        synchronized(pendingSave) {
            if (pendingSave.get()?.isActive == true) return
            pendingSave.set(scope.launch { save(cache) })
        }
    }

    private suspend fun save(cache: KeyedJsonCache) {
        val ticket = cache.ticket()
        delay(saveDelayMillis)
        write(cache, ticket)
    }

    private suspend fun write(cache: KeyedJsonCache, ticket: AccountTicket?) {
        try {
            cache.put(NAMESPACE, KEY, table.get().snapshot, SERIALIZER, ticket)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w(failure, "KnownPeopleStore : écriture du cache de personnes échouée")
        }
    }

    private companion object {
        const val NAMESPACE = "known-people"
        const val KEY = "all"
        const val SAVE_DELAY_MILLIS = 2_000L
        val SERIALIZER = ListSerializer(KnownPerson.serializer())
    }
}
