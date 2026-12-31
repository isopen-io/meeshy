package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import me.meeshy.sdk.model.battery.BatteryPersonRules
import me.meeshy.sdk.model.callavailability.CallAvailabilityPersonRules
import me.meeshy.sdk.model.dailyactivity.DailyActivityPersonRules
import me.meeshy.sdk.model.fall.FallPersonRules
import me.meeshy.sdk.model.inactivity.InactivityPersonRules
import me.meeshy.sdk.model.motion.MotionPersonRules
import me.meeshy.sdk.model.phonecall.PhoneCallPersonRules
import me.meeshy.sdk.model.phonereachability.PhoneReachabilityPersonRules
import me.meeshy.sdk.model.sleep.SleepPersonRules
import me.meeshy.sdk.model.unwell.UnwellPersonRules
import org.junit.Test

/** Les réglages posés pour une personne, en une lecture (#26646) : combien de requêtes, et aucune sans lien. */
class PersonSettingsTest {

    private val data = JsonObject(mapOf("shared" to JsonPrimitive(true)))

    private inner class Harness(scope: TestScope) {
        var viewer: String? = "me"
        var level: RelationLevel? = RelationLevel.BLOOD
        var answer: (Set<PersonSettingsDomain>) -> PersonSettingsAnswer =
            { asked -> PersonSettingsAnswer.Served(RelationLevel.BLOOD, asked.associateWith { data }) }
        val grouped = mutableListOf<Pair<String, Set<PersonSettingsDomain>>>()
        var levelReads = 0
        var clock = 0L
        var revision = 0L

        val gathering = PersonSettingsGathering(
            scope = scope.backgroundScope,
            viewer = { viewer },
            grouped = { userId, domains ->
                grouped += userId to domains
                answer(domains)
            },
            accessLevel = {
                levelReads += 1
                level
            },
            now = { clock },
            revision = { revision },
            keptMillis = 30_000L,
        )

        suspend fun sheet(scope: TestScope, userId: String = "u2"): Map<PersonSettingsDomain, PersonSettingsBlock> =
            PersonSettingsDomain.entries.map { domain -> scope.async { domain to gathering.block(userId, domain) } }.awaitAll().toMap()
    }

    @Test
    fun `les dix sections d'une fiche ne coutent qu'une requete, niveau compris`() = runTest {
        val h = Harness(this)

        val blocks = h.sheet(this)

        assertThat(h.grouped).containsExactly("u2" to PersonSettingsDomain.entries.toSet())
        assertThat(h.levelReads).isEqualTo(0)
        assertThat(blocks.values.toSet()).containsExactly(PersonSettingsBlock.Served(RelationLevel.BLOOD, data))
    }

    @Test
    fun `une section seule ne demande que son domaine, et revenir sur la fiche ne le relit pas (#26653)`() = runTest {
        val h = Harness(this)
        val battery = "u2" to setOf(PersonSettingsDomain.BATTERY)

        h.gathering.block("u2", PersonSettingsDomain.BATTERY)
        val actions = h.sheet(this)
        val back = h.gathering.block("u2", PersonSettingsDomain.BATTERY)

        assertThat(h.grouped).containsExactly(battery, "u2" to PersonSettingsDomain.entries.toSet() - PersonSettingsDomain.BATTERY)
        assertThat(back).isEqualTo(actions[PersonSettingsDomain.BATTERY])

        h.clock = 30_000L
        h.gathering.block("u2", PersonSettingsDomain.BATTERY)
        assertThat(h.grouped).hasSize(3)
    }

    @Test
    fun `une ecriture, un changement en direct ou un autre compte font relire`() = runTest {
        val h = Harness(this)
        val read = suspend { h.gathering.block("u2", PersonSettingsDomain.BATTERY) }

        read()
        h.gathering.forget("u3")
        read()
        assertThat(h.grouped).hasSize(1)

        h.gathering.forget("u2")
        read()
        assertThat(h.grouped).hasSize(2)

        h.revision += 1
        read()
        assertThat(h.grouped).hasSize(3)

        h.viewer = "autre"
        read()
        assertThat(h.grouped).hasSize(4)
    }

    @Test
    fun `une reponse partie avant une ecriture ne se retient pas`() = runTest {
        val h = Harness(this)
        h.answer = { asked ->
            h.gathering.forget("u2")
            PersonSettingsAnswer.Served(RelationLevel.BLOOD, asked.associateWith { data })
        }

        repeat(2) { h.gathering.block("u2", PersonSettingsDomain.BATTERY) }

        assertThat(h.grouped).hasSize(2)
    }

    @Test
    fun `les interrupteurs du lien voyagent avec les sections, et se lisent meme sur une passerelle ancienne`() = runTest {
        val base = RelationPersonSettings("u2", bringBlocked = true)
        val h = Harness(this)
        h.answer = { asked -> PersonSettingsAnswer.Served(RelationLevel.BLOOD, asked.associateWith { data }, base) }

        val switches = List(4) { async { h.gathering.base("u2") } }
        h.sheet(this)
        assertThat(switches.awaitAll().toSet()).containsExactly(base)
        assertThat(h.grouped).containsExactly("u2" to PersonSettingsDomain.entries.toSet())

        val old = Harness(this).apply { answer = { PersonSettingsAnswer.Unknown(base) } }
        assertThat(old.gathering.base("u2")).isEqualTo(base)
        old.sheet(this)
        old.gathering.forget("u2")
        assertThat(old.gathering.base("u2")).isEqualTo(base)
        assertThat(old.grouped.map { it.second.size }).containsExactly(0, PersonSettingsDomain.entries.size, 0).inOrder()

        old.gathering.forget("u2")
        old.answer = { PersonSettingsAnswer.Unreachable }
        assertThat(old.gathering.base("u2")).isNull()
    }

    @Test
    fun `deux personnes ouvertes ensemble ne se melangent pas`() = runTest {
        val h = Harness(this)

        listOf(
            async { h.gathering.block("u2", PersonSettingsDomain.SLEEP) },
            async { h.gathering.block("u3", PersonSettingsDomain.SLEEP) },
        ).awaitAll()

        assertThat(h.grouped.map { it.first }).containsExactly("u2", "u3")
    }

    @Test
    fun `une passerelle ancienne est retenue - le niveau une fois, puis les seules sections qu'il ouvre`() = runTest {
        val h = Harness(this).apply {
            answer = { PersonSettingsAnswer.Unknown() }
            level = RelationLevel.CLOSE
        }

        val first = h.sheet(this)
        h.sheet(this)

        assertThat(h.grouped).hasSize(1)
        assertThat(h.levelReads).isEqualTo(2)
        assertThat(first.filterValues { it is PersonSettingsBlock.ReadUnit }.keys).containsExactly(
            PersonSettingsDomain.BATTERY,
            PersonSettingsDomain.CALL_AVAILABILITY,
            PersonSettingsDomain.PHONE_REACHABILITY,
            PersonSettingsDomain.SLEEP,
        )
    }

    @Test
    fun `quelqu'un sans lien ne declenche aucune lecture par domaine`() = runTest {
        val h = Harness(this).apply {
            answer = { PersonSettingsAnswer.Broken }
            level = RelationLevel.ACQUAINTANCE
        }

        assertThat(h.sheet(this).values.toSet()).containsExactly(PersonSettingsBlock.Nothing)
        h.level = null
        assertThat(h.sheet(this).values.toSet()).containsExactly(PersonSettingsBlock.Nothing)
    }

    @Test
    fun `un bloc absent se relit par sa route si le lien l'ouvre, et se tait sinon`() = runTest {
        val h = Harness(this).apply { answer = { PersonSettingsAnswer.Served(RelationLevel.CLOSE, emptyMap()) } }

        val blocks = h.sheet(this)

        assertThat(blocks[PersonSettingsDomain.BATTERY]).isEqualTo(PersonSettingsBlock.ReadUnit(RelationLevel.CLOSE))
        assertThat(blocks[PersonSettingsDomain.FALL]).isEqualTo(PersonSettingsBlock.Nothing)
    }

    @Test
    fun `un reseau coupe n'ajoute aucune requete, une panne n'est pas retenue`() = runTest {
        val h = Harness(this).apply { answer = { PersonSettingsAnswer.Unreachable } }
        assertThat(h.sheet(this).values.toSet()).containsExactly(PersonSettingsBlock.Nothing)
        assertThat(h.levelReads).isEqualTo(0)

        h.answer = { error("panne") }
        h.sheet(this)
        h.sheet(this)

        assertThat(h.grouped).hasSize(3)
        assertThat(h.levelReads).isEqualTo(2)
    }

    @Test
    fun `chaque domaine a le plancher de sa section`() {
        val rules: Map<PersonSettingsDomain, (RelationLevel) -> Boolean> = mapOf(
            PersonSettingsDomain.ACTIVITY to DailyActivityPersonRules::mayShare,
            PersonSettingsDomain.BATTERY to BatteryPersonRules::mayShare,
            PersonSettingsDomain.CALL_AVAILABILITY to CallAvailabilityPersonRules::mayShare,
            PersonSettingsDomain.FALL to FallPersonRules::mayShare,
            PersonSettingsDomain.INACTIVITY to InactivityPersonRules::mayShare,
            PersonSettingsDomain.MOTION to MotionPersonRules::mayShare,
            PersonSettingsDomain.PHONE_CALL to PhoneCallPersonRules::mayShare,
            PersonSettingsDomain.PHONE_REACHABILITY to PhoneReachabilityPersonRules::mayShare,
            PersonSettingsDomain.SLEEP to SleepPersonRules::mayShare,
            PersonSettingsDomain.UNWELL to UnwellPersonRules::mayShare,
        )

        assertThat(rules.keys).containsExactlyElementsIn(PersonSettingsDomain.entries)
        rules.forEach { (domain, mayShare) ->
            RelationLevel.entries.forEach { level -> assertThat(level >= domain.floor).isEqualTo(mayShare(level)) }
        }
    }

    @Test
    fun `la reponse groupee se lit, et son absence de domaines dit une passerelle ancienne`() {
        val json = Json { ignoreUnknownKeys = true }
        val served = json.decodeFromString(
            GroupedPersonSettingsWire.serializer(),
            """{"userId":"u2","bringBlocked":true,"accessLevel":"CLOSE","domains":{"battery":{"shared":true},"sleep":null}}""",
        )
        val older = json.decodeFromString(GroupedPersonSettingsWire.serializer(), """{"userId":"u2","bringBlocked":true}""")

        assertThat(served.level()).isEqualTo(RelationLevel.CLOSE)
        assertThat(served.blocks()?.keys).containsExactly(PersonSettingsDomain.BATTERY)
        assertThat(older.blocks()).isNull()
        assertThat(older.base()).isEqualTo(RelationPersonSettings("u2", bringBlocked = true))
        assertThat(PersonSettingsDomain.query(setOf(PersonSettingsDomain.SLEEP, PersonSettingsDomain.BATTERY))).isEqualTo("battery,sleep")
    }
}
