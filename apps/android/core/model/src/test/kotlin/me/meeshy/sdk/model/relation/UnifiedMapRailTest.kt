package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.location.GeoPoint
import org.junit.Test

/**
 * LE RAIL DE LA CARTE UNIFIÉE, SUR ANDROID (#22646) — iso `UnifiedMapRailModel` et `SharedLocationEndings` (iOS) : moi,
 * puis les personnes de la plus proche à la plus lointaine, puis, estompés, ceux dont le partage vient de finir ; un
 * partage fini se garde au plus huit heures, sort dès qu'il revient, et se redemande par `kind: reask`.
 */
class UnifiedMapRailTest {
    private val t0 = 1_800_000_000_000L
    private val me = GeoPoint(48.8566, 2.3522)

    private fun pin(id: String, latitude: Double, circle: SharedLocationCircle? = SharedLocationCircle.FRIEND, name: String? = id) =
        SharedLocationPin(
            userId = id,
            point = GeoPoint(latitude, 2.3522),
            radiusMeters = 10.0,
            precision = SharedLocationPrecision.EXACT,
            circle = circle,
            name = name,
            initials = id.take(1).uppercase(),
            deadlineMillis = t0 + 3_600_000L,
        )

    private fun entry(circle: SharedLocationCircle? = SharedLocationCircle.CLOSE) =
        SharedLocationEntry(48.85, 2.35, SharedLocationPrecision.EXACT, 10.0, circle, t0, t0 + 3_600_000L)

    @Test
    fun `avec ma position, le rail va de la personne la plus proche a la plus lointaine`() {
        val rail = UnifiedMapRail.located(listOf(pin("far", 48.95), pin("near", 48.8600), pin("mid", 48.90)), me)

        assertThat(rail).containsExactly("near", "mid", "far").inOrder()
    }

    @Test
    fun `sans ma position, le rail se range par cercle puis par nom`() {
        val rail = UnifiedMapRail.located(
            listOf(
                pin("u1", 48.86, SharedLocationCircle.FRIEND, "Tariq"),
                pin("u2", 48.87, SharedLocationCircle.BLOOD, "Mina"),
                pin("u3", 48.88, SharedLocationCircle.FRIEND, "Awa"),
            ),
            me = null,
        )

        assertThat(rail).containsExactly("u2", "u3", "u1").inOrder()
    }

    @Test
    fun `le rail porte moi, puis les personnes, puis les partages finis, estompes et jamais choisis`() {
        val entries = UnifiedMapRailModel.entries(rail = listOf("awa", "leo"), ended = listOf("sofia", "awa"), selected = "leo")

        assertThat(entries.map { it.id }).containsExactly(UnifiedMapRailModel.ME_ID, "awa", "leo", "sofia").inOrder()
        assertThat(entries.map { it.kind }).containsExactly(
            UnifiedMapRailEntry.Kind.ME, UnifiedMapRailEntry.Kind.PERSON, UnifiedMapRailEntry.Kind.PERSON, UnifiedMapRailEntry.Kind.ENDED,
        ).inOrder()
        assertThat(entries.filter { it.isSelected }.map { it.id }).containsExactly("leo")
    }

    @Test
    fun `replie en poignee, le rail montre son premier avatar et le nombre des autres`() {
        assertThat(UnifiedMapRailModel.handle(listOf("awa", "leo", "mina"))).isEqualTo(UnifiedMapRailHandle(leadId = "awa", others = 2))
        assertThat(UnifiedMapRailModel.handle(emptyList())).isEqualTo(UnifiedMapRailHandle(leadId = null, others = 0))
    }

    @Test
    fun `un partage qui n'est plus servi finit maintenant, avec son cercle`() {
        val endings = SharedLocationEndings().advancing(
            previous = mapOf("awa" to entry(SharedLocationCircle.CLOSE), "leo" to entry()),
            current = mapOf("leo" to entry()),
            nowMillis = t0,
        )

        assertThat(endings.endedAtMillis).containsExactly("awa", t0)
        assertThat(endings.circles).containsExactly("awa", SharedLocationCircle.CLOSE)
    }

    @Test
    fun `un partage qui revient sort des partages finis`() {
        val ended = SharedLocationEndings().advancing(mapOf("awa" to entry()), emptyMap(), t0)

        val back = ended.advancing(emptyMap(), mapOf("awa" to entry()), t0 + 60_000L)

        assertThat(back.endedAtMillis).isEmpty()
        assertThat(back.circles).isEmpty()
    }

    @Test
    fun `un partage fini depuis plus de huit heures s'oublie`() {
        val ended = SharedLocationEndings().advancing(mapOf("awa" to entry()), emptyMap(), t0)

        val later = ended.advancing(emptyMap(), emptyMap(), t0 + SharedLocationContract.MAX_LIFETIME_MS)

        assertThat(later.endedAtMillis).isEmpty()
    }

    @Test
    fun `les partages finis se lisent du plus recent au plus ancien`() {
        val first = SharedLocationEndings().advancing(mapOf("awa" to entry()), emptyMap(), t0)
        val second = first.advancing(mapOf("leo" to entry()), emptyMap(), t0 + 1_000L)

        assertThat(second.ordered).containsExactly("leo", "awa").inOrder()
    }

    @Test
    fun `redemander et demander a prolonger partent sous les mots du contrat`() {
        assertThat(SharedLocationRequestKind.REASK.wire).isEqualTo("reask")
        assertThat(SharedLocationRequestKind.EXTEND.wire).isEqualTo("extend")
        assertThat(SharedLocationRequestBody(SharedLocationRequestKind.REASK.wire).kind).isEqualTo("reask")
    }

    @Test
    fun `un partage fini se nomme par l'annuaire, du plus recent au plus ancien, sans aucune position`() {
        val endings = SharedLocationEndings(
            endedAtMillis = mapOf("awa" to t0, "leo" to t0 + 1_000L),
            circles = mapOf("awa" to SharedLocationCircle.CLOSE),
        )

        val ended = SharedLocationsMap.ended(endings, mapOf("awa" to CirclePerson("awa", "Awa Diop", avatarUrl = "https://cdn.meeshy.me/a.jpg")))

        assertThat(ended.map { it.userId }).containsExactly("leo", "awa").inOrder()
        assertThat(ended.last()).isEqualTo(
            SharedLocationEndedPin(
                userId = "awa",
                name = "Awa Diop",
                initials = "AD",
                avatarUrl = "https://cdn.meeshy.me/a.jpg",
                ring = null,
                circle = SharedLocationCircle.CLOSE,
                endedAtMillis = t0,
            ),
        )
        assertThat(ended.first().name).isNull()
    }
}
