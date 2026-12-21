package me.meeshy.sdk.model.mention

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiParticipant
import org.junit.Test

class MentionContextTest {

    @Test
    fun `a direct conversation offers the interlocutor, a group its members`() {
        assertThat(MentionContext.conversation("c1", "direct", isMember = true)?.scope).isEqualTo(MentionableScope.INTERLOCUTOR)
        assertThat(MentionContext.conversation("c1", "group", isMember = true)?.scope).isEqualTo(MentionableScope.MEMBERS)
        assertThat(MentionContext.conversation("c1", "group", isMember = true)?.membersOnly).isTrue()
    }

    @Test
    fun `a public, global or broadcast conversation opens to the directory`() {
        listOf("public", "global", "broadcast").forEach { type ->
            assertThat(MentionContext.conversation("c1", type, isMember = true)?.scope).isEqualTo(MentionableScope.DIRECTORY)
            assertThat(MentionContext.conversation("c1", type, isMember = true)?.membersOnly).isFalse()
        }
    }

    @Test
    fun `an unknown conversation type has no scope and asks nothing (#14071)`() {
        listOf(null, "mystery", "channel").forEach { type ->
            val context = MentionContext.conversation("c1", type, isMember = true)
            assertThat(context?.scope).isNull()
            assertThat(context?.searchesRemotely).isFalse()
        }
    }

    @Test
    fun `a conversation context speaks the wire type conversation`() {
        val context = MentionContext.conversation("c1", "group", isMember = true)
        assertThat(context?.id).isEqualTo("c1")
        assertThat(context?.type?.wire).isEqualTo("conversation")
        assertThat(context?.searchesRemotely).isTrue()
    }

    @Test
    fun `a post context covers story, reel and mood ids and is never members-only`() {
        val context = MentionContext.post(" p1 ")
        assertThat(context?.id).isEqualTo("p1")
        assertThat(context?.type?.wire).isEqualTo("post")
        assertThat(context?.membersOnly).isFalse()
    }

    @Test
    fun `a reply into the author's DM offers the author alone and asks the network nothing (#14071)`() {
        val context = MentionContext.interlocutor(" author ")
        assertThat(context?.id).isEqualTo("author")
        assertThat(context?.scope).isEqualTo(MentionableScope.INTERLOCUTOR)
        assertThat(context?.searchesRemotely).isFalse()
    }

    @Test
    fun `a non-member cites nobody, whatever the conversation type (#14066)`() {
        listOf("public", "global", "broadcast", "group", "direct").forEach { type ->
            val context = MentionContext.conversation("c1", type, isMember = false)
            assertThat(context?.scope).isNull()
            assertThat(context?.searchesRemotely).isFalse()
        }
    }

    @Test
    fun `membership is read from the served role, then from the roster, and unknown fails closed (#14066)`() {
        val public = ApiConversation(id = "c1", type = "public")
        assertThat(MentionContext.of(public, "me")?.scope).isNull()
        assertThat(MentionContext.of(public.copy(currentUserRole = "member"), "me")?.scope)
            .isEqualTo(MentionableScope.DIRECTORY)
        assertThat(MentionContext.of(public.copy(participants = listOf(ApiParticipant(id = "p1", userId = "me"))), "me")?.scope)
            .isEqualTo(MentionableScope.DIRECTORY)
        assertThat(MentionContext.of(public.copy(participants = listOf(ApiParticipant(id = "p1", userId = "other"))), "me")?.scope)
            .isNull()
    }

    @Test
    fun `a share-link guest is a member by its session and never asks the network (#14183)`() {
        val group = ApiConversation(id = "c1", type = "group")
        val context = MentionContext.of(group, currentUserId = "p-guest", isGuest = true)
        assertThat(context?.scope).isEqualTo(MentionableScope.MEMBERS)
        assertThat(context?.searchesRemotely).isFalse()
        assertThat(MentionContext.of(group.copy(currentUserRole = "member"), "me")?.searchesRemotely).isTrue()
    }

    @Test
    fun `a member of a salon in an open community may cite the directory (#24605)`() {
        val salon = ApiConversation(id = "c1", type = "group", currentUserRole = "member", communityId = "k1")
        assertThat(MentionContext.of(salon.copy(openCommunity = true), "me")?.scope).isEqualTo(MentionableScope.DIRECTORY)
        assertThat(MentionContext.of(salon.copy(openCommunity = false), "me")?.scope).isEqualTo(MentionableScope.MEMBERS)
        assertThat(MentionContext.of(salon, "me")?.scope).isEqualTo(MentionableScope.MEMBERS)
    }

    @Test
    fun `an openness already served survives a row that does not carry it, never the reverse (#24605)`() {
        val salon = ApiConversation(id = "c1", type = "group", currentUserRole = "member", communityId = "k1")
        assertThat(MentionContext.of(salon, "me", knownOpenCommunity = true)?.scope).isEqualTo(MentionableScope.DIRECTORY)
        assertThat(MentionContext.of(salon.copy(openCommunity = false), "me", knownOpenCommunity = true)?.scope)
            .isEqualTo(MentionableScope.MEMBERS)
        assertThat(MentionContext.servedOpenness(served = null, known = true)).isTrue()
        assertThat(MentionContext.servedOpenness(served = false, known = true)).isFalse()
        assertThat(MentionContext.servedOpenness(served = null, known = null)).isNull()
    }

    @Test
    fun `a non-member of an open community salon still cites nobody (#14066)`() {
        val salon = ApiConversation(id = "c1", type = "group", communityId = "k1", openCommunity = true)
        assertThat(MentionContext.of(salon, "me")?.scope).isNull()
    }

    @Test
    fun `only a member's community salon of unknown openness asks the detail for it (#24605)`() {
        val salon = ApiConversation(id = "c1", type = "group", currentUserRole = "member", communityId = "k1")
        assertThat(MentionContext.readsOpenness(salon, "me", isGuest = false, knownOpenCommunity = null)).isTrue()
        assertThat(MentionContext.readsOpenness(salon, "me", isGuest = false, knownOpenCommunity = false)).isFalse()
        assertThat(MentionContext.readsOpenness(salon.copy(openCommunity = true), "me", isGuest = false, knownOpenCommunity = null)).isFalse()
        assertThat(MentionContext.readsOpenness(salon.copy(communityId = null), "me", isGuest = false, knownOpenCommunity = null)).isFalse()
        assertThat(MentionContext.readsOpenness(salon.copy(type = "direct"), "me", isGuest = false, knownOpenCommunity = null)).isFalse()
        assertThat(MentionContext.readsOpenness(salon, "me", isGuest = true, knownOpenCommunity = null)).isFalse()
        assertThat(MentionContext.readsOpenness(salon.copy(currentUserRole = null), "me", isGuest = false, knownOpenCommunity = null)).isFalse()
    }

    @Test
    fun `the served openness is decoded, and its absence keeps the type's scope`() {
        val json = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }
        val served = json.decodeFromString(ApiConversation.serializer(), """{"id":"c1","type":"group","communityId":"k1","openCommunity":true}""")
        val older = json.decodeFromString(ApiConversation.serializer(), """{"id":"c1","type":"group"}""")
        assertThat(served.openCommunity).isTrue()
        assertThat(older.openCommunity).isNull()
    }

    @Test
    fun `a blank id is no context at all`() {
        assertThat(MentionContext.post("")).isNull()
        assertThat(MentionContext.post(null)).isNull()
        assertThat(MentionContext.conversation("  ", "group", isMember = true)).isNull()
        assertThat(MentionContext.interlocutor(" ")).isNull()
    }
}
