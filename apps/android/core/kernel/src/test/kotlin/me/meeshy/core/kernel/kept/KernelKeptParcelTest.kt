package me.meeshy.core.kernel.kept

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.sdk.model.KernelLinkMark
import org.junit.Test

/** #26059 — le lien qu'un geste fige : son adresse, son genre et l'instant, rien de ce qu'il montre. */
class KernelKeptParcelTest {
    private val now = 1_800_000_000_007L

    private fun reread(parcel: KernelKeptParcel): KernelKeptReading =
        parcel.draft.body!!.let { KernelKept.read(it.manifestJson, KernelCrypto.partCount(it.content.size)) }

    @Test
    fun `une publication et une communaute se figent en lien date, sans rien de leur contenu`() {
        val post = KernelLinkMark(KernelLinkMark.Subject.PUBLICATION, "p1", "REEL", "NOM-DE-L-AUTEUR", "EXTRAIT-DU-TEXTE")
        val parcel = KernelKeptParcel.of(post, "me", now)!!
        assertThat(reread(parcel)).isEqualTo(KernelKeptReading.Link(KernelKeptLink(KernelKeptLink.Post("p1", "REEL"), "2027-01-15T08:00:00.007Z")))
        listOf("NOM-DE-L-AUTEUR", "EXTRAIT-DU-TEXTE").forEach { assertThat(parcel.draft.body!!.manifestJson).doesNotContain(it) }

        val community = KernelLinkMark(KernelLinkMark.Subject.COMMUNITY, "c1", KernelLinkMark.COMMUNITY, "Cuisine", null)
        assertThat(reread(KernelKeptParcel.of(community, "me", 1_800_000_000_000L)!!))
            .isEqualTo(KernelKeptReading.Link(KernelKeptLink(KernelKeptLink.Community("c1"), "2027-01-15T08:00:00.000Z")))
    }

    @Test
    fun `sans compte rien ne se fige`() {
        assertThat(KernelKeptParcel.of(KernelLinkMark(KernelLinkMark.Subject.PUBLICATION, "p1", "POST", "", null), " ", now)).isNull()
    }
}
