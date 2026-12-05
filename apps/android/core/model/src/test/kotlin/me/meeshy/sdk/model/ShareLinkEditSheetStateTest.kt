package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ShareLinkEditSheetStateTest {

    private val origin = "https://meeshy.me"
    private val now = 1_000L

    private fun link() = MyShareLink(id = "i", linkId = "mshy_1", identifier = "party", name = "Launch", maxUses = 5)

    private fun opened() = ShareLinkDetailState().fromRow(link(), origin, now)

    private fun editing() = opened().editOpened()

    @Test
    fun `la fiche s ouvre sans feuille d edition`() {
        assertThat(opened().isEditing).isFalse()
    }

    @Test
    fun `modifier ouvre la feuille`() {
        assertThat(editing().isEditing).isTrue()
    }

    @Test
    fun `fermer la feuille sans enregistrer efface le brouillon`() {
        val closed = editing().let { it.withDraft(it.draft.copy(name = "New")) }.editClosed()
        assertThat(closed.isEditing).isFalse()
        assertThat(closed.draft.name).isEqualTo("Launch")
        assertThat(closed.hasChanges).isFalse()
    }

    @Test
    fun `un enregistrement reussi ferme la feuille`() {
        val saved = editing().let { it.withDraft(it.draft.copy(name = "New")) }.saving(origin, now).saved()
        assertThat(saved.isEditing).isFalse()
        assertThat(saved.link?.name).isEqualTo("New")
        assertThat(saved.draft.name).isEqualTo("New")
    }

    @Test
    fun `un echec d enregistrement garde la feuille et le brouillon`() {
        val before = editing()
        val failed = before.withDraft(before.draft.copy(name = "New")).saving(origin, now).saveFailed(before.link!!, origin, now)
        assertThat(failed.isEditing).isTrue()
        assertThat(failed.draft.name).isEqualTo("New")
    }

    @Test
    fun `fermer la feuille d une fiche sans lien ne change rien d autre`() {
        val closed = ShareLinkDetailState().editOpened().editClosed()
        assertThat(closed.isEditing).isFalse()
        assertThat(closed.draft).isEqualTo(ShareLinkEditDraft())
    }
}
