package me.meeshy.sdk.model.identity

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.PackOrigin
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.hydratingIdentities
import me.meeshy.sdk.model.hydratingIdentity
import me.meeshy.sdk.model.identityRef
import me.meeshy.sdk.model.people
import me.meeshy.sdk.model.servedIdentity
import org.junit.Test

/**
 * #26651 — qui est réduit dans un message, une publication ou un commentaire, et comment il se complète. Les personnes sont
 * telles que `identity-ref-surfaces.ts` les sert : réduites à leurs identifiants, leur présence et leur version.
 */
class SurfaceIdentityRefsTest {

    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }

    private fun <T> decode(serializer: KSerializer<T>, raw: String): T = json.decodeFromString(serializer, raw)

    private val ring = ServedProfileDecorItem(pack = "ember", item = "aurora", origin = PackOrigin.OFFICIAL, contract = "aurora.json")
    private val awa = KnownPerson.of(id = "u1", name = "Awa", username = "awa", avatarUrl = "https://a/1.jpg", ring = ring, identityVersion = "v1")
    private val bob = KnownPerson.of(id = "u2", name = "Bob", username = "bob", avatarUrl = null, ring = null, identityVersion = "v2")
    private val known = mapOf("u1" to awa, "u2" to bob)

    private fun message(sender: String) = decode(ApiMessage.serializer(), """{"id":"m1","conversationId":"c1","content":"Bonjour","sender":$sender}""")

    @Test
    fun `l'auteur d'un message se reconnait par son compte, jamais par son identifiant de participant`() {
        val reduced = message("""{"id":"p1","userId":"u1","isOnline":false,"identityVersion":"v1","type":"user"}""")

        assertThat(reduced.sender?.identityRef).isEqualTo(IdentityRef("u1", "v1"))
        val row = reduced.hydratingIdentity(known::get)
        assertThat(row.sender?.displayName).isEqualTo("Awa")
        assertThat(row.sender?.username).isEqualTo("awa")
        assertThat(row.sender?.avatar).isEqualTo("https://a/1.jpg")
        assertThat(row.sender?.profileDecor?.avatarRing).isEqualTo(ring)
        assertThat(row.sender?.id).isEqualTo("p1")
        assertThat(row.sender?.type).isEqualTo("user")
    }

    @Test
    fun `un surnom, un invite et un auteur d'une ancienne passerelle sont servis entiers et ne changent pas`() {
        val whole = listOf(
            message("""{"id":"p2","userId":"u2","username":"bob","displayName":"Bobby","avatar":null,"identityVersion":"v2"}"""),
            message("""{"id":"p3","username":"ano_x","displayName":"Invite","avatar":null,"type":"anonymous"}"""),
            message("""{"id":"p1","userId":"u1"}"""),
        )

        assertThat(whole.mapNotNull { it.sender?.identityRef }).isEmpty()
        assertThat(whole.map { it.hydratingIdentity(known::get) }).isEqualTo(whole)
    }

    private val post = decode(
        ApiPost.serializer(),
        """{"id":"po1","content":"Premier","author":{"id":"u1","identityVersion":"v1","isOnline":true,"banner":null},
            "comments":[{"id":"c1","content":"bravo","author":{"id":"u2","identityVersion":"v2"}}],
            "repostOf":{"id":"po0","content":"La source","author":{"id":"u2","identityVersion":"v2"}}}""",
    )

    @Test
    fun `une publication complete son auteur, celui de sa source et ceux de ses commentaires en apercu`() {
        assertThat(post.people.mapNotNull { it.identityRef }).containsExactly(IdentityRef("u1", "v1"), IdentityRef("u2", "v2"), IdentityRef("u2", "v2")).inOrder()

        val row = post.hydratingIdentities(known::get)

        assertThat(row.people.map { it.displayName }).containsExactly("Awa", "Bob", "Bob").inOrder()
        assertThat(row.author?.avatar).isEqualTo("https://a/1.jpg")
        assertThat(row.author?.isOnline).isTrue()
        assertThat(row.author?.avatarRing?.origin).isEqualTo("official")
        assertThat(row.author?.avatarRing?.contract).isEqualTo("aurora.json")
        assertThat(row.repostOf?.author?.profileDecor).isNull()
        assertThat(row.people.mapNotNull { it.identityRef }).isEmpty()
    }

    @Test
    fun `l'auteur complete apprend au cache exactement ce qu'il en a recu`() {
        val row = post.hydratingIdentities(known::get)

        assertThat(row.people.mapNotNull { it.servedIdentity }).containsExactly(awa, bob, bob).inOrder()
        assertThat(post.people.mapNotNull { it.servedIdentity }).isEmpty()
    }

    @Test
    fun `un auteur servi sans version n'apprend rien`() {
        val older = decode(ApiPost.serializer(), """{"id":"po1","author":{"id":"u1","username":"awa","displayName":"Awa"}}""")

        assertThat(older.people.mapNotNull { it.servedIdentity }).isEmpty()
        assertThat(older.hydratingIdentities(known::get)).isEqualTo(older)
    }

    @Test
    fun `un commentaire complete les auteurs des reponses servies avec lui`() {
        val comment = decode(
            ApiPostComment.serializer(),
            """{"id":"c1","content":"bravo","author":{"id":"u1","identityVersion":"v1"},
                "repliesPreview":{"items":[{"id":"r1","content":"merci","author":{"id":"u2","identityVersion":"v2"}}],"hasMore":false}}""",
        )

        val row = comment.hydratingIdentities(known::get)

        assertThat(row.author?.displayName).isEqualTo("Awa")
        assertThat(row.repliesPreview?.items?.single()?.author?.displayName).isEqualTo("Bob")
        assertThat(row.repliesPreview?.hasMore).isFalse()
    }

    @Test
    fun `une personne inconnue reste reduite, celle a cote d'elle se complete`() {
        val row = post.hydratingIdentities { if (it == "u1") awa else null }

        assertThat(row.people.mapNotNull { it.identityRef }.distinct()).containsExactly(IdentityRef("u2", "v2"))
        assertThat(row.author?.displayName).isEqualTo("Awa")
    }
}
