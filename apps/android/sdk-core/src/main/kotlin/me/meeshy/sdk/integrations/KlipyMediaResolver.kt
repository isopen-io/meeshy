package me.meeshy.sdk.integrations

import java.io.IOException
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import me.meeshy.sdk.model.integrations.KlipyDecoding
import me.meeshy.sdk.model.integrations.KlipyKind
import me.meeshy.sdk.model.integrations.KlipyMedia
import me.meeshy.sdk.model.sticker.ref.ProviderMediaRef
import me.meeshy.sdk.session.PerAccountCache

/** Ce qui résout la référence d'un média de fournisseur en ses octets. Jamais une adresse : la vue ne charge rien elle-même. */
public interface ProviderMediaResolving {
    /** Les octets déjà en mémoire, sans réseau : la première lecture d'une vue. */
    public fun stored(media: ProviderMediaRef): ByteArray?

    /** Les octets résolus chez le fournisseur ; `null` : retiré, fournisseur fermé, hors ligne. Jamais d'erreur. */
    public suspend fun resolve(media: ProviderMediaRef): ByteArray?

    /** L'aperçu d'un média que KLIPY vient de lister : son adresse est connue, rien ne se redemande. */
    public suspend fun preview(media: KlipyMedia): ByteArray? = null
}

/**
 * **La résolution d'un GIF ou d'un sticker KLIPY par le destinataire** (#22993, miroir de `KlipyRefResolver` d'iOS). Les slugs
 * qu'une liste montre ensemble partent en UNE requête, puis chaque rendu vient du CDN de KLIPY : Meeshy ne copie ni ne
 * réhéberge rien. Tout se garde en MÉMOIRE seulement, borné. Un média que KLIPY dit ne plus servir ne se redemande pas
 * avant [missingTtlMs] ; un échec passager se redemande à la prochaine apparition.
 */
@Singleton
public class KlipyMediaResolver internal constructor(
    private val client: suspend () -> KlipySearching?,
    private val transport: KlipyTransport,
    private val scope: CoroutineScope,
    private val now: () -> Long,
    private val byteBudget: Int = BYTE_BUDGET,
    private val batchWindowMs: Long = BATCH_WINDOW_MS,
    private val missingTtlMs: Long = MISSING_TTL_MS,
) : ProviderMediaResolving, PerAccountCache {

    @Inject
    public constructor(klipy: KlipyProviding, transport: KlipyTransport) :
        this(klipy::client, transport, CoroutineScope(SupervisorJob() + Dispatchers.IO), { System.nanoTime() / NANOS_PER_MS })

    private data class Key(val kind: KlipyKind, val slug: String)

    private class Batch {
        val slugs = linkedSetOf<String>()

        /** Les adresses servies, par slug ; `null` : KLIPY n'a pas répondu, ce qui ne prouve aucune absence. */
        lateinit var served: Deferred<Map<String, String>?>
    }

    private sealed interface Outcome {
        class Loaded(val bytes: ByteArray) : Outcome
        data object Absent : Outcome
        data object Failed : Outcome
    }

    private val lock = Any()
    private val bytes = LinkedHashMap<Key, ByteArray>(16, 0.75f, true)
    private val loading = HashMap<Key, Deferred<ByteArray?>>()
    private val missingSince = HashMap<Key, Long>()
    private val batches = HashMap<KlipyKind, Batch>()

    /** Une résolution partie avant une purge n'écrit plus rien après elle. */
    private var generation = 0

    override fun stored(media: ProviderMediaRef): ByteArray? = synchronized(lock) { bytes[keyOf(media)] }

    override suspend fun resolve(media: ProviderMediaRef): ByteArray? = keyOf(media).let { key -> asked(key) { fetch(key) } }

    override suspend fun preview(media: KlipyMedia): ByteArray? = asked(Key(media.kind, media.slug)) {
        download(media.preview.url)?.let(Outcome::Loaded) ?: Outcome.Failed
    }

    private suspend fun asked(key: Key, fetch: suspend () -> Outcome): ByteArray? {
        val asked = synchronized(lock) {
            bytes[key]?.let { return it }
            missingSince[key]?.let { if (now() - it < missingTtlMs) return null }
            val started = generation
            loading.getOrPut(key) { scope.async { load(key, started, fetch) } }
        }
        return asked.await()
    }

    override suspend fun clear() {
        synchronized(lock) {
            generation += 1
            bytes.clear()
            loading.clear()
            missingSince.clear()
            batches.clear()
        }
    }

    private suspend fun load(key: Key, started: Int, fetch: suspend () -> Outcome): ByteArray? {
        val outcome = fetch()
        synchronized(lock) {
            if (generation == started) {
                loading.remove(key)
                missingSince.remove(key)
                when (outcome) {
                    is Outcome.Loaded -> remember(key, outcome.bytes)
                    Outcome.Absent -> missingSince[key] = now()
                    Outcome.Failed -> Unit
                }
            }
        }
        return (outcome as? Outcome.Loaded)?.bytes
    }

    private suspend fun fetch(key: Key): Outcome {
        val served = batchOf(key).served.await() ?: return Outcome.Failed
        val url = served[key.slug] ?: return Outcome.Absent
        return download(url)?.let(Outcome::Loaded) ?: Outcome.Failed
    }

    /** Le lot ouvert de ce genre, que ce slug rejoint ; le premier arrivé l'ouvre. */
    private fun batchOf(key: Key): Batch = synchronized(lock) {
        val batch = batches.getOrPut(key.kind) {
            Batch().also { opened -> opened.served = scope.async { flush(key.kind, opened) } }
        }
        batch.slugs += key.slug
        batch
    }

    private suspend fun flush(kind: KlipyKind, batch: Batch): Map<String, String>? {
        delay(batchWindowMs)
        val slugs = synchronized(lock) {
            if (batches[kind] === batch) batches.remove(kind)
            batch.slugs.toList()
        }
        return try {
            client()?.items(kind, slugs)?.associate { it.slug to it.preview.url }
        } catch (_: IOException) {
            null
        }
    }

    private suspend fun download(url: String): ByteArray? {
        if (!KlipyDecoding.isKlipyMedia(url)) return null
        return try {
            transport.send(KlipyRequest(url)).takeIf { it.status in 200..299 }?.body?.takeIf { it.isNotEmpty() }
        } catch (_: IOException) {
            null
        }
    }

    private fun remember(key: Key, loaded: ByteArray) {
        bytes[key] = loaded
        var total = bytes.values.sumOf { it.size }
        val oldest = bytes.entries.iterator()
        while (total > byteBudget && bytes.size > 1) {
            total -= oldest.next().value.size
            oldest.remove()
        }
    }

    private fun keyOf(media: ProviderMediaRef): Key = Key(KlipyKind.of(media.media), media.slug)

    private companion object {
        const val BYTE_BUDGET = 32 * 1024 * 1024
        const val BATCH_WINDOW_MS = 60L
        const val MISSING_TTL_MS = 300_000L
        const val NANOS_PER_MS = 1_000_000L
    }
}
