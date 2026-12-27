package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import me.meeshy.sdk.model.battery.BatterySnapshotWire
import org.junit.Test

/** Quels états de proches se lisent à une connexion, et en combien de requêtes (#26644, #26659). */
@OptIn(ExperimentalCoroutinesApi::class)
class RelativeStatesTest {
    private val friendKinds = setOf(RelativeStateKind.LOCAL_TIMES, RelativeStateKind.CALL_AVAILABILITY)
    private val closeKinds =
        setOf(RelativeStateKind.BATTERY, RelativeStateKind.SLEEP, RelativeStateKind.NOW_PLAYING, RelativeStateKind.PHONE_REACHABILITY)
    private val all = RelativeStateKind.entries.toSet()

    @Test
    fun `sans lien au plancher aucun etat n'est a lire`() {
        assertThat(RelativeStatesLaw.readable(emptyList(), "USER")).isEmpty()
        assertThat(RelativeStatesLaw.readable(listOf(RelationLevel.ACQUAINTANCE, RelationLevel.COMMUNITY), "USER")).isEmpty()
    }

    @Test
    fun `chaque niveau ouvre ses etats et ceux du dessous`() {
        assertThat(RelativeStatesLaw.readable(listOf(RelationLevel.ACQUAINTANCE, RelationLevel.FRIEND), "USER")).isEqualTo(friendKinds)
        assertThat(RelativeStatesLaw.readable(listOf(RelationLevel.CLOSE), "USER")).isEqualTo(friendKinds + closeKinds)
        assertThat(RelativeStatesLaw.readable(listOf(RelationLevel.FRIEND, RelationLevel.BLOOD), "USER")).isEqualTo(all)
    }

    @Test
    fun `l'equipe lit tout sans lien, sur son role`() {
        listOf("ANALYST", "AUDIT", "MODERATOR", "ADMIN", "BIGBOSS").forEach {
            assertThat(RelativeStatesLaw.readable(emptyList(), it)).isEqualTo(all)
        }
    }

    @Test
    fun `des liens illisibles ou un role inconnu font tout lire`() {
        assertThat(RelativeStatesLaw.readable(null, "USER")).isEqualTo(all)
        assertThat(RelativeStatesLaw.readable(emptyList(), null)).isEqualTo(all)
    }

    @Test
    fun `une elevation n'ouvre que ce qu'elle franchit`() {
        assertThat(RelativeStatesLaw.opened(RelationLevel.FRIEND, RelationLevel.CLOSE)).isEqualTo(closeKinds)
        assertThat(RelativeStatesLaw.opened(RelationLevel.PUBLIC, RelationLevel.CLOSE)).isEqualTo(friendKinds + closeKinds)
        assertThat(RelativeStatesLaw.opened(RelationLevel.CLOSE, RelationLevel.BLOOD)).isEqualTo(all - friendKinds - closeKinds)
        assertThat(RelativeStatesLaw.opened(RelationLevel.BLOOD, RelationLevel.CLOSE)).isEmpty()
        assertThat(RelativeStatesLaw.opened(RelationLevel.CLOSE, RelationLevel.CLOSE)).isEmpty()
    }

    @Test
    fun `l'agregat se decode bloc par bloc, un bloc absent ou illisible reste absent`() {
        val wire = Json.decodeFromString(
            RelativeStatesWire.serializer(),
            """{"states":{"battery":{"items":[]},"sleep":null,"inconnu":{"items":[]},"motion":[]}}""",
        )

        assertThat(wire.blocks().keys).containsExactly(RelativeStateKind.BATTERY)
        assertThat(Json.decodeFromString(RelativeStatesWire.serializer(), "{}").blocks()).isEmpty()
    }

    @Test
    fun `personne se lit comme une liste vide par un magasin`() {
        val served = Json.decodeFromJsonElement(BatterySnapshotWire.serializer(), RelativeStatesWire.NOBODY)

        assertThat(served.items).isEmpty()
    }

    @Test
    fun `le parametre kinds suit l'ordre du catalogue`() {
        assertThat(RelativeStatesWire.query(setOf(RelativeStateKind.SLEEP, RelativeStateKind.BATTERY))).isEqualTo("battery,sleep")
    }

    private class Gateway(var levels: Collection<RelationLevel>? = listOf(RelationLevel.BLOOD), var role: String? = "USER") {
        var viewer: String? = "me"
        var linkReads = 0
        val asked = mutableListOf<Set<RelativeStateKind>>()
        var answer: (Set<RelativeStateKind>) -> RelativeStatesAnswer = { kinds -> RelativeStatesAnswer.Served(kinds.associateWith(::block)) }
        var linksGate: CompletableDeferred<Unit>? = null
        var statesGate: CompletableDeferred<Unit>? = null

        fun block(kind: RelativeStateKind): JsonObject = buildJsonObject { put("of", kind.wire) }

        fun wave(scope: TestScope) = RelativeStatesWave(
            scope = scope.backgroundScope,
            viewer = { viewer },
            viewerRole = { role },
            links = {
                linkReads++
                linksGate?.await()
                levels
            },
            aggregate = { kinds ->
                asked += kinds
                statesGate?.await()
                answer(kinds)
            },
        )
    }

    @Test
    fun `treize magasins, une lecture des liens et une lecture des etats`() = runTest {
        val gateway = Gateway()
        val wave = gateway.wave(this)

        val blocks = RelativeStateKind.entries.map { kind -> kind to async { wave.block(kind) } }

        blocks.forEach { (kind, block) -> assertThat(block.await()).isEqualTo(RelativeStateBlock.Served(gateway.block(kind))) }
        assertThat(gateway.linkReads).isEqualTo(1)
        assertThat(gateway.asked).containsExactly(all)
    }

    @Test
    fun `aucun lien au plancher, aucune lecture d'etat et des magasins vides`() = runTest {
        val gateway = Gateway(levels = listOf(RelationLevel.ACQUAINTANCE))
        val wave = gateway.wave(this)

        val battery = async { wave.block(RelativeStateKind.BATTERY) }
        val sleep = async { wave.block(RelativeStateKind.SLEEP) }

        assertThat(battery.await()).isEqualTo(RelativeStateBlock.Served(RelativeStatesWire.NOBODY))
        assertThat(sleep.await()).isEqualTo(RelativeStateBlock.Served(RelativeStatesWire.NOBODY))
        assertThat(gateway.asked).isEmpty()
    }

    @Test
    fun `seuls les etats ouverts par un lien partent dans la requete`() = runTest {
        val gateway = Gateway(levels = listOf(RelationLevel.FRIEND))
        val wave = gateway.wave(this)

        RelativeStateKind.entries.map { kind -> async { wave.block(kind) } }.forEach { it.await() }

        assertThat(gateway.asked).containsExactly(friendKinds)
    }

    @Test
    fun `un bloc absent renvoie ce magasin a sa route unitaire`() = runTest {
        val gateway = Gateway().apply {
            answer = { RelativeStatesAnswer.Served(mapOf(RelativeStateKind.BATTERY to block(RelativeStateKind.BATTERY))) }
        }
        val wave = gateway.wave(this)
        val battery = async { wave.block(RelativeStateKind.BATTERY) }
        val sleep = async { wave.block(RelativeStateKind.SLEEP) }

        assertThat(battery.await()).isInstanceOf(RelativeStateBlock.Served::class.java)
        assertThat(sleep.await()).isEqualTo(RelativeStateBlock.ReadUnit)
    }

    @Test
    fun `une passerelle sans agregat n'est interrogee qu'une fois, et sans lien rien ne part`() = runTest {
        val gateway = Gateway().apply { answer = { RelativeStatesAnswer.Unknown } }
        val wave = gateway.wave(this)

        assertThat(wave.block(RelativeStateKind.BATTERY)).isEqualTo(RelativeStateBlock.ReadUnit)
        assertThat(wave.block(RelativeStateKind.BATTERY)).isEqualTo(RelativeStateBlock.ReadUnit)
        gateway.levels = emptyList()
        assertThat(wave.block(RelativeStateKind.BATTERY)).isEqualTo(RelativeStateBlock.Served(RelativeStatesWire.NOBODY))
        assertThat(gateway.asked).hasSize(1)
    }

    @Test
    fun `une panne de l'agregat retombe sur les routes unitaires sans etre retenue`() = runTest {
        val gateway = Gateway().apply { answer = { throw IOException("boom") } }
        val wave = gateway.wave(this)

        assertThat(wave.block(RelativeStateKind.BATTERY)).isEqualTo(RelativeStateBlock.ReadUnit)
        gateway.answer = { RelativeStatesAnswer.Broken }
        assertThat(wave.block(RelativeStateKind.BATTERY)).isEqualTo(RelativeStateBlock.ReadUnit)
        assertThat(gateway.asked).hasSize(2)
    }

    @Test
    fun `reseau coupe, chaque magasin garde ce qu'il montre`() = runTest {
        val gateway = Gateway(levels = null).apply { answer = { RelativeStatesAnswer.Unreachable } }

        assertThat(gateway.wave(this).block(RelativeStateKind.FALLS)).isEqualTo(RelativeStateBlock.Keep)
        assertThat(gateway.asked).containsExactly(setOf(RelativeStateKind.FALLS))
    }

    @Test
    fun `une demande arrivee apres le depart de la lecture ouvre la vague suivante`() = runTest {
        val gateway = Gateway().apply { statesGate = CompletableDeferred() }
        val wave = gateway.wave(this)
        val first = async { wave.block(RelativeStateKind.BATTERY) }
        runCurrent()
        val late = async { wave.block(RelativeStateKind.SLEEP) }
        runCurrent()
        gateway.statesGate!!.complete(Unit)
        first.await()
        late.await()

        assertThat(gateway.asked).containsExactly(setOf(RelativeStateKind.BATTERY), setOf(RelativeStateKind.SLEEP)).inOrder()
    }

    @Test
    fun `une demande arrivee pendant la lecture des liens rejoint la vague`() = runTest {
        val gateway = Gateway().apply { linksGate = CompletableDeferred() }
        val wave = gateway.wave(this)
        val first = async { wave.block(RelativeStateKind.BATTERY) }
        runCurrent()
        val second = async { wave.block(RelativeStateKind.SLEEP) }
        runCurrent()
        gateway.linksGate!!.complete(Unit)
        first.await()
        second.await()

        assertThat(gateway.asked).containsExactly(setOf(RelativeStateKind.BATTERY, RelativeStateKind.SLEEP))
    }

    @Test
    fun `un autre compte ne rejoint jamais la vague du precedent`() = runTest {
        val gateway = Gateway().apply { linksGate = CompletableDeferred() }
        val wave = gateway.wave(this)
        val first = async { wave.block(RelativeStateKind.BATTERY) }
        runCurrent()
        gateway.viewer = "other"
        val second = async { wave.block(RelativeStateKind.BATTERY) }
        runCurrent()
        gateway.linksGate!!.complete(Unit)
        first.await()
        second.await()

        assertThat(gateway.linkReads).isEqualTo(2)
        assertThat(gateway.asked).hasSize(2)
    }
}
