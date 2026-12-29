package me.meeshy.sdk.net

/**
 * Les corps que [KeptReadInterceptor] garde (#26655) : pour UN lecteur à la fois, et eux seuls en mémoire. Leur total est
 * borné, les plus anciens sortent d'abord. Ceux qui survivent au processus passent aussi par [KeptReadShelf].
 *
 * Une seule instance par processus : celle que le client remplit est celle que la fermeture du compte vide, comme
 * `APIClient.clearHTTPCache` d'iOS à la déconnexion et au changement de compte.
 */
public class KeptReadMemory(private val capacityBytes: Int = CAPACITY_BYTES) {

    private val kept = LinkedHashMap<String, KeptBody>(16, 0.75f, true)
    private var reader: String? = null
    private var held = 0

    /** Ce qui monte les lectures gardées dans un client HTTP, après tout ce qui personnalise la requête. */
    public fun contributor(shelf: () -> KeptReadShelf = { KeptReadShelf.NONE }): HttpClientContributor =
        HttpClientContributor.of("kept-reads", HttpPriority.KEPT_READS) { it.addInterceptor(KeptReadInterceptor(this, shelf)) }

    /** Le compte se ferme : rien de lui ne reste, et une lecture encore en route ne dépose plus rien. */
    @Synchronized
    public fun clear(): Unit = openFor(null)

    @Synchronized
    internal fun lookup(reader: String, key: String): KeptBody? {
        if (this.reader != reader) openFor(reader)
        return kept[key]
    }

    @Synchronized
    internal fun keep(reader: String, key: String, served: KeptBody) {
        if (this.reader != reader) return
        kept.remove(key)?.let { held -= it.bytes.size }
        if (served.bytes.size > capacityBytes / 2) return
        kept[key] = served
        held += served.bytes.size
        val oldest = kept.entries.iterator()
        while (held > capacityBytes && oldest.hasNext()) {
            held -= oldest.next().value.bytes.size
            oldest.remove()
        }
    }

    private fun openFor(next: String?) {
        kept.clear()
        held = 0
        reader = next
    }

    private companion object {
        /** De quoi faire défiler un fil sur une vingtaine de pages sans perdre la première, celle que chaque reconnexion relit. */
        const val CAPACITY_BYTES = 4_000_000
    }
}
