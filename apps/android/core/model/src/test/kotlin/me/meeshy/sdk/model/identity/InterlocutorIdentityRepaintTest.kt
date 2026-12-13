package me.meeshy.sdk.model.identity

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ConversationMergeRules
import me.meeshy.sdk.model.PackOrigin
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.displayedAvatarRing
import org.junit.Test

/**
 * `user:identity-updated` (#23312) : ce que l'identité SERVIE d'un pair change dans une ligne DÉJÀ en cache.
 * Le contour en est le champ critique — il n'arrive par aucun autre événement.
 */
class InterlocutorIdentityRepaintTest {

    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    private val reader = "65f0c0ffee000000000000aa"
    private val peer = "65f0c0ffee000000000000bb"
    private val ring = ServedProfileDecorItem(pack = "cadres-illustres", item = "cercle-runique", origin = PackOrigin.OFFICIAL)
    private val banner = ServedProfileDecorItem(pack = "bannieres", item = "aurore", origin = PackOrigin.OFFICIAL)

    private fun direct(decor: String? = null): ApiConversation = json.decodeFromString(
        ApiConversation.serializer(),
        """{"id":"conv-1","type":"direct","participants":[
            {"id":"p-reader","userId":"$reader","username":"talkieun"},
            {"id":"p-peer","userId":"$peer","username":"talkiedeux","displayName":"Talkie Deux"${decor ?: ""},
             "user":{"id":"$peer","username":"talkiedeux","displayName":"Talkie Deux","identityVersion":"v1"}}
        ]}""",
    )

    private fun served(version: String?, worn: ServedProfileDecorItem?) = KnownPerson.of(
        id = peer,
        name = "Talkie Deux",
        username = "talkiedeux",
        avatarUrl = null,
        ring = worn,
        identityVersion = version,
    )

    @Test
    fun `equipe un contour sur une ligne qui n en portait aucun`() {
        val repainted = ConversationMergeRules.identityUpdated(direct(), served("v2", ring))

        assertThat(repainted).isNotNull()
        assertThat(repainted!!.displayedAvatarRing(reader)).isEqualTo(ring)
        assertThat(repainted.participants.first { it.userId == peer }.user?.identityVersion).isEqualTo("v2")
    }

    @Test
    fun `retire un contour que la nouvelle identite ne porte plus`() {
        val worn = direct(""","profileDecor":{"avatarRing":{"pack":"cadres-illustres","item":"cercle-runique","origin":"official"}}""")
        assertThat(worn.displayedAvatarRing(reader)).isEqualTo(ring)

        val repainted = ConversationMergeRules.identityUpdated(worn, served("v2", null))

        assertThat(repainted).isNotNull()
        assertThat(repainted!!.displayedAvatarRing(reader)).isNull()
    }

    @Test
    fun `garde la banniere du decor, que l identite ne porte pas`() {
        val worn = direct(""","profileDecor":{"banner":{"pack":"bannieres","item":"aurore","origin":"official"}}""")

        val repainted = ConversationMergeRules.identityUpdated(worn, served("v2", ring))

        val decor = repainted!!.participants.first { it.userId == peer }.profileDecor
        assertThat(decor?.avatarRing).isEqualTo(ring)
        assertThat(decor?.banner).isEqualTo(banner)
    }

    @Test
    fun `ne repeint RIEN sans version servie`() {
        assertThat(ConversationMergeRules.identityUpdated(direct(), served(null, ring))).isNull()
    }

    @Test
    fun `ne repeint RIEN quand aucun participant ne designe la personne`() {
        val others = json.decodeFromString(
            ApiConversation.serializer(),
            """{"id":"conv-2","type":"direct","participants":[{"id":"p-x","userId":"$reader","username":"talkieun"}]}""",
        )

        assertThat(ConversationMergeRules.identityUpdated(others, served("v2", ring))).isNull()
    }

    @Test
    fun `ne reecrit RIEN quand l identite servie est celle que la ligne porte deja`() {
        val worn = direct(""","profileDecor":{"avatarRing":{"pack":"cadres-illustres","item":"cercle-runique","origin":"official"}}""")
        val already = worn.copy(
            participants = worn.participants.map { p ->
                if (p.userId == peer) p.copy(user = p.user?.copy(identityVersion = "v2")) else p
            },
        )

        assertThat(ConversationMergeRules.identityUpdated(already, served("v2", ring))).isNull()
    }

    @Test
    fun `la charge ne rend une reference que lorsqu elle nomme les deux champs entiers`() {
        assertThat(UserIdentityUpdatedEvent(peer, "v2").ref).isEqualTo(IdentityRef(peer, "v2"))
        assertThat(UserIdentityUpdatedEvent("", "v2").ref).isNull()
        assertThat(UserIdentityUpdatedEvent(peer, "").ref).isNull()
    }

    @Test
    fun `la charge se decode telle que la passerelle l emet`() {
        val decoded = json.decodeFromString(
            UserIdentityUpdatedEvent.serializer(),
            """{"userId":"$peer","identityVersion":"9a7683f5615e0ce5"}""",
        )

        assertThat(decoded.ref).isEqualTo(IdentityRef(peer, "9a7683f5615e0ce5"))
    }
}
