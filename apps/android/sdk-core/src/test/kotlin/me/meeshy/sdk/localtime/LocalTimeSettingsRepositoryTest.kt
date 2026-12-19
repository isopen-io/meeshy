package me.meeshy.sdk.localtime

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.localtime.LocalTimeEmitterSettingsBody
import me.meeshy.sdk.model.localtime.LocalTimeEmitterSettingsWire
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import org.junit.Test

/** « Partager mon heure locale avec mes Amis » (#18739) : optimiste, retour arrière sur un refus, vidé au changement de compte. */
class LocalTimeSettingsRepositoryTest {
    private fun refused() = NetworkResult.Failure(ApiError("refusé", code = "LOCAL_TIME_UNAVAILABLE", httpStatus = 503))

    private fun repository(
        read: suspend () -> NetworkResult<LocalTimeEmitterSettingsWire> = { NetworkResult.Success(LocalTimeEmitterSettingsWire(sharingEnabled = true)) },
        write: suspend (LocalTimeEmitterSettingsBody) -> NetworkResult<LocalTimeEmitterSettingsWire> =
            { NetworkResult.Success(LocalTimeEmitterSettingsWire(it.sharingEnabled)) },
    ) = LocalTimeSettingsRepository(LocalTimeSettingsCalls(read = read, write = write))

    @Test
    fun `le reglage se lit, et une lecture ratee garde ce qui est connu`() = runTest {
        val repo = repository()
        assertThat(repo.sharingEnabled.value).isNull()
        assertThat(repo.loadSharing()).isTrue()
        assertThat(repository(read = { refused() }).loadSharing()).isNull()
    }

    @Test
    fun `couper est optimiste et revient en arriere sur un refus`() = runTest {
        val repo = repository(write = { refused() })
        repo.loadSharing()
        assertThat(repo.setSharing(false)).isFalse()
        assertThat(repo.sharingEnabled.value).isTrue()

        val sent = mutableListOf<LocalTimeEmitterSettingsBody>()
        val accepting = repository(write = { sent += it; NetworkResult.Success(LocalTimeEmitterSettingsWire(it.sharingEnabled)) })
        assertThat(accepting.setSharing(false)).isTrue()
        assertThat(accepting.sharingEnabled.value).isFalse()
        assertThat(sent).containsExactly(LocalTimeEmitterSettingsBody(false))
    }

    @Test
    fun `le changement de compte oublie le reglage`() = runTest {
        val repo = repository()
        repo.loadSharing()
        repo.clear()
        assertThat(repo.sharingEnabled.value).isNull()
    }
}
