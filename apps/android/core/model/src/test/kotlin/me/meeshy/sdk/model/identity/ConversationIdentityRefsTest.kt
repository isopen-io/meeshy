package me.meeshy.sdk.model.identity

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.PackOrigin
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.hydratingIdentities
import me.meeshy.sdk.model.identityRefs
import me.meeshy.sdk.model.servedIdentities
import org.junit.Test

class ConversationIdentityRefsTest {

    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }

    private val gold = ServedProfileDecorItem(pack = "rings", item = "gold", origin = PackOrigin.BUILTIN)

    private fun decode(participants: String) =
        json.decodeFromString(ApiConversation.serializer(), """{"id":"c1","type":"group","participants":[$participants]}""")

    private val reduced = decode(
        """{"id":"p1","userId":"u1","role":"member","user":{"id":"u1","identityVersion":"v1","isOnline":false}},
           {"id":"p2","userId":"u2","displayName":"Surnom","user":{"id":"u2","identityVersion":"v2"}}""",
    )

    private val full = decode(
        """{"id":"p1","userId":"u1","displayName":"Ada","avatar":"https://a/1.jpg",
            "profileDecor":{"avatarRing":{"pack":"rings","item":"gold","origin":"builtin"}},
            "user":{"id":"u1","username":"ada","displayName":"Ada","avatar":"https://a/1.jpg","identityVersion":"v1"}}""",
    )

    private val ada = KnownPerson.of(id = "u1", name = "Ada", username = "ada", avatarUrl = "https://a/1.jpg", ring = gold, identityVersion = "v1")
    private val bob = KnownPerson.of(id = "u2", name = "Bob", username = "bob", avatarUrl = "https://a/2.jpg", ring = null, identityVersion = "v2")

    @Test
    fun `une ligne reduite nomme ses personnes par identifiant et version, une fois chacune`() {
        assertThat(reduced.identityRefs).containsExactly(IdentityRef("u1", "v1"), IdentityRef("u2", "v2")).inOrder()
    }

    @Test
    fun `une ligne servie entiere ne nomme aucune personne reduite`() {
        assertThat(full.identityRefs).isEmpty()
    }

    @Test
    fun `une ligne servie entiere apprend l'identite du compte avec son contour et sa version`() {
        assertThat(full.servedIdentities).containsExactly(ada)
    }

    @Test
    fun `une ligne reduite n'apprend rien au cache`() {
        assertThat(reduced.servedIdentities).isEmpty()
    }

    @Test
    fun `la ligne reduite se complete depuis ce que le client sait, nom local garde`() {
        val known = mapOf("u1" to ada, "u2" to bob)

        val row = reduced.hydratingIdentities { known[it] }

        val (p1, p2) = row.participants
        assertThat(p1.displayName).isEqualTo("Ada")
        assertThat(p1.avatar).isEqualTo("https://a/1.jpg")
        assertThat(p1.username).isEqualTo("ada")
        assertThat(p1.profileDecor?.avatarRing).isEqualTo(gold)
        assertThat(p1.role).isEqualTo("member")
        assertThat(p2.displayName).isEqualTo("Surnom")
        assertThat(p2.avatar).isEqualTo("https://a/2.jpg")
        assertThat(row.identityRefs).isEmpty()
    }

    @Test
    fun `une personne inconnue reste reduite, jamais remplie de vide`() {
        val row = reduced.hydratingIdentities { if (it == "u1") ada else null }

        assertThat(row.identityRefs).containsExactly(IdentityRef("u2", "v2"))
        assertThat(row.participants[1].displayName).isEqualTo("Surnom")
    }

    @Test
    fun `une ligne completee fait l'aller-retour du cache Room sans redevenir reduite`() {
        val known = mapOf("u1" to ada, "u2" to bob)
        val row = reduced.hydratingIdentities { known[it] }

        val reread = json.decodeFromString(ApiConversation.serializer(), json.encodeToString(ApiConversation.serializer(), row))

        assertThat(reread.identityRefs).isEmpty()
        assertThat(reread.participants[0].displayName).isEqualTo("Ada")
        assertThat(reread.participants[0].profileDecor?.avatarRing).isEqualTo(gold)
    }
}
