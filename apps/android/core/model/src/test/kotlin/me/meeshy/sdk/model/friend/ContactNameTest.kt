package me.meeshy.sdk.model.friend

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.ContactNameResult
import me.meeshy.sdk.model.FriendRequest
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.MeeshyUser
import org.junit.Test

/**
 * Le nom personnel d'un contact (#21419) : ce que le lecteur appelle cette personne. Il
 * s'affiche à la place du nom de profil tant qu'il n'est pas vide, et le corps qui le vide
 * porte `"name": null` EN TOUTES LETTRES, bien que le `Json` du projet omette les `null`.
 */
class ContactNameTest {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        explicitNulls = false
        coerceInputValues = true
    }

    private fun friend(contactName: String? = null, displayName: String? = "Alice Cooper", username: String = "alice") =
        FriendRequestUser(id = "u1", username = username, displayName = displayName, contactName = contactName)

    private fun decode(senderExtra: String): FriendRequest = json.decodeFromString(
        """{"id":"r1","senderId":"u1","receiverId":"me","status":"accepted",
            "sender":{"id":"u1","username":"alice","displayName":"Alice Cooper"$senderExtra}}""",
    )

    @Test
    fun `a served contact name rides with the person`() {
        assertThat(decode(""","contactName":"Maman"""").sender!!.contactName).isEqualTo("Maman")
    }

    @Test
    fun `no contact name served is no contact name`() {
        assertThat(decode("").sender!!.contactName).isNull()
        assertThat(decode(""","contactName":null""").sender!!.contactName).isNull()
    }

    @Test
    fun `a contact name survives the cache round trip, and its absence too`() {
        val named = decode(""","contactName":"Maman"""")
        val plain = decode("")

        assertThat(json.decodeFromString<FriendRequest>(json.encodeToString(named))).isEqualTo(named)
        assertThat(json.decodeFromString<FriendRequest>(json.encodeToString(plain))).isEqualTo(plain)
    }

    @Test
    fun `the contact name is shown instead of the profile name`() {
        assertThat(friend(contactName = "Maman").resolvedName).isEqualTo("Maman")
    }

    @Test
    fun `the contact name is shown trimmed`() {
        assertThat(friend(contactName = "  Maman  ").resolvedName).isEqualTo("Maman")
    }

    @Test
    fun `an absent, empty or blank contact name falls back to the profile name`() {
        assertThat(friend(contactName = null).resolvedName).isEqualTo("Alice Cooper")
        assertThat(friend(contactName = "").resolvedName).isEqualTo("Alice Cooper")
        assertThat(friend(contactName = "   ").resolvedName).isEqualTo("Alice Cooper")
    }

    @Test
    fun `without a contact name nor a display name the username is shown`() {
        assertThat(friend(contactName = " ", displayName = null).resolvedName).isEqualTo("alice")
    }

    @Test
    fun `the profile name never reads the contact name`() {
        assertThat(friend(contactName = "Maman").profileName).isEqualTo("Alice Cooper")
        assertThat(friend(contactName = "Maman", displayName = " ").profileName).isEqualTo("alice")
    }

    @Test
    fun `a typed name is trimmed, and nothing typed is no name`() {
        assertThat(ContactName.normalized("  Maman ")).isEqualTo("Maman")
        assertThat(ContactName.normalized("")).isNull()
        assertThat(ContactName.normalized("   ")).isNull()
        assertThat(ContactName.normalized(null)).isNull()
    }

    @Test
    fun `a typed name never exceeds what the gateway accepts`() {
        val long = "a".repeat(ContactName.MAX_LENGTH + 20)

        assertThat(ContactName.normalized(long)).hasLength(ContactName.MAX_LENGTH)
        assertThat(ContactName.MAX_LENGTH).isEqualTo(80)
    }

    @Test
    fun `changing the name sends the name`() {
        assertThat(json.encodeToString(JsonObject.serializer(), ContactName.body("Maman"))).isEqualTo("""{"name":"Maman"}""")
        assertThat(json.encodeToString(JsonObject.serializer(), ContactName.body("  X "))).isEqualTo("""{"name":"X"}""")
    }

    @Test
    fun `clearing the name sends an explicit null although the project Json omits nulls`() {
        assertThat(json.encodeToString(JsonObject.serializer(), ContactName.body(null))).isEqualTo("""{"name":null}""")
        assertThat(json.encodeToString(JsonObject.serializer(), ContactName.body("   "))).isEqualTo("""{"name":null}""")
    }

    @Test
    fun `renaming a friend changes only the contact name`() {
        val before = friend()

        assertThat(before.withContactName(" Maman ")).isEqualTo(before.copy(contactName = "Maman"))
        assertThat(before.copy(contactName = "Maman").withContactName("")).isEqualTo(before)
    }

    @Test
    fun `the answer of the gateway decodes with a name and with a cleared name`() {
        assertThat(json.decodeFromString<ContactNameResult>("""{"userId":"u1","contactName":"Maman"}"""))
            .isEqualTo(ContactNameResult(userId = "u1", contactName = "Maman"))
        assertThat(json.decodeFromString<ContactNameResult>("""{"userId":"u1","contactName":null}""").contactName).isNull()
        assertThat(json.decodeFromString<ContactNameResult>("""{}""")).isEqualTo(ContactNameResult())
    }

    @Test
    fun `the search finds a renamed friend by the contact name and by the profile name`() {
        val friends = listOf(friend(contactName = "Maman"))

        assertThat(ContactList.visible(friends, ContactFilter.All, "mam")).hasSize(1)
        assertThat(ContactList.visible(friends, ContactFilter.All, "cooper")).hasSize(1)
        assertThat(ContactList.visible(friends, ContactFilter.All, "alice")).hasSize(1)
        assertThat(ContactList.visible(friends, ContactFilter.All, "zoe")).isEmpty()
    }

    @Test
    fun `validating the dialogue writes only when the name really changes`() {
        assertThat(ContactName.changes(current = null, input = "")).isFalse()
        assertThat(ContactName.changes(current = null, input = "   ")).isFalse()
        assertThat(ContactName.changes(current = "Maman", input = " Maman ")).isFalse()
        assertThat(ContactName.changes(current = null, input = "Maman")).isTrue()
        assertThat(ContactName.changes(current = "Maman", input = "Mamie")).isTrue()
        assertThat(ContactName.changes(current = "Maman", input = "")).isTrue()
        assertThat(ContactName.changes(current = "Maman", input = null)).isTrue()
    }

    @Test
    fun `a profile card is titled by the contact name, else by the profile name`() {
        val alice = MeeshyUser(id = "u1", username = "alice", displayName = "Alice Cooper")

        assertThat(alice.copy(contactName = " Maman ").resolvedName).isEqualTo("Maman")
        assertThat(alice.resolvedName).isEqualTo("Alice Cooper")
        assertThat(alice.copy(contactName = "  ").resolvedName).isEqualTo("Alice Cooper")
        assertThat(alice.copy(contactName = "Maman").effectiveDisplayName).isEqualTo("Alice Cooper")
    }

    @Test
    fun `renaming a profile card changes only the contact name`() {
        val alice = MeeshyUser(id = "u1", username = "alice", displayName = "Alice Cooper", bio = "hi")

        assertThat(alice.withContactName(" Maman ")).isEqualTo(alice.copy(contactName = "Maman"))
        assertThat(alice.copy(contactName = "Maman").withContactName("")).isEqualTo(alice)
    }
}
