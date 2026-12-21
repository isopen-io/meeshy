package me.meeshy.sdk.user

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.profile.InCommonAccess
import me.meeshy.sdk.model.profile.InCommonMediaKind
import me.meeshy.sdk.model.profile.InCommonWire
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.UserInCommonApi
import org.junit.Test

class UserInCommonRepositoryTest {

    private val api: UserInCommonApi = mockk()

    private fun repository(capacity: Int = 24) = UserInCommonRepository(api, fence = null, capacity = capacity)

    private fun served(parts: String) = ApiResponse(
        success = true,
        data = InCommonWire(parts = Json.parseToJsonElement(parts).jsonObject),
    )

    private val twoCommunities =
        """{"communities":{"state":"open","total":2,"items":[{"id":"c1","name":"A"},{"id":"c2","name":"B"}]}}"""

    @Test
    fun `rien n'est rangé avant la premiere lecture`() {
        assertThat(repository().cached("u2")).isNull()
    }

    @Test
    fun `une lecture reussie se range et se relit sans reseau`() = runTest {
        coEvery { api.inCommon("u2", any(), any()) } returns served(twoCommunities)
        val repository = repository()

        val result = repository.fetch("u2")

        assertThat(result).isInstanceOf(NetworkResult.Success::class.java)
        val cached = checkNotNull(repository.cached("u2"))
        assertThat(cached.communities?.shownTotal).isEqualTo(2)
        assertThat(cached.communities?.access).isEqualTo(InCommonAccess.Open)
    }

    @Test
    fun `un echec reseau laisse la lecture rangee en place`() = runTest {
        coEvery { api.inCommon("u2", any(), any()) } returnsMany listOf(served(twoCommunities)) andThenThrows IOException("offline")
        val repository = repository()
        repository.fetch("u2")

        val result = repository.fetch("u2")

        assertThat(result).isInstanceOf(NetworkResult.Failure::class.java)
        assertThat(repository.cached("u2")?.communities?.shownTotal).isEqualTo(2)
    }

    @Test
    fun `la lecture d'une personne n'est jamais rendue pour une autre`() = runTest {
        coEvery { api.inCommon("u2", any(), any()) } returns served(twoCommunities)
        val repository = repository()
        repository.fetch("u2")

        assertThat(repository.cached("u3")).isNull()
    }

    @Test
    fun `le rangement est borne la plus ancienne sort`() = runTest {
        coEvery { api.inCommon(any(), any(), any()) } returns served(twoCommunities)
        val repository = repository(capacity = 2)

        listOf("a", "b", "c").forEach { repository.fetch(it) }

        assertThat(repository.cached("a")).isNull()
        assertThat(repository.cached("c")).isNotNull()
    }

    @Test
    fun `la fin de session vide tout`() = runTest {
        coEvery { api.inCommon("u2", any(), any()) } returns served(twoCommunities)
        val repository = repository()
        repository.fetch("u2")

        repository.clear()

        assertThat(repository.cached("u2")).isNull()
    }

    @Test
    fun `une enveloppe en echec est un echec et ne range rien`() = runTest {
        coEvery { api.inCommon("u2", any(), any()) } returns ApiResponse(success = false, data = null, error = "boom")
        val repository = repository()

        assertThat(repository.fetch("u2")).isInstanceOf(NetworkResult.Failure::class.java)
        assertThat(repository.cached("u2")).isNull()
    }

    @Test
    fun `la page d'un type se lit pour ce type seul et ne remplace pas la lecture rangee`() = runTest {
        coEvery { api.inCommon("u2", UserInCommonApi.ALL_PARTS, null) } returns served(twoCommunities)
        coEvery { api.inCommon("u2", "media", "video") } returns served(
            """{"media":{"state":"open","counts":{"video":2},"items":[""" +
                """{"id":"v1","kind":"video"},{"id":"i1","kind":"image"},{"id":"v2","kind":"video"}]}}""",
        )
        val repository = repository()
        repository.fetch("u2")

        val page = repository.fetchMediaPage("u2", InCommonMediaKind.VIDEO)

        assertThat((page as NetworkResult.Success).data.map { it.id }).containsExactly("v1", "v2").inOrder()
        assertThat(repository.cached("u2")?.communities?.shownTotal).isEqualTo(2)
    }

    @Test
    fun `la page d'un type verrouille est vide`() = runTest {
        coEvery { api.inCommon("u2", "media", "image") } returns served("""{"media":{"state":"locked","circle":"FRIEND"}}""")

        val page = repository().fetchMediaPage("u2", InCommonMediaKind.IMAGE)

        assertThat((page as NetworkResult.Success).data).isEmpty()
    }
}
