package me.meeshy.sdk.session

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import javax.inject.Provider
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import me.meeshy.core.database.dao.OutboxDao
import org.junit.Test

/**
 * #22012 — la file des modifications de profil n'ouvre pas la base chiffrée à sa construction : elle est construite
 * pendant l'injection de l'Application, sur le fil principal, et la base s'ouvre désormais hors de ce fil.
 */
class OutboxPendingProfileEditsLazyDaoTest {

    private class CountingDao(private val dao: OutboxDao) : Provider<OutboxDao> {
        var resolutions = 0
        override fun get(): OutboxDao {
            resolutions++
            return dao
        }
    }

    private fun dao(): OutboxDao = mockk { coEvery { deliverableForLane(any()) } returns emptyList() }

    @Test
    fun `la construction ne demande pas la base`() {
        val provider = CountingDao(dao())

        OutboxPendingProfileEdits(provider, Json)

        assertThat(provider.resolutions).isEqualTo(0)
    }

    @Test
    fun `la premiere lecture demande la base`() = runTest {
        val provider = CountingDao(dao())

        val pending = OutboxPendingProfileEdits(provider, Json).pendingFor("user", excludingCmid = null)

        assertThat(pending).isEmpty()
        assertThat(provider.resolutions).isEqualTo(1)
    }
}
