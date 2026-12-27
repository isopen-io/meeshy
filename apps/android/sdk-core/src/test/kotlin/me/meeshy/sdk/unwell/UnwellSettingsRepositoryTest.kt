package me.meeshy.sdk.unwell

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.unwell.OwnUnwell
import me.meeshy.sdk.model.unwell.OwnUnwellSnapshot
import me.meeshy.sdk.model.unwell.UnwellClearAckWire
import me.meeshy.sdk.model.unwell.UnwellConsentGrantBody
import me.meeshy.sdk.model.unwell.UnwellConsentWire
import me.meeshy.sdk.model.unwell.UnwellConsentWithdrawBody
import me.meeshy.sdk.model.unwell.UnwellDeclareAckWire
import me.meeshy.sdk.model.unwell.UnwellDeclareBody
import me.meeshy.sdk.model.unwell.UnwellPersonSettingsBody
import me.meeshy.sdk.model.unwell.UnwellPersonSettingsWire
import me.meeshy.sdk.model.unwell.UnwellShareOutcome
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.relation.LeveledSettings
import org.junit.Test

/** L'accord, le geste et le réglage par personne de « je ne me sens pas bien » (#18749). */
class UnwellSettingsRepositoryTest {
    private val version = "2026-11-30"
    private val since = "2026-12-04T14:10:00Z"
    private val until = "2026-12-05T02:10:00Z"

    private fun refused(code: String, status: Int) = NetworkResult.Failure(ApiError("refusé", code = code, httpStatus = status))

    private class MemoryCache(var stored: OwnUnwellSnapshot? = null) : OwnUnwellCache {
        override fun read(): OwnUnwellSnapshot? = stored

        override fun write(snapshot: OwnUnwellSnapshot?) {
            stored = snapshot
        }
    }

    private class Sent {
        val grants = mutableListOf<UnwellConsentGrantBody>()
        val withdrawals = mutableListOf<UnwellConsentWithdrawBody>()
        val declarations = mutableListOf<UnwellDeclareBody>()
        var clears = 0
        val shares = mutableListOf<Pair<String, UnwellPersonSettingsBody>>()
    }

    private fun repository(
        sent: Sent = Sent(),
        cache: MemoryCache = MemoryCache(),
        served: () -> UnwellConsentWire = { UnwellConsentWire(null, null, version) },
        grant: (UnwellConsentGrantBody) -> NetworkResult<UnwellConsentWire> = { NetworkResult.Success(UnwellConsentWire("2026-12-04T08:00:00Z", it.version, version)) },
        withdraw: () -> NetworkResult<UnwellConsentWire> = { NetworkResult.Success(UnwellConsentWire(null, null, version)) },
        declare: () -> NetworkResult<UnwellDeclareAckWire> = { NetworkResult.Success(UnwellDeclareAckWire(true, since, until, 2)) },
        clear: () -> NetworkResult<UnwellClearAckWire> = { NetworkResult.Success(UnwellClearAckWire(true)) },
        shared: Boolean = true,
        level: String? = "BLOOD",
        setPerson: (String, UnwellPersonSettingsBody) -> NetworkResult<UnwellPersonSettingsWire> = { id, body ->
            NetworkResult.Success(UnwellPersonSettingsWire(id, body.shared))
        },
    ) = UnwellSettingsRepository(
        UnwellSettingsCalls(
            read = { NetworkResult.Success(served()) },
            grant = { body -> sent.grants += body; grant(body) },
            withdraw = { body -> sent.withdrawals += body; withdraw() },
            declare = { body -> sent.declarations += body; declare() },
            clear = { sent.clears++; clear() },
            person = { LeveledSettings(RelationLevel.of(level), UnwellPersonSettingsWire("u2", shared)) },
            setPerson = { id, body -> sent.shares += id to body; setPerson(id, body) },
            viewerId = { "me" },
            cache = cache,
            nowMillis = { 1_000L },
        ),
    )

    @Test
    fun `l'accord envoie la version lue au GET et devient courant`() = runTest {
        val sent = Sent()
        val repo = repository(sent)
        assertThat(repo.loadConsent()?.isCurrent).isFalse()
        assertThat(repo.setConsent(true)).isEqualTo(UnwellConsentOutcome.ACCEPTED)
        assertThat(sent.grants).containsExactly(UnwellConsentGrantBody(consented = true, version = version))
        assertThat(repo.consent.value?.isCurrent).isTrue()
    }

    @Test
    fun `sous 15 ans l'accord est refuse, revient en arriere et le dit`() = runTest {
        val repo = repository(grant = { refused("UNWELL_CONSENT_MINOR", 403) })
        repo.loadConsent()
        assertThat(repo.setConsent(true)).isEqualTo(UnwellConsentOutcome.MINOR)
        assertThat(repo.consent.value?.isCurrent).isFalse()
        assertThat(repo.minorRefused.value).isTrue()
    }

    @Test
    fun `une version perimee se relit et se redemande`() = runTest {
        var current = version
        val repo = repository(served = { UnwellConsentWire(null, null, current) }, grant = { current = "2027-01-01"; refused("UNWELL_CONSENT_VERSION_STALE", 400) })
        repo.loadConsent()
        assertThat(repo.setConsent(true)).isEqualTo(UnwellConsentOutcome.STALE_VERSION)
        assertThat(repo.consent.value?.currentVersion).isEqualTo("2027-01-01")
        assertThat(repo.consent.value?.isCurrent).isFalse()
    }

    @Test
    fun `le retrait efface mon etat, et UNWELL_BUSY au retrait garde l'accord efface`() = runTest {
        val cache = MemoryCache(OwnUnwellSnapshot("me", 900L, 50_000L))
        val repo = repository(cache = cache, served = { UnwellConsentWire("2026-12-04T08:00:00Z", version, version) }, withdraw = { refused("UNWELL_BUSY", 503) })
        assertThat(repo.own.value).isNotNull()
        repo.loadConsent()
        assertThat(repo.setConsent(false)).isEqualTo(UnwellConsentOutcome.BUSY)
        assertThat(repo.consent.value?.consentedAt).isNull()
        assertThat(repo.own.value).isNull()
        assertThat(cache.stored).isNull()
    }

    @Test
    fun `le geste pose l'etat de l'accuse, en un corps ferme, et le range par compte`() = runTest {
        val sent = Sent()
        val cache = MemoryCache()
        val repo = repository(sent, cache)
        assertThat(repo.declare()).isEqualTo(UnwellGestureOutcome.DONE)
        assertThat(sent.declarations).containsExactly(UnwellDeclareBody("unwell"))
        assertThat(repo.own.value).isEqualTo(UnwellDeclareAckWire(true, since, until).own())
        assertThat(cache.stored?.viewerId).isEqualTo("me")
    }

    @Test
    fun `un geste refuse revient en arriere, et l'accord manquant se relit`() = runTest {
        val repo = repository(declare = { refused("UNWELL_CONSENT_REQUIRED", 403) })
        assertThat(repo.declare()).isEqualTo(UnwellGestureOutcome.CONSENT_REQUIRED)
        assertThat(repo.own.value).isNull()
        assertThat(repo.consent.value).isNotNull()
        assertThat(repository(declare = { refused("UNWELL_BUSY", 503) }).declare()).isEqualTo(UnwellGestureOutcome.BUSY)
    }

    @Test
    fun `ca va mieux efface, et revient sur un echec`() = runTest {
        val ok = repository(cache = MemoryCache(OwnUnwellSnapshot("me", OwnUnwell(900L, 50_000L))))
        assertThat(ok.better()).isEqualTo(UnwellGestureOutcome.DONE)
        assertThat(ok.own.value).isNull()

        val failing = repository(cache = MemoryCache(OwnUnwellSnapshot("me", 900L, 50_000L)), clear = { refused("UNWELL_BUSY", 503) })
        assertThat(failing.better()).isEqualTo(UnwellGestureOutcome.BUSY)
        assertThat(failing.own.value).isEqualTo(OwnUnwell(900L, 50_000L))
    }

    @Test
    fun `le reglage par personne vient du GET, avec le niveau, et se change en shared seul`() = runTest {
        val sent = Sent()
        val repo = repository(sent, shared = true)
        assertThat(repo.personSettings("u2")).isEqualTo(UnwellPersonSettings(RelationLevel.BLOOD, true))
        assertThat(repo.setShared("u2", false)).isEqualTo(UnwellShareOutcome.SAVED)
        assertThat(sent.shares).containsExactly("u2" to UnwellPersonSettingsBody(shared = false))
    }

    @Test
    fun `une exclusion occupee est deja ecrite, se retente sans revenir en arriere`() = runTest {
        val repo = repository(setPerson = { _, _ -> refused("UNWELL_BUSY", 503) })
        assertThat(repo.setShared("u2", false)).isEqualTo(UnwellShareOutcome.BUSY)
        val down = repository(setPerson = { _, _ -> NetworkResult.Failure(ApiError("réseau")) })
        assertThat(down.setShared("u2", false)).isEqualTo(UnwellShareOutcome.FAILED)
    }

    @Test
    fun `le changement de compte oublie tout`() = runTest {
        val cache = MemoryCache(OwnUnwellSnapshot("me", 900L, 50_000L))
        val repo = repository(cache = cache)
        repo.loadConsent()
        repo.clear()
        assertThat(repo.consent.value).isNull()
        assertThat(repo.own.value).isNull()
        assertThat(cache.stored).isNull()
    }
}
