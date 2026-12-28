package me.meeshy.sdk.sleep

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.sleep.SleepConsentGrantBody
import me.meeshy.sdk.model.sleep.SleepConsentWire
import me.meeshy.sdk.model.sleep.SleepConsentWithdrawBody
import me.meeshy.sdk.model.sleep.SleepPersonSettingsBody
import me.meeshy.sdk.model.sleep.SleepPersonSettingsWire
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.relation.LeveledSettings
import org.junit.Test

/** L'accord du sommeil (#18740) : versionné, optimiste, refusé sous 15 ans ; le partage par personne n'a aucun défaut. */
class SleepSettingsRepositoryTest {
    private val version = "2026-11-30"
    private fun refused(code: String, status: Int) = NetworkResult.Failure(ApiError("refusé", code = code, httpStatus = status))

    private class Sent {
        val grants = mutableListOf<SleepConsentGrantBody>()
        val withdrawals = mutableListOf<SleepConsentWithdrawBody>()
        val shares = mutableListOf<Pair<String, SleepPersonSettingsBody>>()
    }

    private fun repository(
        sent: Sent = Sent(),
        served: () -> SleepConsentWire = { SleepConsentWire(null, null, version) },
        grant: (SleepConsentGrantBody) -> NetworkResult<SleepConsentWire> = { NetworkResult.Success(SleepConsentWire("2026-11-30T08:00:00Z", it.version, version)) },
        withdraw: (SleepConsentWithdrawBody) -> NetworkResult<SleepConsentWire> = { NetworkResult.Success(SleepConsentWire(null, null, version)) },
        setPerson: (String, SleepPersonSettingsBody) -> NetworkResult<SleepPersonSettingsWire> = { _, _ -> NetworkResult.Success(SleepPersonSettingsWire()) },
        level: String? = "CLOSE",
    ) = SleepSettingsRepository(
        SleepSettingsCalls(
            read = { NetworkResult.Success(served()) },
            grant = { body -> sent.grants += body; grant(body) },
            withdraw = { body -> sent.withdrawals += body; withdraw(body) },
            person = { LeveledSettings(RelationLevel.of(level), SleepPersonSettingsWire("u2")) },
            setPerson = { id, body -> sent.shares += id to body; setPerson(id, body) },
            now = { "2026-11-30T08:00:00Z" },
        ),
    )

    @Test
    fun `l'accord envoie la version lue au GET et devient courant`() = runTest {
        val sent = Sent()
        val repo = repository(sent)
        assertThat(repo.loadConsent()?.isCurrent).isFalse()
        assertThat(repo.setConsent(true)).isEqualTo(SleepConsentOutcome.ACCEPTED)
        assertThat(sent.grants).containsExactly(SleepConsentGrantBody(consented = true, version = version))
        assertThat(repo.consent.value?.isCurrent).isTrue()
    }

    @Test
    fun `sous 15 ans l'accord est refuse et l'interrupteur revient en arriere`() = runTest {
        val repo = repository(grant = { refused("SLEEP_CONSENT_MINOR", 403) })
        repo.loadConsent()
        assertThat(repo.setConsent(true)).isEqualTo(SleepConsentOutcome.MINOR)
        assertThat(repo.consent.value?.isCurrent).isFalse()
    }

    @Test
    fun `un texte change entre-temps se relit et se dit`() = runTest {
        var current = version
        val repo = repository(served = { SleepConsentWire(null, null, current) }, grant = { refused("SLEEP_CONSENT_VERSION_STALE", 400) })
        repo.loadConsent()
        current = "2026-12-15"
        assertThat(repo.setConsent(true)).isEqualTo(SleepConsentOutcome.STALE_VERSION)
        assertThat(repo.consent.value?.currentVersion).isEqualTo("2026-12-15")
        assertThat(repo.consent.value?.isCurrent).isFalse()
    }

    @Test
    fun `le retrait n'envoie que le refus, et un echec revient en arriere`() = runTest {
        val sent = Sent()
        val granted = { SleepConsentWire("2026-11-30T08:00:00Z", version, version) }
        val repo = repository(sent, served = granted)
        repo.loadConsent()
        assertThat(repo.setConsent(false)).isEqualTo(SleepConsentOutcome.ACCEPTED)
        assertThat(sent.withdrawals).containsExactly(SleepConsentWithdrawBody(consented = false))
        assertThat(repo.consent.value?.isCurrent).isFalse()

        val failing = repository(served = granted, withdraw = { NetworkResult.Failure(ApiError("hors ligne")) })
        failing.loadConsent()
        assertThat(failing.setConsent(false)).isEqualTo(SleepConsentOutcome.FAILED)
        assertThat(failing.consent.value?.isCurrent).isTrue()
    }

    @Test
    fun `la fiche porte le niveau et un partage ferme par defaut, et le partage part seul`() = runTest {
        val sent = Sent()
        val repo = repository(sent)
        assertThat(repo.personSettings("u2")).isEqualTo(SleepPersonSettings(RelationLevel.CLOSE, shared = false))
        assertThat(repo.setShared("u2", true)).isTrue()
        assertThat(sent.shares).containsExactly("u2" to SleepPersonSettingsBody(shared = true))
        assertThat(repository(setPerson = { _, _ -> NetworkResult.Failure(ApiError("x")) }).setShared("u2", true)).isFalse()
    }

    @Test
    fun `le changement de compte oublie l'accord`() = runTest {
        val repo = repository()
        repo.loadConsent()
        repo.clear()
        assertThat(repo.consent.value).isNull()
    }
}
