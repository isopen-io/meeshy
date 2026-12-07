package me.meeshy.sdk.model.profile

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.relation.RelationLevel
import org.junit.Test

class MyAddressEditTest {

    private fun wire(id: String, position: Int, circle: String? = "FRIEND") = MyAddressWire(
        id = id, title = id, url = "https://aissandiaye.studio", glyph = "site", position = position, isShown = true, clicks = 0, circle = circle,
    )

    @Test
    fun `le cercle servi au proprietaire se lit tel quel`() {
        val decoded = MyAddresses.decode(listOf(wire("a", 0, circle = "CLOSE")))

        assertThat(decoded.single().circle).isEqualTo(RelationLevel.CLOSE)
    }

    @Test
    fun `un cercle absent ou inconnu FERME l'adresse au lieu de l'ouvrir au public`() {
        val decoded = MyAddresses.decode(listOf(wire("a", 0, circle = null), wire("b", 1, circle = "COSMOS")))

        assertThat(decoded.map { it.circle }).containsExactly(RelationLevel.BLOOD, RelationLevel.BLOOD)
    }

    @Test
    fun `un brouillon valide rend le titre rogne et l'adresse normalisee`() {
        val check = MyAddressDraft(title = "  Ma musique ", url = "soundcloud.com/aissa").check()

        assertThat(check.isValid).isTrue()
        assertThat(check.title).isEqualTo("Ma musique")
        assertThat(check.url).isEqualTo("https://soundcloud.com/aissa")
    }

    @Test
    fun `un titre vide, balise ou de plus de 24 caracteres est refuse`() {
        assertThat(MyAddressDraft(title = "   ", url = "aissa.me").check().title).isNull()
        assertThat(MyAddressDraft(title = "<b>x</b>", url = "aissa.me").check().title).isNull()
        assertThat(MyAddressDraft(title = "a".repeat(25), url = "aissa.me").check().title).isNull()
        assertThat(MyAddressDraft(title = "a".repeat(24), url = "aissa.me").check().title).isNotNull()
    }

    @Test
    fun `un emoji compte pour un caractere dans la limite du titre`() {
        assertThat(MyAddressDraft(title = "🎵".repeat(24), url = "aissa.me").check().title).isNotNull()
    }

    @Test
    fun `une adresse qui n'est pas un site public est refusee`() {
        listOf("javascript:alert(1)", "http://10.0.0.1/", "https://printer.local/", "").forEach { url ->
            val check = MyAddressDraft(title = "Site", url = url).check()
            assertThat(check.url).isNull()
            assertThat(check.isValid).isFalse()
        }
    }

    @Test
    fun `un brouillon neuf s'ouvre au public, glyphe site, affiche`() {
        val draft = MyAddressDraft()

        assertThat(draft.circle).isEqualTo(RelationLevel.PUBLIC)
        assertThat(draft.glyph).isEqualTo(MyAddressGlyph.SITE)
        assertThat(draft.isShown).isTrue()
    }

    @Test
    fun `modifier une adresse repart de ses valeurs, cercle compris`() {
        val address = MyAddresses.decode(listOf(wire("a", 0, circle = "CLOSE"))).single()

        val draft = MyAddressDraft.of(address)

        assertThat(draft.circle).isEqualTo(RelationLevel.CLOSE)
        assertThat(draft.title).isEqualTo("a")
    }

    @Test
    fun `deplacer une adresse rend le nouvel ordre et renumerote les positions`() {
        val rows = MyAddresses.decode(listOf(wire("a", 0), wire("b", 1), wire("c", 2)))

        val moved = MyAddresses.moved(rows, from = 0, to = 2)

        assertThat(moved.map { it.id }).containsExactly("b", "c", "a").inOrder()
        assertThat(moved.map { it.position }).containsExactly(0, 1, 2).inOrder()
    }

    @Test
    fun `un deplacement hors bornes ou sur place ne change rien`() {
        val rows = MyAddresses.decode(listOf(wire("a", 0), wire("b", 1)))

        assertThat(MyAddresses.moved(rows, from = 0, to = 0)).isEqualTo(rows)
        assertThat(MyAddresses.moved(rows, from = 5, to = 0)).isEqualTo(rows)
        assertThat(MyAddresses.moved(rows, from = 0, to = 9).map { it.id }).containsExactly("b", "a").inOrder()
    }

    @Test
    fun `le corps envoye au serveur porte le cercle choisi, le glyphe et l'etat affiche`() {
        val draft = MyAddressDraft(title = "Photos", url = "aissa.me", glyph = MyAddressGlyph.PHOTOS, circle = RelationLevel.ACQUAINTANCE, isShown = false)

        val body = MyAddressBody.of(draft)

        assertThat(body?.circle).isEqualTo("ACQUAINTANCE")
        assertThat(body?.glyph).isEqualTo("photos")
        assertThat(body?.isShown).isFalse()
        assertThat(body?.url).isEqualTo("https://aissa.me")
    }

    @Test
    fun `aucun corps n'est fabrique pour un brouillon invalide`() {
        assertThat(MyAddressBody.of(MyAddressDraft(title = "", url = "aissa.me"))).isNull()
    }
}
