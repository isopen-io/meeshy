package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** L'écoute d'un Proche ou d'un Sang, côté lecteur Android : lecture bornée, registre et texte (iso `ListeningCenter` iOS). */
class ListeningTest {

    private val awa = "64b7f0c2a1b2c3d4e5f60718"
    private val updated = "2026-12-06T10:00:00.000Z"
    private val expires = "2026-12-06T10:15:00.000Z"
    private val updatedMs = java.time.Instant.parse(updated).toEpochMilli()

    private fun wire(
        userId: String = awa,
        category: String = "music",
        title: String? = null,
        source: String? = null,
        updatedAt: String = updated,
        expiresAt: String = expires,
    ) = NowPlayingWire(userId, category, title, source, updatedAt, expiresAt)

    private fun changed(updatedAt: String = updated, title: String? = null, source: String? = null) =
        ListeningEvent.Changed(wire(title = title, source = source, updatedAt = updatedAt).served()!!)

    @Test
    fun `une ecoute hors contrat n'est rien - identifiant vide, categorie inconnue, instant illisible`() {
        assertThat(wire(userId = "  ").served()).isNull()
        assertThat(wire(category = "podcast").served()).isNull()
        assertThat(wire(updatedAt = "hier").served()).isNull()
    }

    @Test
    fun `un Proche ne recoit que la categorie, une origine sans titre ne se garde jamais`() {
        val proche = wire(source = "Spotify").served()!!
        assertThat(proche.title).isNull()
        assertThat(proche.source).isNull()
        val sang = wire(title = "Flowers", source = "Spotify").served()!!
        assertThat(sang.title).isEqualTo("Flowers")
        assertThat(sang.source).isEqualTo("Spotify")
    }

    @Test
    fun `un titre trop long n'existe pas`() {
        assertThat(wire(title = "x".repeat(NowPlayingContract.TITLE_MAX + 1)).served()!!.title).isNull()
    }

    @Test
    fun `la duree de vie est bornee par le TTL du contrat`() {
        assertThat(wire(expiresAt = "2026-12-06T12:00:00.000Z").served()!!.lifetimeMillis).isEqualTo(NowPlayingContract.TTL_MILLIS)
        assertThat(wire(expiresAt = "2026-12-06T09:00:00.000Z").served()!!.lifetimeMillis).isEqualTo(0L)
    }

    @Test
    fun `changed remplace, cleared efface, l'echeance se compte a l'horloge de l'appareil`() {
        val received = 5_000L
        val roster = ListeningRoster().apply(changed(), received)
        assertThat(roster.entryOf(awa, received)!!.category).isEqualTo(NowPlayingCategory.MUSIC)
        assertThat(roster.entryOf(awa, received + 15 * 60_000L)).isNull()
        assertThat(roster.apply(ListeningEvent.Cleared(awa), received).entryOf(awa, received)).isNull()
    }

    @Test
    fun `un etat plus ancien que celui garde n'ecrase rien`() {
        val roster = ListeningRoster()
            .apply(changed(title = "Flowers"), 0L)
            .apply(changed(updatedAt = "2026-12-06T09:59:00.000Z"), 0L)
        assertThat(roster.entryOf(awa, 0L)!!.title).isEqualTo("Flowers")
    }

    @Test
    fun `ce qui a passe son echeance s'eteint sans evenement`() {
        val roster = ListeningRoster().apply(changed(), 0L)
        assertThat(roster.nextDeadline).isEqualTo(NowPlayingContract.TTL_MILLIS)
        assertThat(roster.expired(NowPlayingContract.TTL_MILLIS).byUser).isEmpty()
    }

    @Test
    fun `le rattrapage fait foi, sauf pour qui un evenement a touche depuis le depart de la requete`() {
        val bob = "bob"
        val start = ListeningRoster().apply(changed(), 0L)
        val mark = start.mark
        val during = start.apply(ListeningEvent.Cleared(awa), 0L)
        val served = listOf(wire().served()!!, wire(userId = bob, category = "video").served()!!)
        val reconciled = during.reconcile(served, since = mark, receivedAtMillis = 0L)
        assertThat(reconciled.entryOf(awa, 0L)).isNull()
        assertThat(reconciled.entryOf(bob, 0L)!!.category).isEqualTo(NowPlayingCategory.VIDEO)
    }

    @Test
    fun `le texte - la categorie pour un Proche, titre et origine pour un Sang`() {
        val proche = ListeningEntry(NowPlayingCategory.VIDEO, null, null, updatedMs, Long.MAX_VALUE)
        assertThat(ListeningBand.of(proche)).isEqualTo(ListeningBand.Category(NowPlayingCategory.VIDEO))
        val sang = proche.copy(category = NowPlayingCategory.MUSIC, title = "Flowers", source = "Spotify")
        assertThat(ListeningBand.of(sang)).isEqualTo(ListeningBand.Detailed(NowPlayingCategory.MUSIC, "Flowers · Spotify"))
        assertThat(ListeningBand.of(sang.copy(source = null))).isEqualTo(ListeningBand.Detailed(NowPlayingCategory.MUSIC, "Flowers"))
        assertThat(ListeningBand.of(null)).isNull()
    }

    @Test
    fun `chaque categorie a son glyphe`() {
        assertThat(ListeningBand.glyph(NowPlayingCategory.MUSIC)).isEqualTo("🎵")
        assertThat(ListeningBand.glyph(NowPlayingCategory.VIDEO)).isEqualTo("🎬")
        assertThat(ListeningBand.glyph(NowPlayingCategory.BROWSING)).isEqualTo("🧭")
    }

    @Test
    fun `cleared sans identifiant n'est rien`() {
        assertThat(NowPlayingClearedWire("  ").served()).isNull()
        assertThat(NowPlayingClearedWire(awa).served()).isEqualTo(ListeningEvent.Cleared(awa))
    }
}
