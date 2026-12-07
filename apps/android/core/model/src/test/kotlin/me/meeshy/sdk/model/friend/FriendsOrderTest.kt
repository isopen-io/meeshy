package me.meeshy.sdk.model.friend

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import java.util.Locale
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.game.GloryRank
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.relation.RelationLevel
import org.junit.Test

/**
 * Le classement de mes amis (vue Amis v3, L1–L5, #22741) : chaque tri dans son sens naturel et retourné, l'ami sans la
 * donnée du tri après les autres, le départage par le nom, le menu qui ne montre que les tris servis, le choix gardé,
 * les en-têtes par tri. La loi est rejouée sur les vecteurs partagés des trois plateformes
 * (`packages/shared/design/friends/friends-order-vectors.json`, écrits par `packages/shared/utils/friends-order.ts`).
 */
class FriendsOrderTest {

    private val french = Locale.FRENCH

    private data class Friend(val id: String, val facts: FriendsOrderFacts)

    private fun friend(id: String, name: String, shape: FriendsOrderFacts.() -> FriendsOrderFacts = { this }) =
        Friend(id, FriendsOrderFacts(name = name).shape())

    private fun order(friends: List<Friend>, key: FriendsOrderKey, reversed: Boolean = false): List<String> =
        FriendsOrder.ordered(friends, FriendsOrderChoice(key, reversed), french) { it.facts }.map { it.id }

    // region Alphabet

    @Test
    fun `l'alphabet est le tri par defaut, accents et casse replies`() {
        assertThat(FriendsOrderChoice.Standard).isEqualTo(FriendsOrderChoice(FriendsOrderKey.ALPHABET, reversed = false))
        val friends = listOf(friend("z", "Zoé"), friend("e", "Élodie"), friend("m", "emma"), friend("b", "Bob"))
        assertThat(order(friends, FriendsOrderKey.ALPHABET)).containsExactly("b", "e", "m", "z").inOrder()
    }

    @Test
    fun `l'alphabet lit les nombres comme des nombres`() {
        val friends = listOf(friend("ten", "Jean 10"), friend("two", "Jean 2"))
        assertThat(order(friends, FriendsOrderKey.ALPHABET)).containsExactly("two", "ten").inOrder()
    }

    @Test
    fun `ce qui ne commence pas par une lettre latine passe en dernier, dans les deux sens`() {
        val friends = listOf(friend("digit", "007"), friend("a", "Alice"), friend("z", "Zoé"))
        assertThat(order(friends, FriendsOrderKey.ALPHABET)).containsExactly("a", "z", "digit").inOrder()
        assertThat(order(friends, FriendsOrderKey.ALPHABET, reversed = true)).containsExactly("z", "a", "digit").inOrder()
    }

    @Test
    fun `deux homonymes gardent l'ordre servi, dans les deux sens`() {
        val friends = listOf(friend("first", "Bob"), friend("second", "Bob"), friend("a", "Alice"))
        assertThat(order(friends, FriendsOrderKey.ALPHABET)).containsExactly("a", "first", "second").inOrder()
        assertThat(order(friends, FriendsOrderKey.ALPHABET, reversed = true)).containsExactly("first", "second", "a").inOrder()
    }

    // endregion

    // region Série

    @Test
    fun `la serie la plus longue d'abord, puis le nom, puis ceux qui n'en ont pas`() {
        val friends = listOf(
            friend("none", "Alice"),
            friend("five-z", "Zoé") { copy(streakDays = 5) },
            friend("thirty", "Marc") { copy(streakDays = 30) },
            friend("five-b", "Bob") { copy(streakDays = 5) },
            friend("zero", "Carl") { copy(streakDays = 0) },
        )
        assertThat(order(friends, FriendsOrderKey.STREAK)).containsExactly("thirty", "five-b", "five-z", "none", "zero").inOrder()
    }

    @Test
    fun `inversee, la serie garde en dernier ceux qui n'en ont pas, et le departage par le nom`() {
        val friends = listOf(
            friend("none", "Alice"),
            friend("five-z", "Zoé") { copy(streakDays = 5) },
            friend("thirty", "Marc") { copy(streakDays = 30) },
            friend("five-b", "Bob") { copy(streakDays = 5) },
        )
        assertThat(order(friends, FriendsOrderKey.STREAK, reversed = true)).containsExactly("five-b", "five-z", "thirty", "none").inOrder()
    }

    // endregion

    // region Cercle

    @Test
    fun `le cercle le plus proche d'abord - Sang, Proche, Ami, Connaissance - puis ceux qui n'en ont pas`() {
        val friends = listOf(
            friend("public", "Paul") { copy(circle = RelationLevel.PUBLIC) },
            friend("friend", "Fanny") { copy(circle = RelationLevel.FRIEND) },
            friend("blood", "Bob") { copy(circle = RelationLevel.BLOOD) },
            friend("none", "Alice"),
            friend("acquaintance", "Carl") { copy(circle = RelationLevel.ACQUAINTANCE) },
            friend("close", "Dina") { copy(circle = RelationLevel.CLOSE) },
        )
        assertThat(order(friends, FriendsOrderKey.CIRCLE))
            .containsExactly("blood", "close", "friend", "acquaintance", "none", "public").inOrder()
        assertThat(order(friends, FriendsOrderKey.CIRCLE, reversed = true))
            .containsExactly("acquaintance", "friend", "close", "blood", "none", "public").inOrder()
    }

    @Test
    fun `sous le cercle, un en-tete par niveau, et aucun pour qui n'a pas de cercle`() {
        val friends = listOf(
            friend("blood", "Bob") { copy(circle = RelationLevel.BLOOD) },
            friend("close", "Dina") { copy(circle = RelationLevel.CLOSE) },
            friend("close-2", "Eve") { copy(circle = RelationLevel.CLOSE) },
            friend("none", "Alice"),
        )
        val groups = FriendsOrder.groups(friends, FriendsOrderKey.CIRCLE) { it.facts }
        assertThat(groups.map { it.header }).containsExactly(
            FriendsOrderHeader.Circle(RelationLevel.BLOOD),
            FriendsOrderHeader.Circle(RelationLevel.CLOSE),
            null,
        ).inOrder()
        assertThat(groups.map { group -> group.items.map { it.id } })
            .containsExactly(listOf("blood"), listOf("close", "close-2"), listOf("none")).inOrder()
    }

    // endregion

    // region Activité récente

    @Test
    fun `en ligne d'abord, puis la derniere activite la plus recente, puis ceux dont rien n'est servi`() {
        val friends = listOf(
            friend("unknown", "Alice"),
            friend("old", "Bob") { copy(lastActiveAtMillis = 1_000L) },
            friend("online-z", "Zoé") { copy(online = true) },
            friend("recent", "Carl") { copy(lastActiveAtMillis = 9_000L) },
            friend("online-a", "Abel") { copy(online = true, lastActiveAtMillis = 5L) },
        )
        assertThat(order(friends, FriendsOrderKey.ACTIVITY)).containsExactly("online-a", "online-z", "recent", "old", "unknown").inOrder()
        assertThat(order(friends, FriendsOrderKey.ACTIVITY, reversed = true))
            .containsExactly("old", "recent", "online-a", "online-z", "unknown").inOrder()
    }

    // endregion

    // region Menu, choix gardé, en-têtes

    @Test
    fun `un tri dont la donnee n'est servie pour aucun ami ne parait pas au menu`() {
        val friends = listOf(
            friend("a", "Alice") { copy(streakDays = 3) },
            friend("b", "Bob") { copy(circle = RelationLevel.FRIEND) },
        )
        assertThat(FriendsOrder.available(friends) { it.facts })
            .containsExactly(FriendsOrderKey.ALPHABET, FriendsOrderKey.STREAK, FriendsOrderKey.CIRCLE).inOrder()
        assertThat(FriendsOrder.available(emptyList<Friend>()) { it.facts }).containsExactly(FriendsOrderKey.ALPHABET)
    }

    @Test
    fun `le choix garde tient tant que son tri parait au menu, sinon l'alphabet de A a Z`() {
        val menu = listOf(FriendsOrderKey.ALPHABET, FriendsOrderKey.STREAK)
        val kept = FriendsOrderChoice(FriendsOrderKey.STREAK, reversed = true)
        assertThat(FriendsOrder.resolve(kept, menu)).isEqualTo(kept)
        assertThat(FriendsOrder.resolve(FriendsOrderChoice(FriendsOrderKey.RANK, reversed = true), menu)).isEqualTo(FriendsOrderChoice.Standard)
        assertThat(FriendsOrder.resolve(null, menu)).isEqualTo(FriendsOrderChoice.Standard)
    }

    @Test
    fun `le choix lu sur l'appareil - une cle inconnue n'est rien, un sens illisible vaut le sens naturel`() {
        assertThat(FriendsOrderChoice.stored("circle", true)).isEqualTo(FriendsOrderChoice(FriendsOrderKey.CIRCLE, reversed = true))
        assertThat(FriendsOrderChoice.stored("circle", null)).isEqualTo(FriendsOrderChoice(FriendsOrderKey.CIRCLE, reversed = false))
        assertThat(FriendsOrderChoice.stored("karma", true)).isNull()
        assertThat(FriendsOrderChoice.stored(null, true)).isNull()
    }

    @Test
    fun `les lettres sous l'alphabet, les cercles sous le cercle, aucun en-tete ailleurs`() {
        assertThat(FriendsOrder.sections(FriendsOrderKey.ALPHABET)).isEqualTo(FriendsOrderSections.LETTERS)
        assertThat(FriendsOrder.sections(FriendsOrderKey.CIRCLE)).isEqualTo(FriendsOrderSections.CIRCLES)
        (FriendsOrderKey.entries - FriendsOrderKey.ALPHABET - FriendsOrderKey.CIRCLE).forEach { key ->
            assertWithMessage(key.wire).that(FriendsOrder.sections(key)).isEqualTo(FriendsOrderSections.NONE)
        }
    }

    // endregion

    // region Vecteurs partagés

    private val vectors: JsonObject by lazy { Json.parseToJsonElement(fixture()).jsonObject }

    private fun fixture(): String {
        var dir: File? = File(".").absoluteFile
        while (dir != null) {
            val candidate = File(dir, VECTORS)
            if (candidate.isFile) return candidate.readText()
            dir = dir.parentFile
        }
        throw AssertionError("Vecteurs partagés introuvables : $VECTORS")
    }

    private fun JsonObject.field(key: String): JsonElement? = this[key]?.takeUnless { it is JsonNull }

    private fun JsonObject.text(key: String): String? = (field(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

    private fun JsonObject.int(key: String): Int? = (field(key) as? JsonPrimitive)?.takeUnless { it.isString }?.intOrNull

    private fun JsonObject.flag(key: String): Boolean? = (field(key) as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull

    private fun JsonArray.texts(): List<String> = map { it.jsonPrimitive.content }

    private fun rankOf(wire: String): GloryRank? = runCatching { Json.decodeFromJsonElement(GloryRank.serializer(), JsonPrimitive(wire)) }.getOrNull()

    private fun vectorFriend(raw: JsonObject) = Friend(
        id = raw.text("id")!!,
        facts = FriendsOrderFacts(
            name = raw.text("name").orEmpty(),
            streakDays = raw.int("streakDays"),
            level = raw.int("level"),
            rank = raw.text("rank")?.let(::rankOf),
            division = raw.int("division"),
            glory = raw.int("glory"),
            friendsSinceMillis = isoToEpochMillisOrNull(raw.text("friendsSince")),
            circle = raw.text("circle")?.let { wire -> RelationLevel.entries.firstOrNull { it.wire == wire } },
            online = raw.flag("online") == true,
            lastActiveAtMillis = isoToEpochMillisOrNull(raw.text("lastActiveAt")),
        ),
    )

    @Test
    fun `la table des vecteurs partages est celle de la loi`() {
        assertThat(vectors.getValue("keys").jsonArray.texts()).isEqualTo(FriendsOrderKey.entries.map { it.wire })
        assertThat(vectors.text("defaultKey")).isEqualTo(FriendsOrderChoice.Standard.key.wire)
        assertThat(vectors.getValue("circles").jsonArray.texts()).isEqualTo(FriendsOrder.CIRCLES.map { it.wire })
        assertThat(vectors.getValue("ranks").jsonArray.texts().map(::rankOf)).isEqualTo(GloryRank.entries)
        assertThat(vectors.text("otherLetter")).isEqualTo(AlphabetIndex.OTHER)
    }

    @Test
    fun `chaque cas partage classe, groupe et offre comme la loi TypeScript`() {
        val cases = vectors.getValue("cases").jsonArray.map { it.jsonObject }
        assertThat(cases).isNotEmpty()
        cases.forEach { case ->
            val name = case.text("name")
            val key = FriendsOrderKey.of(case.text("key"))!!
            val friends = case.getValue("friends").jsonArray.map { vectorFriend(it.jsonObject) }
            val expected = case.getValue("expected").jsonObject
            val locale = Locale.forLanguageTag(case.text("locale")!!)
            val ordered = FriendsOrder.ordered(friends, FriendsOrderChoice(key, case.flag("reversed") == true), locale) { it.facts }

            assertWithMessage("$name — ordre").that(ordered.map { it.id }).isEqualTo(expected.getValue("order").jsonArray.texts())
            assertWithMessage("$name — en-têtes").that(FriendsOrder.sections(key).wire).isEqualTo(expected.text("sections"))
            assertWithMessage("$name — groupes")
                .that(FriendsOrder.groups(ordered, key) { it.facts }.map { group -> group.header?.wire to group.items.map { it.id } })
                .isEqualTo(
                    expected.getValue("groups").jsonArray.map { it.jsonObject }
                        .map { group -> group.text("header") to group.getValue("ids").jsonArray.texts() },
                )
            assertWithMessage("$name — menu").that(FriendsOrder.available(friends) { it.facts }.map { it.wire })
                .isEqualTo(expected.getValue("available").jsonArray.texts())
        }
    }

    @Test
    fun `chaque nom partage se range sous la meme lettre`() {
        val letters = vectors.getValue("letters").jsonArray.map { it.jsonObject }
        assertThat(letters).isNotEmpty()
        letters.forEach { entry ->
            val name = entry.text("name").orEmpty()
            assertWithMessage("« $name »").that(AlphabetIndex.letterOf(name)).isEqualTo(entry.text("letter"))
        }
    }

    @Test
    fun `chaque choix garde partage se resout comme la loi TypeScript`() {
        val choices = vectors.getValue("choices").jsonArray.map { it.jsonObject }
        assertThat(choices).isNotEmpty()
        choices.forEach { entry ->
            val stored = (entry.field("stored") as? JsonObject)?.let { FriendsOrderChoice.stored(it.text("key"), it.flag("reversed")) }
            val available = entry.getValue("available").jsonArray.texts().mapNotNull(FriendsOrderKey::of)
            val expected = entry.getValue("expected").jsonObject
            assertWithMessage(entry.text("name")).that(FriendsOrder.resolve(stored, available))
                .isEqualTo(FriendsOrderChoice(FriendsOrderKey.of(expected.text("key"))!!, expected.flag("reversed") == true))
        }
    }

    // endregion

    private companion object {
        const val VECTORS = "packages/shared/design/friends/friends-order-vectors.json"
    }

    @Test
    fun `les faits d'un ami viennent de sa ligne - nom affiche, cercle, presence affichee`() {
        val now = isoToEpochMillisOrNull("2026-12-07T10:00:00.000Z")!!
        val friend = FriendRequestUser(
            id = "u1",
            username = "lea",
            displayName = "Léa",
            isOnline = true,
            lastActiveAt = "2026-12-07T09:59:30.000Z",
            contactName = "Ma Léa",
        )

        val read = friend.orderFacts(FriendRowSignals(levels = mapOf("u1" to RelationLevel.CLOSE)), now)

        assertThat(read.name).isEqualTo("Ma Léa")
        assertThat(read.circle).isEqualTo(RelationLevel.CLOSE)
        assertThat(read.online).isTrue()
        assertThat(read.lastActiveAtMillis).isEqualTo(now - 30_000L)
        assertThat(read.streakDays).isNull()
        assertThat(read.level).isNull()
        assertThat(read.rank).isNull()
        assertThat(read.friendsSinceMillis).isNull()
    }

    @Test
    fun `un ami parti depuis une heure n'est plus en ligne, un ami sans presence servie n'a pas d'activite`() {
        val now = isoToEpochMillisOrNull("2026-12-07T10:00:00.000Z")!!
        val gone = FriendRequestUser(id = "u1", username = "noa", isOnline = false, lastActiveAt = "2026-12-07T09:00:00.000Z")
        val silent = FriendRequestUser(id = "u2", username = "zoe")

        assertThat(gone.orderFacts(FriendRowSignals.None, now).online).isFalse()
        assertThat(FriendsOrder.hasDatum(gone.orderFacts(FriendRowSignals.None, now), FriendsOrderKey.ACTIVITY)).isTrue()
        assertThat(FriendsOrder.hasDatum(silent.orderFacts(FriendRowSignals.None, now), FriendsOrderKey.ACTIVITY)).isFalse()
        assertThat(silent.orderFacts(FriendRowSignals.None, now).name).isEqualTo("zoe")
    }

    @Test
    fun `sans niveau, rang ni anciennete servis, leurs tris ne paraissent pas au menu`() {
        val now = isoToEpochMillisOrNull("2026-12-07T10:00:00.000Z")!!
        val friends = listOf(
            FriendRequestUser(id = "u1", username = "lea", isOnline = true, lastActiveAt = "2026-12-07T09:59:30.000Z"),
            FriendRequestUser(id = "u2", username = "noa"),
        )
        val signals = FriendRowSignals(levels = mapOf("u1" to RelationLevel.BLOOD))

        val offered = FriendsOrder.available(friends) { it.orderFacts(signals, now) }

        assertThat(offered).containsExactly(FriendsOrderKey.ALPHABET, FriendsOrderKey.CIRCLE, FriendsOrderKey.ACTIVITY).inOrder()
    }
}
