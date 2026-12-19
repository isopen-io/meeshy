package me.meeshy.sdk.model.profile

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import me.meeshy.sdk.model.relation.RelationLevel
import org.junit.Test

class UserInCommonTest {

    private fun wire(json: String): InCommonWire = InCommonWire(parts = Json.parseToJsonElement(json).jsonObject)

    private fun parse(parts: String): UserInCommon = UserInCommonParser.parse("u2", wire(parts))

    @Test
    fun `une partie ouverte porte son nombre et sa liste`() {
        val served = parse(
            """{"communities":{"state":"open","circle":"COMMUNITY","total":7,"items":[
              {"id":"c1","identifier":"mehndi","name":"Mehndi","avatar":null,"isPrivate":false,"memberCount":42}]}}""",
        )

        val communities = checkNotNull(served.communities)
        assertThat(communities.access).isEqualTo(InCommonAccess.Open)
        assertThat(communities.shownTotal).isEqualTo(7)
        assertThat(communities.shownItems.map { it.name }).containsExactly("Mehndi")
        assertThat(communities.shownItems.single().memberCount).isEqualTo(42)
    }

    @Test
    fun `une partie verrouillee ne garde ni nombre ni liste meme si le fil en portait`() {
        val served = parse(
            """{"friends":{"state":"locked","circle":"FRIEND","total":9,"items":[{"id":"f1","username":"ada"}]}}""",
        )

        val friends = checkNotNull(served.friends)
        assertThat(friends.access).isEqualTo(InCommonAccess.Locked(RelationLevel.FRIEND))
        assertThat(friends.shownTotal).isNull()
        assertThat(friends.shownItems).isEmpty()
    }

    @Test
    fun `un etat inconnu se lit verrouille et un cercle inconnu se lit public`() {
        val served = parse("""{"friends":{"state":"maybe","circle":"GALAXY"}}""")

        assertThat(checkNotNull(served.friends).access).isEqualTo(InCommonAccess.Locked(RelationLevel.PUBLIC))
    }

    @Test
    fun `une partie absente reste absente`() {
        val served = parse("""{"communities":{"state":"open","total":0,"items":[]}}""")

        assertThat(served.friends).isNull()
        assertThat(served.media).isNull()
    }

    @Test
    fun `une rangee illisible est ecartee et les autres sont gardees`() {
        val served = parse(
            """{"communities":{"state":"open","total":3,"items":[
              {"id":"c1","name":"Un"},{"name":"sans identifiant"},{"id":"c3","name":"Trois"}]}}""",
        )

        assertThat(checkNotNull(served.communities).shownItems.map { it.id }).containsExactly("c1", "c3").inOrder()
    }

    @Test
    fun `une partie mal formee n'emporte pas les autres`() {
        val served = parse("""{"communities":"boom","friends":{"state":"open","total":1,"items":[{"id":"f1","username":"ada"}]}}""")

        assertThat(served.communities).isNull()
        assertThat(checkNotNull(served.friends).shownItems.map { it.username }).containsExactly("ada")
    }

    @Test
    fun `sans total servi le nombre est celui de la liste`() {
        val served = parse("""{"friends":{"state":"open","items":[{"id":"f1","username":"ada"},{"id":"f2","username":"bo"}]}}""")

        assertThat(checkNotNull(served.friends).shownTotal).isEqualTo(2)
    }

    @Test
    fun `le cercle d'un ami est celui que le lecteur lui accorde`() {
        val served = parse("""{"friends":{"state":"open","total":1,"items":[{"id":"f1","username":"ada","displayName":"Ada L.","circle":"CLOSE"}]}}""")

        val friend = checkNotNull(served.friends).shownItems.single()
        assertThat(friend.circle).isEqualTo(RelationLevel.CLOSE)
        assertThat(friend.shownName).isEqualTo("Ada L.")
    }

    @Test
    fun `un ami sans nom affiche son identifiant`() {
        val served = parse("""{"friends":{"state":"open","total":1,"items":[{"id":"f1","username":"ada","displayName":"  "}]}}""")

        assertThat(checkNotNull(served.friends).shownItems.single().shownName).isEqualTo("ada")
    }

    @Test
    fun `les medias comptent par type connu et ignorent un type inconnu`() {
        val served = parse(
            """{"media":{"state":"open","counts":{"image":4,"video":1,"hologram":9},"items":[
              {"id":"m1","kind":"image","fileUrl":"/a.jpg","thumbnailUrl":"/a.t.jpg","conversationId":"g1"},
              {"id":"m2","kind":"hologram","fileUrl":"/b"}]}}""",
        )

        val media = checkNotNull(served.media)
        assertThat(media.countsByKind).containsExactly(InCommonMediaKind.IMAGE, 4, InCommonMediaKind.VIDEO, 1)
        assertThat(media.shownTotal).isEqualTo(5)
        assertThat(media.shownItems.map { it.id }).containsExactly("m1")
    }

    @Test
    fun `des medias verrouilles ne comptent rien`() {
        val served = parse("""{"media":{"state":"locked","circle":"ACQUAINTANCE","counts":{"image":4}}}""")

        val media = checkNotNull(served.media)
        assertThat(media.access).isEqualTo(InCommonAccess.Locked(RelationLevel.ACQUAINTANCE))
        assertThat(media.countsByKind).isEmpty()
        assertThat(media.shownTotal).isNull()
    }

    @Test
    fun `une charge sans parties rend une fiche sans rien`() {
        val served = UserInCommonParser.parse("u2", InCommonWire(parts = null))

        assertThat(served).isEqualTo(UserInCommon(id = "u2"))
    }

    @Test
    fun `l'objet vide n'est pas une partie`() {
        val served = UserInCommonParser.parse("u2", InCommonWire(parts = JsonObject(emptyMap())))

        assertThat(served.communities).isNull()
    }
}
