package me.meeshy.sdk.identity

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.identity.KnownPerson
import me.meeshy.sdk.model.identity.PersonIdentity
import org.junit.Test

class KnownSurfaceAuthorsTest {

    private val calls = mutableListOf<List<String>>()

    private fun TestScope.subject(
        store: KnownPeopleStore = KnownPeopleStore(null, backgroundScope),
        enabled: Boolean = true,
        answer: (List<String>) -> List<PersonIdentity>? = { ids -> ids.map { PersonIdentity(id = it, username = "user$it", displayName = "Nom $it", identityVersion = "v2") } },
    ) = KnownSurfaceAuthors(store, IdentityRefResolver({ ids -> calls += ids; answer(ids) }, store, backgroundScope)) { enabled }

    private fun reduced(id: String, version: String = "v2") = ApiAuthor(id = id, identityVersion = version)

    private fun post(author: ApiAuthor) = ApiPost(id = "p-${author.id}", author = author)

    @Test
    fun `une page entiere enseigne ses auteurs et la suivante se complete sans requete`() = runTest {
        val authors = subject()
        assertThat(authors.announces()).isFalse()

        authors.completed(listOf(post(ApiAuthor(id = "a", username = "ana", displayName = "Ana", identityVersion = "v2"))))

        assertThat(authors.announces()).isTrue()
        assertThat(authors.completed(listOf(post(reduced("a"))))?.single()?.author?.displayName).isEqualTo("Ana")
        assertThat(calls).isEmpty()
    }

    @Test
    fun `les auteurs inconnus d'une page se demandent en une seule requete`() = runTest {
        val comments = listOf("a", "b", "a").mapIndexed { rank, id -> ApiPostComment(id = "c$rank", author = reduced(id)) }

        val whole = subject().completedComments(comments)

        assertThat(whole?.map { it.author?.displayName }).containsExactly("Nom a", "Nom b", "Nom a").inOrder()
        assertThat(calls).containsExactly(listOf("a", "b"))
    }

    @Test
    fun `une identite refusee ne comble pas la page avec un ancien nom`() = runTest {
        val store = KnownPeopleStore(null, backgroundScope)
        store.remember(listOf(KnownPerson(id = "a", name = "Ancien nom", username = "ana", identityVersion = "v1")))

        assertThat(subject(store, answer = { null }).completed(listOf(post(reduced("a"))))).isNull()
    }

    @Test
    fun `le drapeau eteint, rien ne s'annonce`() = runTest {
        val store = KnownPeopleStore(null, backgroundScope)
        store.remember(listOf(KnownPerson(id = "a", name = "Ana", identityVersion = "v2")))

        assertThat(subject(store, enabled = false).announces()).isFalse()
    }
}
