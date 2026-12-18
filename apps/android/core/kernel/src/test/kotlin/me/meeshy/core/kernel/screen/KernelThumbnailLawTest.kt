package me.meeshy.core.kernel.screen

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelLibraryState
import org.junit.Test

/** Les vignettes déchiffrées qui quittent la mémoire (#24443) : celles qu'on ne peut plus montrer, et elles seules. */
class KernelThumbnailLawTest {

    private val held = mapOf(
        "photo-1" to KernelCategory.IMAGE,
        "photo-2" to KernelCategory.IMAGE,
        "film-1" to KernelCategory.VIDEO,
    )

    private fun listed(vararg entries: Pair<KernelCategory, List<String>>, listing: Set<KernelCategory> = emptySet()) =
        KernelThumbnailLaw.Listing(ids = entries.toMap().mapValues { it.value.toSet() }, listing = listing)

    @Test
    fun `retirer un élément n'emporte que sa vignette`() {
        val evicted = KernelThumbnailLaw.evicted(
            held = held,
            readable = setOf(KernelCategory.IMAGE, KernelCategory.VIDEO),
            listed = listed(KernelCategory.IMAGE to listOf("photo-2"), KernelCategory.VIDEO to listOf("film-1")),
        )

        assertThat(evicted).containsExactly("photo-1")
    }

    @Test
    fun `un dossier refermé emporte toutes ses vignettes, même listées`() {
        val evicted = KernelThumbnailLaw.evicted(
            held = held,
            readable = setOf(KernelCategory.VIDEO),
            listed = listed(KernelCategory.IMAGE to listOf("photo-1", "photo-2"), KernelCategory.VIDEO to listOf("film-1")),
        )

        assertThat(evicted).containsExactly("photo-1", "photo-2")
    }

    @Test
    fun `un dossier en cours de relecture garde ses vignettes tant que la liste n'est pas finie`() {
        val evicted = KernelThumbnailLaw.evicted(
            held = held,
            readable = setOf(KernelCategory.IMAGE, KernelCategory.VIDEO),
            listed = listed(KernelCategory.IMAGE to listOf("photo-9"), KernelCategory.VIDEO to listOf("film-1"),
                listing = setOf(KernelCategory.IMAGE)),
        )

        assertThat(evicted).isEmpty()
    }

    @Test
    fun `la liste de la bibliothèque se lit telle quelle`() {
        val library = KernelLibraryState(entries = emptyMap(), listing = setOf(KernelCategory.AUDIO))

        val listing = KernelThumbnailLaw.Listing.of(library)

        assertThat(listing.ids).isEmpty()
        assertThat(listing.listing).containsExactly(KernelCategory.AUDIO)
        assertThat(KernelThumbnailLaw.evicted(held, setOf(KernelCategory.IMAGE, KernelCategory.VIDEO), listing))
            .containsExactly("photo-1", "photo-2", "film-1")
    }
}
