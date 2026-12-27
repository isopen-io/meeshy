package me.meeshy.sdk.motion

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.motion.MotionEmitterSettingsBody
import me.meeshy.sdk.model.motion.MotionEmitterSettingsWire
import me.meeshy.sdk.model.motion.MotionPersonSettingsBody
import me.meeshy.sdk.model.motion.MotionPersonSettingsWire
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.relation.LeveledSettings
import org.junit.Test

/** Les réglages du mode (#18742) : coupure globale optimiste avec retour arrière ; l'accord par personne n'a aucun défaut. */
class MotionSettingsRepositoryTest {
    private val failure = NetworkResult.Failure(ApiError("refusé", code = "INTERNAL", httpStatus = 500))

    private fun repository(
        emitters: MutableList<MotionEmitterSettingsBody> = mutableListOf(),
        shares: MutableList<Pair<String, MotionPersonSettingsBody>> = mutableListOf(),
        served: Boolean? = true,
        setEmitter: (MotionEmitterSettingsBody) -> NetworkResult<MotionEmitterSettingsWire> = { NetworkResult.Success(MotionEmitterSettingsWire(it.sharingEnabled)) },
        person: (String) -> MotionPersonSettingsWire? = { MotionPersonSettingsWire(it) },
        setPerson: (String, MotionPersonSettingsBody) -> NetworkResult<MotionPersonSettingsWire> = { id, body -> NetworkResult.Success(MotionPersonSettingsWire(id, body.shared)) },
        level: String? = "BLOOD",
    ) = MotionSettingsRepository(
        MotionSettingsCalls(
            emitter = { NetworkResult.Success(MotionEmitterSettingsWire(served)) },
            setEmitter = { body -> emitters += body; setEmitter(body) },
            person = { id -> person(id)?.let { LeveledSettings(RelationLevel.of(level), it) } },
            setPerson = { id, body -> shares += id to body; setPerson(id, body) },
        ),
    )

    @Test
    fun `la coupure globale se lit, se coupe et part telle quelle`() = runTest {
        val emitters = mutableListOf<MotionEmitterSettingsBody>()
        val repo = repository(emitters)
        assertThat(repo.sharingEnabled.value).isNull()
        assertThat(repo.loadSharing()).isTrue()
        assertThat(repo.setSharing(false)).isTrue()
        assertThat(emitters).containsExactly(MotionEmitterSettingsBody(false))
        assertThat(repo.sharingEnabled.value).isFalse()
    }

    @Test
    fun `un refus de la coupure revient en arriere`() = runTest {
        val repo = repository(setEmitter = { failure })
        repo.loadSharing()
        assertThat(repo.setSharing(false)).isFalse()
        assertThat(repo.sharingEnabled.value).isTrue()
    }

    @Test
    fun `l'accord par personne est ferme tant qu'il n'est pas allume, et se lit avec le niveau`() = runTest {
        assertThat(repository().personSettings("awa")).isEqualTo(MotionPersonSettings(RelationLevel.BLOOD, shared = false))
    }

    @Test
    fun `sous le Sang la passerelle refuse et rien ne se propose`() = runTest {
        assertThat(repository(person = { null }, level = "CLOSE").personSettings("awa")).isNull()
    }

    @Test
    fun `ouvrir a une personne envoie shared seul et dit si la passerelle l'a pris`() = runTest {
        val shares = mutableListOf<Pair<String, MotionPersonSettingsBody>>()
        assertThat(repository(shares = shares).setShared("awa", true)).isTrue()
        assertThat(shares).containsExactly("awa" to MotionPersonSettingsBody(true))
        assertThat(repository(setPerson = { _, _ -> failure }).setShared("awa", true)).isFalse()
    }

    @Test
    fun `le changement de compte oublie la coupure`() = runTest {
        val repo = repository()
        repo.loadSharing()
        repo.clear()
        assertThat(repo.sharingEnabled.value).isNull()
    }
}
