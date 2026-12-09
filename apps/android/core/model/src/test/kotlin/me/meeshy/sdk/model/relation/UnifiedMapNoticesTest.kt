package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.location.GeoPoint
import org.junit.Test

/**
 * LES BANNIÈRES, LA CAPSULE ET LA MÉMOIRE DE LA CARTE UNIFIÉE, SUR ANDROID (#22649) — iso `UnifiedMapNotices`,
 * `UnifiedMapViewers` et `UnifiedMapFrameStore` / `UnifiedMapDensityStoreHolder` (iOS, planche E2 à E4) : hors ligne UNE
 * bannière le dit, une couche en échec est nommée seule ; la capsule ne paraît que si quelqu'un me voit ; la mémoire de
 * densité se garde par cadre, bornée, et se vide au changement de compte ou au premier blocage neuf.
 */
class UnifiedMapNoticesTest {

    @Test
    fun `une couche en echec est nommee seule, l'autre reste`() {
        assertThat(UnifiedMapBanners.make(peopleFailed = false, publicationsFailed = true, isOffline = false, isLocationRefused = false))
            .containsExactly(UnifiedMapBanner.LayerFailed(UnifiedMapLayer.PUBLICATIONS))
        assertThat(UnifiedMapBanners.make(peopleFailed = true, publicationsFailed = true, isOffline = false, isLocationRefused = false))
            .containsExactly(UnifiedMapBanner.LayerFailed(UnifiedMapLayer.PEOPLE), UnifiedMapBanner.LayerFailed(UnifiedMapLayer.PUBLICATIONS)).inOrder()
    }

    @Test
    fun `hors ligne, une seule banniere le dit, les echecs qui en decoulent ne s'y ajoutent pas`() {
        assertThat(UnifiedMapBanners.make(peopleFailed = true, publicationsFailed = true, isOffline = true, isLocationRefused = false))
            .containsExactly(UnifiedMapBanner.Offline)
    }

    @Test
    fun `l'acces refuse a ma position se dit apres les couches, et rien ne se dit quand tout va`() {
        assertThat(UnifiedMapBanners.make(peopleFailed = false, publicationsFailed = false, isOffline = true, isLocationRefused = true))
            .containsExactly(UnifiedMapBanner.Offline, UnifiedMapBanner.LocationRefused).inOrder()
        assertThat(UnifiedMapBanners.make(peopleFailed = false, publicationsFailed = false, isOffline = false, isLocationRefused = false)).isEmpty()
    }

    @Test
    fun `la capsule ne parait que si quelqu'un me voit`() {
        assertThat(UnifiedMapViewers.count(recipients = 3)).isEqualTo(3)
        assertThat(UnifiedMapViewers.count(recipients = 0)).isNull()
    }

    @Test
    fun `la memoire garde chaque cadre, rend le dernier garde, et oublie le plus ancien au-dela de sa borne`() {
        val full = (1..UnifiedMapFrameMemory.CAPACITY + 1).fold(UnifiedMapFrameMemory<Int>()) { memory, n -> memory.keep("k$n", n) }

        assertThat(full.value("k1")).isNull()
        assertThat(full.value("k2")).isEqualTo(2)
        assertThat(full.latest).isEqualTo(UnifiedMapFrameMemory.CAPACITY + 1)
        assertThat(full.keep("k2", 20).latest).isEqualTo(20)
    }

    @Test
    fun `un micro-deplacement garde la meme cle de cadre, un autre cadre en change`() {
        val here = UnifiedMapFrameKey.of(GeoPoint(48.85661, 2.35221), radiusKm = 3.0)

        assertThat(UnifiedMapFrameKey.of(GeoPoint(48.85662, 2.35222), radiusKm = 3.0)).isEqualTo(here)
        assertThat(UnifiedMapFrameKey.of(GeoPoint(48.90, 2.35), radiusKm = 3.0)).isNotEqualTo(here)
        assertThat(UnifiedMapFrameKey.of(GeoPoint(48.85661, 2.35221), radiusKm = 30.0)).isNotEqualTo(here)
    }

    @Test
    fun `la memoire ne sert que le meme compte sans blocage neuf`() {
        val owner = UnifiedMapMemoryOwner(userId = "me", blocked = setOf("x"))

        assertThat(owner.serves(userId = "me", blocked = setOf("x"))).isTrue()
        assertThat(owner.serves(userId = "me", blocked = emptySet())).isTrue()
        assertThat(owner.serves(userId = "me", blocked = setOf("x", "y"))).isFalse()
        assertThat(owner.serves(userId = "other", blocked = setOf("x"))).isFalse()
        assertThat(owner.serves(userId = null, blocked = emptySet())).isFalse()
    }
}
