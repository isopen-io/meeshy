package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonObject
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.net.api.ContactDirectoryApi
import me.meeshy.sdk.net.api.ConversationChatRestApi
import me.meeshy.sdk.net.api.PersonIdentitiesApi
import me.meeshy.sdk.net.api.PreferencesCategoryApi
import me.meeshy.sdk.net.api.StickerPackApi
import me.meeshy.sdk.net.api.TranslationRequestsApi
import me.meeshy.sdk.net.api.WorldApi
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Test
import retrofit2.HttpException
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Les lectures que la passerelle sert sous leur propre validateur (#26651), refaites par le client RÉEL et son décodeur sur les
 * corps que ses gestionnaires rendent : la seconde coûte un 304 et rend la même chose que la première.
 */
class KeptValidatedReadsTest {

    /** `sendWithETag` : l'empreinte du corps servi pour validateur, et un 304 sans corps à qui la présente encore. */
    private class Gateway : Dispatcher() {
        val statuses = CopyOnWriteArrayList<Int>()
        val validators = CopyOnWriteArrayList<String?>()
        val served = ConcurrentHashMap<String, String>()

        @Volatile
        var validatorOf: (body: String) -> String? = ::digest

        override fun dispatch(request: RecordedRequest): MockResponse {
            val path = request.path.orEmpty().removePrefix("/api/v1/")
            val body = served[path] ?: served[path.substringBefore('?')]
            val validator = request.getHeader("If-None-Match").also { validators += it }
            val answer = when {
                body == null -> json("""{"success":false,"error":"Route not found"}""").setResponseCode(404)
                validatorOf(body).let { it != null && it == validator } -> MockResponse().setResponseCode(304)
                else -> json(body)
            }
            statuses += answer.status.split(' ')[1].toInt()
            return answer.apply { body?.let(validatorOf)?.let { setHeader("ETag", it).setHeader("Cache-Control", "private, no-cache") } }
        }

        private fun json(body: String): MockResponse = MockResponse().setHeader("Content-Type", "application/json; charset=utf-8").setBody(body)

        private fun digest(body: String): String =
            MessageDigest.getInstance("SHA-256").digest(body.toByteArray()).joinToString("", prefix = "\"", postfix = "\"") { "%02x".format(it) }
    }

    /** Une lecture de l'application : sa route, un corps que la passerelle y sert, et l'appel qui la fait. */
    private class Kept<T : Any>(val route: String, val body: String, val read: suspend (MeeshyApi) -> ApiResponse<T>)

    private fun reading(block: suspend (gateway: Gateway, store: InMemoryTokenStore, api: MeeshyApi) -> Unit) {
        val gateway = Gateway()
        val server = MockWebServer().apply { dispatcher = gateway; start() }
        try {
            val store = InMemoryTokenStore(jwt = sessionToken("u1"), sessionToken = "s-1", userId = "u1")
            val api = MeeshyApi.create(
                MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"),
                store,
                extraContributors = listOf(KeptReadModule.providesKeptReadContributor(KeptReadModule.providesKeptReadMemory()) { KeptReadShelf.NONE }),
            )
            runBlocking { block(gateway, store, api) }
        } finally {
            server.shutdown()
        }
    }

    /** [kept] lue deux fois sans que rien n'ait changé : un 200, puis un 304 qui rend la même chose. */
    private fun <T : Any> askedAgain(kept: Kept<T>): T {
        val answers = mutableListOf<ApiResponse<T>>()
        reading { gateway, _, api ->
            gateway.served[kept.route] = kept.body
            repeat(2) { answers += kept.read(api) }
            assertThat(gateway.statuses).containsExactly(200, 304).inOrder()
        }
        assertThat(answers.last()).isEqualTo(answers.first())
        return checkNotNull(answers.last().data)
    }

    @Test
    fun `friend requests asked again cost a 304`() {
        assertThat(askedAgain(friendRequests).map { it.sender?.displayName }).containsExactly("Alice")
    }

    @Test
    fun `the people I blocked asked again cost a 304`() {
        assertThat(askedAgain(blocks).map { it.username }).containsExactly("u01", "u02").inOrder()
    }

    @Test
    fun `the address book asked again costs a 304`() {
        assertThat(askedAgain(contacts).map { it.displayName }).containsExactly("Ancien", "Récent").inOrder()
    }

    @Test
    fun `a profile opened again costs a 304`() {
        assertThat(askedAgain(profile).let { it.user.displayName to it.stats?.memberDays }).isEqualTo("Ada" to 726)
    }

    @Test
    fun `the figures of a person asked again cost a 304`() {
        assertThat(askedAgain(stats).memberDays).isEqualTo(2553)
    }

    @Test
    fun `the same identities asked again cost a 304`() {
        assertThat(askedAgain(identities).people.map { it.username }).containsExactly("bob")
    }

    @Test
    fun `the conversations shared with a person asked again cost a 304`() {
        assertThat(askedAgain(sharedConversations).map { it.lastMessage?.content }).containsExactly("Salut")
    }

    @Test
    fun `the conversations a share offers, asked again, cost a 304`() {
        assertThat(askedAgain(firstConversations).map { it.lastMessage?.content }).containsExactly("Salut")
    }

    @Test
    fun `the receipts of a conversation asked again cost a 304`() {
        assertThat(askedAgain(receipts).summary.mapValues { it.value.readCount }).containsExactly(MESSAGE, 2)
    }

    @Test
    fun `every preference asked again costs a 304`() {
        assertThat(askedAgain(preferences).getValue("privacy").jsonObject.getValue("showOnlineStatus").toString()).isEqualTo("false")
    }

    @Test
    fun `my translation requests asked again cost a 304`() {
        assertThat(askedAgain(translationRequests).map { it.jsonObject["targetLanguage"].toString() }).containsExactly("\"en\"")
    }

    @Test
    fun `the world entry asked again costs a 304`() {
        assertThat(askedAgain(world).title).isEqualTo("World Wide")
    }

    @Test
    fun `the sticker aliases asked again cost a 304`() {
        assertThat(askedAgain(stickerAliases).jsonObject.keys).containsExactly("version", "publisher", "packs", "items")
    }

    @Test
    fun `each page of the address book answers for itself`() = reading { gateway, _, api ->
        gateway.served["directory/contacts?limit=100&filter=all"] = contacts.body
        gateway.served["directory/contacts?limit=100&filter=all&cursor=c2"] = contacts.body.replace("Récent", "Deuxième page")
        val directory = api.service(ContactDirectoryApi::class.java)

        val rounds = List(2) { listOf(null, "c2").map { cursor -> directory.page(limit = 100, cursor = cursor).data?.last()?.displayName } }

        assertThat(gateway.statuses).containsExactly(200, 200, 304, 304).inOrder()
        assertThat(rounds.distinct()).containsExactly(listOf("Récent", "Deuxième page"))
    }

    @Test
    fun `someone unblocked elsewhere leaves the list at the next reading`() = reading { gateway, _, api ->
        gateway.served[blocks.route] = blocks.body
        blocks.read(api)
        gateway.served[blocks.route] = """{"success":true,"data":[],"pagination":{"hasMore":false,"nextCursor":null,"limit":100}}"""

        assertThat(blocks.read(api).data).isEmpty()
        assertThat(gateway.statuses).containsExactly(200, 200).inOrder()
    }

    @Test
    fun `an address book never answers the next account`() = reading { gateway, store, api ->
        gateway.served[contacts.route] = contacts.body
        contacts.read(api)
        store.jwt = sessionToken("u2")

        contacts.read(api)

        assertThat(gateway.validators).containsExactly(null, null)
    }

    @Test
    fun `a gateway without validators is read in full each time`() = reading { gateway, _, api ->
        gateway.validatorOf = { null }
        every.forEach { kept ->
            gateway.served[kept.route] = kept.body
            val (first, again) = List(2) { kept.read(api) }
            assertWithMessage(kept.route).that(again).isEqualTo(first)
        }

        assertThat(gateway.statuses.distinct()).containsExactly(200)
        assertThat(gateway.validators.filterNotNull()).isEmpty()
        assertThat(gateway.validators).hasSize(2 * every.size)
    }

    @Test
    fun `a gateway without translation requests refuses them as before, until it serves them`() = reading { gateway, _, api ->
        val refusals = List(2) { runCatching { translationRequests.read(api) }.exceptionOrNull() }
        gateway.served[translationRequests.route] = translationRequests.body
        val served = List(2) { translationRequests.read(api).data }

        assertThat(refusals.map { (it as? HttpException)?.code() }).containsExactly(404, 404)
        assertThat(gateway.statuses).containsExactly(404, 404, 200, 304).inOrder()
        assertThat(served.distinct()).hasSize(1)
    }

    /**
     * La passerelle de production sert la fiche d'une pièce sous `"<id>-0"`, quoi que dise son corps. On ne redemande cette fiche
     * que lorsque l'adresse tenue ne répond plus : un corps gardé rendrait cette même adresse.
     */
    @Test
    fun `the address of an attachment is always the one the gateway serves now`() = reading { gateway, _, api ->
        gateway.validatorOf = { "\"$MESSAGE-0\"" }
        val addresses = listOf("2026/10/photo.heic", "2026/10/photo.jpg").map { address ->
            gateway.served["attachments/$MESSAGE/metadata"] =
                """{"success":true,"data":{"attachment":{"id":"$MESSAGE","fileName":"photo","mimeType":"image/jpeg","fileSize":10,"fileUrl":"$address"}}}"""
            api.media.metadata(MESSAGE).data?.attachment?.fileUrl
        }

        assertThat(addresses).containsExactly("2026/10/photo.heic", "2026/10/photo.jpg").inOrder()
        assertThat(gateway.validators).containsExactly(null, null)
    }

    private companion object {
        const val MESSAGE = "507f1f77bcf86cd799439013"
        const val PERSON = "507f1f77bcf86cd799439011"

        /** La charge de `signSessionToken` (`session-jwt.ts`), la même sur la passerelle de production. */
        fun sessionToken(userId: String): String {
            val claims = """{"userId":"$userId","username":"$userId","role":"USER","sid":"s1","gen":0,"iat":1,"exp":4102444800}"""
            return "h." + Base64.getUrlEncoder().withoutPadding().encodeToString(claims.toByteArray()) + ".s"
        }

        val friendRequests = Kept(
            "directory/friend-requests",
            """{"success":true,"data":[{"id":"65f0c0ffee65f0c0ffee65f1","senderId":"507f1f77bcf86cd799439022","receiverId":"$PERSON","status":"pending",
"createdAt":"2026-08-02T00:00:00.000Z","sender":{"id":"507f1f77bcf86cd799439022","username":"alice","displayName":"Alice","avatar":null,"isOnline":false,
"firstName":"Alice","lastName":"A","contactName":null,"lastActiveAt":null},"receiver":{"id":"$PERSON","username":"moi","displayName":"Moi","avatar":null,
"isOnline":true,"firstName":"Moi","lastName":"M","contactName":null,"lastActiveAt":null},"remindedAt":null}],
"pagination":{"hasMore":false,"nextCursor":null,"limit":30}}""",
        ) { it.friends.friendRequests(direction = "received", status = "pending", limit = 30) }

        val blocks = Kept(
            "directory/blocks",
            """{"success":true,"data":[{"id":"507f1f77bcf86cd799439001","username":"u01","displayName":null,"avatar":null},
{"id":"507f1f77bcf86cd799439002","username":"u02","displayName":null,"avatar":null}],"pagination":{"hasMore":false,"nextCursor":null,"limit":100}}""",
        ) { it.blocks.listBlocked(limit = 100) }

        val contacts = Kept(
            "directory/contacts",
            """{"success":true,"data":[{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","contactKey":"k1","displayName":"Ancien","phoneNumbers":[],"emails":[],"usernames":[],
"isOnMeeshy":false,"matchedBy":null,"matchedAt":null,"lastSyncedAt":"2026-08-01T00:00:00.000Z","matchedUser":null},{"id":"bbbbbbbbbbbbbbbbbbbbbbbb",
"contactKey":"k2","displayName":"Récent","phoneNumbers":[],"emails":[],"usernames":[],"isOnMeeshy":false,"matchedBy":null,"matchedAt":null,
"lastSyncedAt":"2026-08-28T00:00:00.000Z","matchedUser":null}],"pagination":{"hasMore":false,"nextCursor":null,"limit":100}}""",
        ) { it.service(ContactDirectoryApi::class.java).page(limit = 100) }

        const val FIGURES = """"totalMessages":69,"totalConversations":12,"totalTranslations":69,"friendRequestsReceived":3,"languagesUsed":0,"languages":[],
"achievements":[{"id":"polyglotte","name":"Polyglotte","description":"Utiliser 5+ langues","icon":"globe","color":"#3498DB","isUnlocked":false,
"progress":0,"threshold":5,"current":0}],"postsCount":7,"reelsCount":7,"storiesCount":7,"statusesCount":7"""

        val profile = Kept(
            "directory/people/$PERSON",
            """{"success":true,"data":{"id":"$PERSON","username":"cible","firstName":"Ada","lastName":"Lovelace","displayName":"Ada","avatar":null,"banner":null,
"bio":null,"role":"USER","createdAt":"2025-01-01T00:00:00.000Z","voicePublic":false,"isAnonymous":false,"isMeeshyer":true,
"profileDecor":{"avatarRing":null,"banner":null,"bannerFrame":null},"languages":["fr","en","es"],"stats":{"memberDays":726,$FIGURES}}}""",
        ) { it.users.getPublicProfile(PERSON) }

        val stats = Kept("users/$PERSON/stats", """{"success":true,"data":{"memberDays":2553,$FIGURES}}""") { it.users.getUserStats(PERSON) }

        val identities = Kept(
            "users/identities",
            """{"success":true,"data":{"people":[{"id":"64b000000000000000000002","username":"bob","displayName":"Bob B.","avatar":"https://cdn.example/b.webp",
"profileDecor":{"avatarRing":{"pack":"contours-essentiels","item":"filet","origin":"builtin","contract":null}},"identityVersion":"763762b10bde4285"}]}}""",
        ) { it.service(PersonIdentitiesApi::class.java).identities("64b000000000000000000002") }

        val sharedConversations = Kept(
            "conversations",
            """{"success":true,"data":[{"id":"507f1f77bcf86cd799439c11","identifier":"conv-23242","title":null,"type":"direct","avatar":null,"banner":null,
"isActive":true,"communityId":null,"memberCount":2,"lastMessage":{"id":"507f1f77bcf86cd799439c66","content":"Salut","senderId":"507f1f77bcf86cd799439c55",
"messageType":"text","createdAt":"2026-12-01T10:00:00.000Z","viewOnceConsumed":false,"isEncrypted":false,"isForwarded":false,"attachments":[]},
"lastMessageAt":"2026-12-01T10:00:00.000Z","lastMessageOriginalLanguage":"fr","lastMessageTranslations":null,"createdAt":"2026-12-01T10:00:00.000Z",
"unreadCount":0,"participants":[],"currentUserRole":"member","userPreferences":[]}],"pagination":{"limit":30,"offset":0,"total":1,"hasMore":false},
"cursorPagination":{"limit":30,"hasMore":false,"nextCursor":null}}""",
        ) { it.conversations.sharedWith(withUserId = PERSON, limit = 30) }

        /** La même page que la feuille de partage (`LiveShareRecipientSources`) : la première, sans validateur. */
        val firstConversations = Kept("conversations", sharedConversations.body) { it.conversations.list(offset = 0, limit = 50) }

        val receipts = Kept(
            "conversations/507f1f77bcf86cd799439012/receipts",
            """{"success":true,"data":{"detail":"summary","messageIds":["$MESSAGE"],"summary":{"$MESSAGE":{"totalMembers":4,"receivedCount":3,"readCount":2,
"deliveredToAllAt":null,"readByAllAt":null}}}}""",
        ) { it.service(ConversationChatRestApi::class.java).receipts("507f1f77bcf86cd799439012", messageIds = MESSAGE) }

        val preferences = Kept(
            "me/preferences",
            """{"success":true,"data":{"privacy":{"showOnlineStatus":false,"showLastSeen":true,"showReadReceipts":true,"showTypingIndicator":true,
"allowContactRequests":true,"allowGroupInvites":true,"saveMediaToGallery":false,"allowAnalytics":false,"encryptionPreference":"optional"},
"application":{"theme":"dark","accentColor":"blue","interfaceLanguage":"en","autoTranslateEnabled":true,"fontSize":"medium","fontFamily":"inter"}}}""",
        ) { checkNotNull(it.service(PreferencesCategoryApi::class.java).getBlocks(ifNoneMatch = null).body()) }

        val translationRequests = Kept(
            "translation-requests",
            """{"success":true,"data":[{"target":{"kind":"message","id":"$MESSAGE"},"sourceLanguage":"fr","targetLanguage":"en","contentVersion":"original",
"engine":"meeshy","stages":[{"kind":"text","state":"running"}],"state":"running","failure":null,"requestedAt":"2026-12-28T04:00:51.547Z",
"updatedAt":"2026-12-28T04:00:51.570Z"}]}""",
        ) { it.service(TranslationRequestsApi::class.java).mine() }

        val world = Kept(
            "world",
            """{"success":true,"data":{"identifier":"world","title":"World Wide","shareLinkIdentifier":"mshy_world",
"avatar":"https://cdn.example/avatar.png","banner":"https://cdn.example/banner.png"}}""",
        ) { it.service(WorldApi::class.java).entry() }

        val stickerAliases = Kept(
            "sticker-packs/aliases",
            """{"success":true,"data":{"version":1,"publisher":"meeshy","packs":{"meeshy-fait-main":{"dir":"fait-main","successors":["amour","humour"]}},
"items":{"fait-main.coeur":"amour/coeur"}}}""",
        ) { it.service(StickerPackApi::class.java).aliases() }

        val every: List<Kept<*>> = listOf(
            friendRequests, blocks, contacts, profile, stats, identities, sharedConversations, firstConversations, receipts, preferences,
            translationRequests, world, stickerAliases,
        )
    }
}
