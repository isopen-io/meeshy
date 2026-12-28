package me.meeshy.sdk.net

import okhttp3.MediaType

/**
 * Les corps que [KeptReadInterceptor] garde (#26655) : pour UN lecteur à la fois, en mémoire seulement. Leur total est
 * borné, les plus anciens sortent d'abord.
 *
 * Une seule instance par processus : celle que le client remplit est celle que la fermeture du compte vide, comme
 * `APIClient.clearHTTPCache` d'iOS à la déconnexion et au changement de compte.
 */
public class KeptReadMemory(private val capacityBytes: Int = CAPACITY_BYTES) {

    internal class Kept(val etag: String, val type: MediaType?, val body: ByteArray)

    private val kept = LinkedHashMap<String, Kept>(16, 0.75f, true)
    private var reader: String? = null
    private var held = 0

    /** Ce qui monte les lectures gardées dans un client HTTP, après tout ce qui personnalise la requête. */
    public fun contributor(): HttpClientContributor =
        HttpClientContributor.of("kept-reads", HttpPriority.KEPT_READS) { it.addInterceptor(KeptReadInterceptor(this)) }

    /** Le compte se ferme : rien de lui ne reste, et une lecture encore en route ne dépose plus rien. */
    @Synchronized
    public fun clear(): Unit = openFor(null)

    @Synchronized
    internal fun lookup(reader: String, key: String): Kept? {
        if (this.reader != reader) openFor(reader)
        return kept[key]
    }

    @Synchronized
    internal fun keep(reader: String, key: String, served: Kept) {
        if (this.reader != reader) return
        kept.remove(key)?.let { held -= it.body.size }
        if (served.body.size > capacityBytes / 2) return
        kept[key] = served
        held += served.body.size
        val oldest = kept.entries.iterator()
        while (held > capacityBytes && oldest.hasNext()) {
            held -= oldest.next().value.body.size
            oldest.remove()
        }
    }

    private fun openFor(next: String?) {
        kept.clear()
        held = 0
        reader = next
    }

    private companion object {
        const val CAPACITY_BYTES = 1_500_000
    }
}
