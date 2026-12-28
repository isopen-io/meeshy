package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.identity.IdentityRef
import me.meeshy.sdk.model.identity.KnownPerson
import org.junit.Test

class PostIdentityRefsTest {

    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    private fun reduced(id: String) = """{"id":"$id","identityVersion":"v-$id"}"""

    private val page = json.decodeFromString(
        ApiPost.serializer(),
        """{"id":"p","author":{"id":"a","identityVersion":"v-a","isOnline":true},
            "repostOf":{"id":"q","author":${reduced("b")}},
            "comments":[{"id":"c","author":${reduced("c")},"repliesPreview":{"items":[{"id":"r","author":${reduced("d")}}]}}]}""",
    )

    private val ring = ServedProfileDecorItem("gold", "halo", PackOrigin.OFFICIAL, "abc.json")

    private fun known(id: String) = KnownPerson.of(id, "Nom $id", "user$id", "/$id.webp", ring, "v-$id")

    @Test
    fun `chaque auteur de la carte est reconnu reduit, republication, commentaires et reponses compris`() {
        assertThat(page.people.mapNotNull { it.identityRef }).containsExactly(
            IdentityRef("a", "v-a"), IdentityRef("b", "v-b"), IdentityRef("c", "v-c"), IdentityRef("d", "v-d"),
        )
    }

    @Test
    fun `la page se complete partout, contour compris, et garde la presence servie`() {
        val whole = page.hydratingAuthors(::known)

        assertThat(whole.people.map { it.displayName }).containsExactly("Nom a", "Nom b", "Nom c", "Nom d")
        assertThat(whole.people.mapNotNull { it.identityRef }).isEmpty()
        assertThat(whole.author).isEqualTo(
            ApiAuthor(
                id = "a", username = "usera", displayName = "Nom a", avatar = "/a.webp", isOnline = true, identityVersion = "v-a",
                profileDecor = PostAuthorDecor(PostServedRing("gold", "halo", "official", "abc.json")),
            ),
        )
        assertThat(whole.author?.servedIdentity).isEqualTo(known("a"))
    }

    @Test
    fun `un auteur servi entier par une ancienne passerelle ne change pas et n'apprend rien`() {
        val post = ApiPost(id = "p", author = ApiAuthor(id = "a", username = "ana"))

        assertThat(post.hydratingAuthors(::known)).isSameInstanceAs(post)
        assertThat(post.author?.servedIdentity).isNull()
    }
}
