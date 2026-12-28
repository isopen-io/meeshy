package me.meeshy.sdk.notification

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiNotification
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.NotificationState
import me.meeshy.sdk.model.UnreadCountResponse
import me.meeshy.sdk.net.api.NotificationApi
import org.junit.Test

/** #26645 — combien de requêtes coûte le compteur de la cloche, et dans quel cas aucune. */
@OptIn(ExperimentalCoroutinesApi::class)
class NotificationUnreadCountRequestsTest {

    private val api: NotificationApi = mockk(relaxed = true) {
        coEvery { unreadCount() } returns UnreadCountResponse(success = true, count = 7)
    }

    private fun row(id: String) =
        ApiNotification(id = id, state = NotificationState(isRead = false, createdAt = "2026-12-27T09:00:00.000Z"))

    private fun servePage(unread: Int?) {
        coEvery { api.list(any(), any(), any(), any()) } returns
            ApiResponse(success = true, data = listOf(row("n1")), unreadCount = unread)
    }

    private fun verifyCountRequests(expected: Int) = coVerify(exactly = expected) { api.unreadCount() }

    @Test
    fun `une page qui porte son compteur est la seule requete de la relecture`() = runTest {
        servePage(unread = 4)
        val repo = NotificationRepository(api)

        repo.resync()

        assertThat(repo.unreadCountStream.value).isEqualTo(4)
        coVerify(exactly = 1) { api.list(null, 30, null, null, null, null) }
        verifyCountRequests(0)
    }

    @Test
    fun `une page sans compteur le fait lire a part, une fois`() = runTest {
        servePage(unread = null)
        val repo = NotificationRepository(api)

        repo.resync()

        assertThat(repo.unreadCountStream.value).isEqualTo(7)
        verifyCountRequests(1)
    }

    @Test
    fun `une page en echec laisse le compteur se lire a part`() = runTest {
        coEvery { api.list(any(), any(), any(), any()) } throws IOException("hors ligne")
        val repo = NotificationRepository(api)

        repo.resync()

        assertThat(repo.unreadCountStream.value).isEqualTo(7)
        verifyCountRequests(1)
    }

    @Test
    fun `un compteur de repli demande apres une arrivee ne la compte pas deux fois`() = runTest {
        val page = CompletableDeferred<ApiResponse<List<ApiNotification>>>()
        coEvery { api.list(any(), any(), any(), any()) } coAnswers { page.await() }
        coEvery { api.unreadCount() } returns UnreadCountResponse(success = true, count = 2)
        val repo = NotificationRepository(api)
        repo.replaceAll(items = listOf(row("n1")))
        repo.setUnreadCount(1)

        val resync = async { repo.resync() }
        runCurrent()
        repo.prependLive(row("n2"))
        page.complete(ApiResponse(success = true, data = listOf(row("n1"))))
        resync.await()

        assertThat(repo.unreadCountStream.value).isEqualTo(2)
    }

    @Test
    fun `une session qui s'ouvre attend le compteur de la socket et ne lit rien`() = runTest {
        val repo = NotificationRepository(api)

        val opening = launch { repo.ensureUnreadCount() }
        advanceTimeBy(1_200)
        repo.applyCounts(3)
        opening.join()

        assertThat(currentTime).isEqualTo(1_200)
        assertThat(repo.unreadCountStream.value).isEqualTo(3)
        verifyCountRequests(0)
    }

    @Test
    fun `une page deja arrivee dispense l'ouverture de toute lecture`() = runTest {
        servePage(unread = 4)
        val repo = NotificationRepository(api).also { it.resync() }

        repo.ensureUnreadCount()

        assertThat(currentTime).isEqualTo(0)
        verifyCountRequests(0)
    }

    @Test
    fun `une passerelle qui ne pousse rien est relue une fois apres le delai`() = runTest {
        val repo = NotificationRepository(api)

        val opening = launch { repo.ensureUnreadCount() }
        advanceTimeBy(4_999)
        verifyCountRequests(0)
        opening.join()

        assertThat(repo.unreadCountStream.value).isEqualTo(7)
        verifyCountRequests(1)
    }

    @Test
    fun `le compteur servi a un compte ne dispense pas le suivant`() = runTest {
        val repo = NotificationRepository(api)
        repo.applyCounts(3)
        repo.clear()

        repo.ensureUnreadCount()

        assertThat(repo.unreadCountStream.value).isEqualTo(7)
        verifyCountRequests(1)
    }
}
