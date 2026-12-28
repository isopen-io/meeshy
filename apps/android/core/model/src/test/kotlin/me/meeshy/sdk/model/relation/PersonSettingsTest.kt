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
    fun `une section seule ne demande que son domaine, et la demande suivante repart`() = runTest {
        val h = Harness(this)

        repeat(2) { h.gathering.block("u2", PersonSettingsDomain.BATTERY) }

        assertThat(h.grouped).containsExactly(
            "u2" to setOf(PersonSettingsDomain.BATTERY),
            "u2" to setOf(PersonSettingsDomain.BATTERY),
        )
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
            answer = { PersonSettingsAnswer.Unknown }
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
        assertThat(PersonSettingsDomain.query(setOf(PersonSettingsDomain.SLEEP, PersonSettingsDomain.BATTERY))).isEqualTo("battery,sleep")
    }
}
