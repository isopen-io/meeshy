package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.location.GeoPoint
import org.junit.Test

/**
 * LA FEUILLE D'UNE ZONE, CÔTÉ PERSONNES, SUR ANDROID (#22648) — iso `UnifiedMapZoneSheetModel.rows` (iOS, vues P3 et P3 bis) :
 * les personnes d'un cercle, de la plus proche de la ZONE à la plus éloignée, chacune avec sa distance à la zone et à moi,
 * dites à la maille de la position servie ; un cercle non servi n'entre dans aucun onglet, celui des publications ne liste
 * personne, et un onglet sans personne ne se monte pas.
 */
class UnifiedMapZoneRowsTest {
    private val zone = GeoPoint(48.8700, 2.3650)
    private val me = GeoPoint(48.8566, 2.3522)

    private fun pin(
        id: String,
        latitude: Double,
        circle: SharedLocationCircle?,
        precision: SharedLocationPrecision = SharedLocationPrecision.EXACT,
    ) = SharedLocationPin(
        userId = id,
        point = GeoPoint(latitude, 2.3650),
        radiusMeters = 10.0,
        precision = precision,
        circle = circle,
        name = id.replaceFirstChar { it.uppercase() },
        initials = id.take(1).uppercase(),
        deadlineMillis = 0L,
        avatarUrl = "https://cdn.meeshy.me/$id.jpg",
    )

    private val pins = listOf(
        pin("ines", 48.8900, SharedLocationCircle.CLOSE),
        pin("awa", 48.8730, SharedLocationCircle.CLOSE),
        pin("mina", 48.8701, SharedLocationCircle.BLOOD, SharedLocationPrecision.NEIGHBORHOOD),
        pin("zoe", 48.8702, null),
    )

    @Test
    fun `un onglet range son cercle de la personne la plus proche de la zone a la plus eloignee`() {
        val rows = UnifiedMapZoneRows.rows(UnifiedMapZoneTab.CLOSE, pins, zone, me)

        assertThat(rows.map { it.userId }).containsExactly("awa", "ines").inOrder()
        assertThat(rows.first().name).isEqualTo("Awa")
        assertThat(rows.first().avatarUrl).isEqualTo("https://cdn.meeshy.me/awa.jpg")
        assertThat(rows.first().circle).isEqualTo(SharedLocationCircle.CLOSE)
    }

    @Test
    fun `chaque personne dit sa distance a la zone et a moi, a la maille de sa position servie`() {
        val mina = UnifiedMapZoneRows.rows(UnifiedMapZoneTab.BLOOD, pins, zone, me).single()

        assertThat(mina.fromZone).isEqualTo(UnifiedMapDistance.Approximate(1_000.0))
        assertThat(mina.fromMe).isInstanceOf(UnifiedMapDistance.Approximate::class.java)
        val awa = UnifiedMapZoneRows.rows(UnifiedMapZoneTab.CLOSE, pins, zone, me = null).first()
        assertThat(awa.fromZone).isInstanceOf(UnifiedMapDistance.Exact::class.java)
        assertThat(awa.fromMe).isEqualTo(UnifiedMapDistance.Unknown)
    }

    @Test
    fun `l'onglet des publications ne liste personne, et un cercle non servi n'entre dans aucun onglet`() {
        val byTab = UnifiedMapZoneRows.byTab(pins, zone, me)

        assertThat(UnifiedMapZoneRows.rows(UnifiedMapZoneTab.PUBLICATIONS, pins, zone, me)).isEmpty()
        assertThat(byTab.values.flatten().map { it.userId }).doesNotContain("zoe")
    }

    @Test
    fun `seuls les onglets qui ont quelqu'un se montent, apres les publications`() {
        val byTab = UnifiedMapZoneRows.byTab(pins, zone, me)

        assertThat(UnifiedMapZoneTab.mounted(byTab))
            .containsExactly(UnifiedMapZoneTab.PUBLICATIONS, UnifiedMapZoneTab.CLOSE, UnifiedMapZoneTab.BLOOD).inOrder()
        assertThat(UnifiedMapZoneTab.mounted(UnifiedMapZoneRows.byTab(emptyList(), zone, me)))
            .containsExactly(UnifiedMapZoneTab.PUBLICATIONS)
    }
}
