package me.meeshy.sdk.dailyactivity

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.dailyactivity.DailyActivityConsentGrantBody
import me.meeshy.sdk.model.dailyactivity.DailyActivityConsentWire
import me.meeshy.sdk.model.dailyactivity.DailyActivityConsentWithdrawBody
import me.meeshy.sdk.model.dailyactivity.DailyActivityPersonSettingsBody
import me.meeshy.sdk.model.dailyactivity.DailyActivityPersonSettingsWire
import me.meeshy.sdk.model.dailyactivity.DailyActivityShareOutcome
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.relation.LeveledSettings
import org.junit.Test

/** L'accord de « Moi » et le réglage par personne de mes pas du jour (#18750). */
class DailyActivitySettingsRepositoryTest {
    private val version = "2026-12-04"

    private fun refused(code: String, status: Int) = NetworkResult.Failure(ApiError("refusé", code = code, httpStatus = status))

    private class Sent {
        val grants = mutableListOf<DailyActivityConsentGrantBody>()
        val withdrawals = mutableListOf<DailyActivityConsentWithdrawBody>()
        val shares = mutableListOf<Pair<String, DailyActivityPersonSettingsBody>>()
    }

    private fun repository(
        sent: Sent = Sent(),
        served: () -> DailyActivityConsentWire = { DailyActivityConsentWire(null, null, version) },
        grant: (DailyActivityConsentGrantBody) -> NetworkResult<DailyActivityConsentWire> = {
            NetworkResult.Success(DailyActivityConsentWire("2026-12-04T08:00:00Z", it.version, version))
        },
        withdraw: () -> NetworkResult<DailyActivityConsentWire> = { NetworkResult.Success(DailyActivityConsentWire(null, null, version)) },
        shared: Boolean = true,
        level: String? = "BLOOD",
        setPerson: (String, DailyActivityPersonSettingsBody) -> NetworkResult<DailyActivityPersonSettingsWire> = { id, body ->
            NetworkResult.Success(DailyActivityPersonSettingsWire(id, body.shared))
        },
    ) = DailyActivitySettingsRepository(
        DailyActivitySettingsCalls(
            read = { NetworkResult.Success(served()) },
            grant = { body -> sent.grants += body; grant(body) },
            withdraw = { body -> sent.withdrawals += body; withdraw() },
            person = { LeveledSettings(RelationLevel.of(level), DailyActivityPersonSettingsWire("u2", shared)) },
            setPerson = { id, body -> sent.shares += id to body; setPerson(id, body) },
            nowMillis = { 1_000L },
        ),
    )

    @Test
    fun `l'accord n'est jamais donne d'avance, envoie la version lue et devient courant`() = runTest {
        val sent = Sent()
        val repo = repository(sent)
        assertThat(repo.loadConsent()?.isCurrent).isFalse()
        assertThat(repo.setConsent(true)).isEqualTo(DailyActivityConsentOutcome.ACCEPTED)
        assertThat(sent.grants).containsExactly(DailyActivityConsentGrantBody(consented = true, version = version))
        assertThat(repo.consent.value?.isCurrent).isTrue()
    }

    @Test
    fun `sous 15 ans l'accord est refuse, revient en arriere et le dit`() = runTest {
        val repo = repository(grant = { refused("ACTIVITY_CONSENT_MINOR", 403) })
        repo.loadConsent()
        assertThat(repo.setConsent(true)).isEqualTo(DailyActivityConsentOutcome.MINOR)
        assertThat(repo.consent.value?.isCurrent).isFalse()
        assertThat(repo.minorRefused.value).isTrue()
    }

    @Test
    fun `une version perimee revient en arriere et se redemande`() = runTest {
        val repo = repository(grant = { refused("ACTIVITY_CONSENT_VERSION_STALE", 400) })
        repo.loadConsent()
        assertThat(repo.setConsent(true)).isEqualTo(DailyActivityConsentOutcome.STALE_VERSION)
        assertThat(repo.consent.value?.isCurrent).isFalse()
    }

    @Test
    fun `au retrait occupe l'accord est deja efface, l'interrupteur ne revient pas`() = runTest {
        val repo = repository(
            served = { DailyActivityConsentWire("2026-12-04T08:00:00Z", version, version) },
            withdraw = { refused("ACTIVITY_BUSY", 503) },
        )
        repo.loadConsent()
        assertThat(repo.setConsent(false)).isEqualTo(DailyActivityConsentOutcome.BUSY)
        assertThat(repo.consent.value?.isCurrent).isFalse()
    }

    @Test
    fun `un echec de l'accord revient en arriere`() = runTest {
        val repo = repository(grant = { NetworkResult.Failure(ApiError("réseau")) })
        repo.loadConsent()
        assertThat(repo.setConsent(true)).isEqualTo(DailyActivityConsentOutcome.FAILED)
        assertThat(repo.consent.value?.consentedAt).isNull()
    }

    @Test
    fun `le reglage par personne se lit avec le niveau, et s'ecrit avec shared seul`() = runTest {
        val sent = Sent()
        val repo = repository(sent, shared = true, level = "BLOOD")
        assertThat(repo.personSettings("u2")).isEqualTo(DailyActivityPersonSettings(RelationLevel.BLOOD, shared = true))
        assertThat(repo.setShared("u2", false)).isEqualTo(DailyActivityShareOutcome.SAVED)
        assertThat(sent.shares).containsExactly("u2" to DailyActivityPersonSettingsBody(shared = false))
    }

    @Test
    fun `une exclusion occupee est deja ecrite, se retente sans revenir en arriere`() = runTest {
        val repo = repository(setPerson = { _, _ -> refused("ACTIVITY_BUSY", 503) })
        assertThat(repo.setShared("u2", false)).isEqualTo(DailyActivityShareOutcome.BUSY)
        val down = repository(setPerson = { _, _ -> NetworkResult.Failure(ApiError("réseau")) })
        assertThat(down.setShared("u2", false)).isEqualTo(DailyActivityShareOutcome.FAILED)
    }

    @Test
    fun `la deconnexion oublie l'accord et le refus d'age`() = runTest {
        val repo = repository(grant = { refused("ACTIVITY_CONSENT_MINOR", 403) })
        repo.loadConsent()
        repo.setConsent(true)
        repo.clear()
        assertThat(repo.consent.value).isNull()
        assertThat(repo.minorRefused.value).isFalse()
    }
}
