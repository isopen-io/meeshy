package me.meeshy.core.kernel.screen

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.KernelManifest
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelItemRow
import me.meeshy.core.kernel.vault.KernelEntry
import me.meeshy.core.kernel.vault.KernelLibraryState
import org.junit.Test

/**
 * Les vignettes déchiffrées qui quittent la mémoire (#24443) : celles qu'on ne peut plus montrer, et elles seules. La
 * liste se lit sur une VRAIE bibliothèque — ses entrées et leurs identifiants —, jamais sur une projection écrite à la
 * main (relecture de la PR #24576).
 */
class KernelThumbnailLawTest {

    private fun entry(id: String, category: KernelCategory) = KernelEntry(
        id = id,
        row = KernelItemRow(
            id = id, clientItemId = "client-$id", category = category, cipherSize = 1, partCount = 1,
            encryptedManifest = "manifest", wrappedDek = "dek", createdAt = "2026-12-18T10:00:00Z",
        ),
        manifest = KernelManifest(name = "$id.jpg", mimeType = "image/jpeg", plainSize = 1),
    )

    private val photo1 = entry("photo-1", KernelCategory.IMAGE)
    private val photo2 = entry("photo-2", KernelCategory.IMAGE)
    private val film1 = entry("film-1", KernelCategory.VIDEO)

    private val held = listOf(photo1, photo2, film1).associate { it.id to it.row.category }
    private val bothReadable = setOf(KernelCategory.IMAGE, KernelCategory.VIDEO)

    private fun library(vararg entries: KernelEntry, listing: Set<KernelCategory> = emptySet()) =
        KernelLibraryState(entries = entries.groupBy { it.row.category }, listing = listing)

    @Test
    fun `retirer un élément n'emporte que sa vignette`() {
        val evicted = KernelThumbnailLaw.evicted(held, bothReadable, library(photo2, film1))

        assertThat(evicted).containsExactly("photo-1")
    }

    @Test
    fun `un dossier refermé emporte toutes ses vignettes, même listées`() {
        val evicted = KernelThumbnailLaw.evicted(held, setOf(KernelCategory.VIDEO), library(photo1, photo2, film1))

        assertThat(evicted).containsExactly("photo-1", "photo-2")
    }

    @Test
    fun `un dossier en cours de relecture garde ses vignettes tant que la liste n'est pas finie`() {
        val partial = library(entry("photo-9", KernelCategory.IMAGE), film1, listing = setOf(KernelCategory.IMAGE))

        assertThat(KernelThumbnailLaw.evicted(held, bothReadable, partial)).isEmpty()
    }

    @Test
    fun `un dossier listé sans aucune entrée emporte toutes les vignettes qu'il tenait`() {
        val emptied = KernelLibraryState(entries = mapOf(KernelCategory.IMAGE to emptyList(), KernelCategory.VIDEO to listOf(film1)))

        assertThat(KernelThumbnailLaw.evicted(held, bothReadable, emptied)).containsExactly("photo-1", "photo-2")
    }

    @Test
    fun `rien de tenu, rien ne part, quelle que soit la bibliothèque`() {
        assertThat(KernelThumbnailLaw.evicted(emptyMap(), emptySet(), library(photo1, film1))).isEmpty()
    }
}
