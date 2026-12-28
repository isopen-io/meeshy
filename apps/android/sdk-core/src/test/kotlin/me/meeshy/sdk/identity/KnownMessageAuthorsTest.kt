package me.meeshy.sdk.identity

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.identity.KnownPerson
import me.meeshy.sdk.model.identity.PersonIdentity
import org.junit.Test

class KnownMessageAuthorsTest {

    private val calls = mutableListOf<List<String>>()

    private fun TestScope.subject(
        store: KnownPeopleStore = KnownPeopleStore(null, backgroundScope),
        enabled: Boolean = true,
        answer: (List<String>) -> List<PersonIdentity>? = { ids -> ids.map { PersonIdentity(id = it, username = "user$it", displayName = "Nom $it", identityVersion = "v2") } },
    ) = KnownMessageAuthors(store, IdentityRefResolver({ ids -> calls += ids; answer(ids) }, store, backgroundScope)) { enabled }

    private fun message(rank: Int, sender: ApiMessageSender) = ApiMessage(id = "m$rank", conversationId = "c", sender = sender)

    private fun reduced(account: String) = ApiMessageSender(id = "p-$account", userId = account, type = "user", identityVersion = "v2")

    @Test
    fun `les auteurs connus se completent par leur compte, les inconnus en une seule requete`() = runTest {
        val store = KnownPeopleStore(null, backgroundScope)
        store.remember(listOf(KnownPerson(id = "a", name = "Ana", username = "ana", identityVersion = "v2")))

        val whole = subject(store).completed(listOf("a", "b", "c", "b").mapIndexed { rank, id -> message(rank, reduced(id)) })

        assertThat(whole?.map { it.sender?.displayName }).containsExactly("Ana", "Nom b", "Nom c", "Nom b").inOrder()
        assertThat(whole?.first()?.sender?.id).isEqualTo("p-a")
        assertThat(calls).containsExactly(listOf("b", "c"))
    }

    @Test
    fun `une identite refusee ne comble pas la page avec un ancien nom`() = runTest {
        val store = KnownPeopleStore(null, backgroundScope)
        store.remember(listOf(KnownPerson(id = "a", name = "Ancien nom", username = "ana", identityVersion = "v1")))

        assertThat(subject(store, answer = { null }).completed(listOf(message(1, reduced("a"))))).isNull()
    }

    @Test
    fun `un nom local reste celui de la conversation et n'apprend rien au cache`() = runTest {
        val store = KnownPeopleStore(null, backgroundScope)
        val local = message(1, ApiMessageSender(id = "p", userId = "a", displayName = "Surnom", identityVersion = "v2"))

        assertThat(subject(store).completed(listOf(local))).containsExactly(local)
        assertThat(store.person("a")).isNull()
        assertThat(calls).isEmpty()
    }

    @Test
    fun `sans personne connue, ou le drapeau eteint, rien ne s'annonce`() = runTest {
        val store = KnownPeopleStore(null, backgroundScope)
        assertThat(subject(store).announces()).isFalse()

        store.remember(listOf(KnownPerson(id = "a", name = "Ana", identityVersion = "v2")))
        assertThat(subject(store).announces()).isTrue()
        assertThat(subject(store, enabled = false).announces()).isFalse()
    }
}
