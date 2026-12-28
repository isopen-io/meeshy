package me.meeshy.sdk.model.identity

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.PackOrigin
import me.meeshy.sdk.model.ServedProfileDecorItem
import org.junit.Test

class KnownPeopleTableTest {

    private val gold = ServedProfileDecorItem(pack = "rings", item = "gold", origin = PackOrigin.BUILTIN)
    private val blue = ServedProfileDecorItem(pack = "rings", item = "blue", origin = PackOrigin.OFFICIAL, contract = "abc.json")

    private fun person(
        id: String = "u1",
        name: String? = "Ada",
        avatar: String? = "https://a/1.jpg",
        ring: ServedProfileDecorItem? = null,
        version: String? = null,
    ) = KnownPerson.of(id = id, name = name, username = "ada", avatarUrl = avatar, ring = ring, identityVersion = version)

    @Test
    fun `une personne vue se relit par son identifiant, contour compris`() {
        val table = KnownPeopleTable.empty().remembering(listOf(person(ring = gold)))

        assertThat(table.person("u1")?.name).isEqualTo("Ada")
        assertThat(table.person("u1")?.ring).isEqualTo(gold)
    }

    @Test
    fun `une observation sans version n'efface jamais ce qu'on connaissait`() {
        val table = KnownPeopleTable.empty()
            .remembering(listOf(person(ring = gold, version = "v1")))
            .remembering(listOf(person(name = null, avatar = null, ring = null, version = null)))

        val known = table.person("u1")
        assertThat(known?.name).isEqualTo("Ada")
        assertThat(known?.avatarUrl).isEqualTo("https://a/1.jpg")
        assertThat(known?.ring).isEqualTo(gold)
        assertThat(known?.identityVersion).isEqualTo("v1")
    }

    @Test
    fun `une version differente remplace l'entree entiere, contour retire compris`() {
        val table = KnownPeopleTable.empty()
            .remembering(listOf(person(ring = gold, version = "v1")))
            .remembering(listOf(person(name = "Ada L.", avatar = null, ring = null, version = "v2")))

        val known = table.person("u1")
        assertThat(known?.name).isEqualTo("Ada L.")
        assertThat(known?.avatarUrl).isNull()
        assertThat(known?.ring).isNull()
        assertThat(known?.identityVersion).isEqualTo("v2")
    }

    @Test
    fun `une identite versionnee remplace entiere une entree gardee sans version, photo et contour retires compris`() {
        val table = KnownPeopleTable.empty()
            .remembering(listOf(person(ring = gold, version = null)))
            .remembering(listOf(person(avatar = null, ring = null, version = "v2")))

        assertThat(table.person("u1")).isEqualTo(person(avatar = null, ring = null, version = "v2"))
    }

    @Test
    fun `au debordement la table redescend d'un dixieme sous sa capacite en gardant les plus recentes`() {
        val table = (1..11).fold(KnownPeopleTable.empty(capacity = 10)) { t, i -> t.remembering(listOf(person(id = "u$i"))) }

        assertThat(table.size).isEqualTo(9)
        assertThat(table.person("u1")).isNull()
        assertThat(table.person("u2")).isNull()
        assertThat(table.person("u11")).isNotNull()
    }

    @Test
    fun `une personne relue la remonte en tete pour l'eviction`() {
        val table = (1..10).fold(KnownPeopleTable.empty(capacity = 10)) { t, i -> t.remembering(listOf(person(id = "u$i"))) }
            .remembering(listOf(person(id = "u1")))
            .remembering(listOf(person(id = "u11")))

        assertThat(table.person("u1")).isNotNull()
        assertThat(table.person("u2")).isNull()
    }

    @Test
    fun `ce qui est lu du disque passe apres ce qui a deja ete appris`() {
        val table = KnownPeopleTable.empty()
            .remembering(listOf(person(name = "Recente", version = "v2")))
            .restoring(listOf(person(name = "Ancienne", version = "v1"), person(id = "u2")))

        assertThat(table.person("u1")?.name).isEqualTo("Recente")
        assertThat(table.person("u2")).isNotNull()
        assertThat(table.snapshot.map { it.id }).containsExactly("u2", "u1").inOrder()
    }

    @Test
    fun `seules les identites inconnues, sans version ou d'une autre version sont a demander, une fois chacune`() {
        val table = KnownPeopleTable.empty().remembering(
            listOf(person(id = "same", version = "v1"), person(id = "other", version = "v1"), person(id = "noversion")),
        )

        val needed = table.idsNeedingIdentity(
            listOf(
                IdentityRef("same", "v1"),
                IdentityRef("other", "v2"),
                IdentityRef("noversion", "v1"),
                IdentityRef("unknown", "v1"),
                IdentityRef("unknown", "v1"),
                IdentityRef("", "v1"),
            ),
        )

        assertThat(needed).containsExactly("other", "noversion", "unknown").inOrder()
    }

    @Test
    fun `une identifiant vide n'entre jamais dans la table`() {
        assertThat(KnownPeopleTable.empty().remembering(listOf(person(id = ""))).size).isEqualTo(0)
    }

    @Test
    fun `une personne connue fait l'aller-retour JSON avec son contour`() {
        val json = Json { ignoreUnknownKeys = true }
        val stored = listOf(person(ring = blue, version = "v9"))

        val decoded = json.decodeFromString(
            ListSerializer(KnownPerson.serializer()),
            json.encodeToString(ListSerializer(KnownPerson.serializer()), stored),
        )

        assertThat(decoded).isEqualTo(stored)
        assertThat(decoded.single().ring).isEqualTo(blue)
    }

    @Test
    fun `une identite servie par la route est complete, donc un contour absent est retire`() {
        val json = Json { ignoreUnknownKeys = true; explicitNulls = false }
        val payload = json.decodeFromString(
            PersonIdentitiesPayload.serializer(),
            """{"people":[{"id":"u1","username":"ada","displayName":"Ada","avatar":null,
               "profileDecor":{"avatarRing":{"pack":"rings","item":"gold","origin":"builtin"}},"identityVersion":"v3"},
               {"id":"u2","username":"bob","displayName":null,"avatar":null,"identityVersion":"v4"}]}""",
        )

        val people = payload.people.map { it.knownPerson }
        assertThat(people[0]).isEqualTo(person(avatar = null, ring = gold, version = "v3"))
        assertThat(people[1].ring).isNull()
        assertThat(people[1].username).isEqualTo("bob")
    }
}
