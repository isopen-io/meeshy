package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.cache.valueOrNull
import me.meeshy.sdk.lang.DisplayedLanguages
import me.meeshy.sdk.lang.PrismTranslationResolver
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.net.HttpClientContributor
import me.meeshy.sdk.net.HttpPriority
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.net.api.MessageApi
import okhttp3.HttpUrl
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okio.ByteString.Companion.encodeUtf8
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #26651 — un fil ne reçoit que les traductions des langues de son lecteur, et la page gardée dit pour lesquelles : changer
 * de langue abandonne son validateur et la fait relire, même encore fraîche. De l'assemblage HTTP de production jusqu'à
 * Room, sur les corps que la route sert à un message texte et un vocal traduits en espagnol, allemand et portugais, lus par
 * quelqu'un dont le français passe avant l'espagnol : c'est la langue de rang DEUX qui se peint.
 */
@RunWith(RobolectricTestRunner::class)
class MessageWindowReaderLanguagesTest {

    /**
     * La route, sur les corps qu'elle a sérialisés : la page suit `languages`, son `ETag` est l'empreinte du corps servi.
     * [ignoresLanguages] : une passerelle qui ne connaît pas le paramètre, et sert toutes les traductions à tous.
     */
    private class Gateway(private val ignoresLanguages: Boolean) : Dispatcher() {
        val requests = CopyOnWriteArrayList<RecordedRequest>()

        /** En panne : chaque lecture échoue, et le transport ne la rejoue pas de lui-même (il le ferait d'un 503). */
        @Volatile
        var isDown = false

        /** Une lecture demandée dans ces langues attend ce verrou avant sa réponse. */
        @Volatile
        var heldBack: Pair<String, CountDownLatch>? = null

        override fun dispatch(request: RecordedRequest): MockResponse {
            requests += request
            val asked = request.requestUrl?.queryParameter("languages")
            heldBack?.takeIf { (tongues, _) -> tongues == asked }?.second?.await(HOLD_SECONDS, TimeUnit.SECONDS)
            if (isDown) return MockResponse().setResponseCode(500)
            val body = pageFor(requireNotNull(request.requestUrl)) ?: return MockResponse().setResponseCode(500)
            val etag = "\"${body.encodeUtf8().sha256().hex()}\""
            if (request.getHeader("If-None-Match") == etag) return MockResponse().setResponseCode(304).setHeader("ETag", etag)
            return MockResponse().setResponseCode(200).setHeader("Content-Type", "application/json").setHeader("ETag", etag).setBody(body)
        }

        private fun pageFor(url: HttpUrl): String? {
            val languages = url.queryParameter("languages").takeUnless { ignoresLanguages }
            return when {
                url.queryParameter("before") != null -> served("languages.older.fr-es")
                languages == null -> served("languages.recent.every")
                languages == "fr,es" -> served("languages.recent.fr-es")
                languages == "de,fr,es" -> served("languages.recent.de-fr-es")
                else -> null
            }
        }

        private fun served(page: String): String =
            requireNotNull(javaClass.classLoader?.getResourceAsStream("message-window/$page.json")) { page }.use { it.readBytes().decodeToString() }

        val languages: List<String?> get() = requests.map { it.requestUrl?.queryParameter("languages") }
        val validators: List<String?> get() = requests.map { it.getHeader("If-None-Match") }
    }

    private val server = MockWebServer()
    private val reader = MutableStateFlow<MeeshyUser?>(FRENCH_THEN_SPANISH)
    private val languages = MessageWindowLanguages(reader = { reader }, interfaceLanguage = MutableStateFlow(null))

    @After
    fun tearDown() = server.shutdown()

    private fun gateway(ignoresLanguages: Boolean = false): Gateway =
        Gateway(ignoresLanguages).also { gateway -> server.dispatcher = gateway }

    private fun MessageCollaboratorHarness.history(vararg contributors: HttpClientContributor): MessageHistoryReader {
        clock.now = System.currentTimeMillis()
        val api = MeeshyApi.create(
            MeeshyConfig(apiBaseUrl = server.url("/api/v1/").toString(), socketUrl = "x"),
            InMemoryTokenStore(),
            extraContributors = listOf(MessageWindowLanguagesModule.providesMessageWindowContributor(languages)) + contributors,
        )
        return MessageHistoryReader(
            api.service(MessageApi::class.java), database, database.messageDao(), database.syncMetaDao(), clock, languages = languages,
        )
    }

    /** L'app démarre à froid : le jeton se renouvelle d'abord, et le lecteur n'est connu qu'une fois la demande partie. */
    private fun readerKnownWhileAsking(user: MeeshyUser): HttpClientContributor =
        HttpClientContributor.of("reader-known-while-asking", HttpPriority.PROACTIVE_REFRESH) { client ->
            client.addInterceptor { chain ->
                reader.compareAndSet(null, user)
                chain.proceed(chain.request())
            }
        }

    /** Ce que [this] montre à son lecteur quand il lit traduit : le texte, ou la piste qui se joue. */
    private fun LocalMessage.painted(): String? {
        val shown = DisplayedLanguages(languages.current())
        val voice = message.attachments.firstOrNull() ?: return displayContent(shown)
        val tracks = voice.translations.orEmpty().mapValues { (_, track) -> track.url.orEmpty() }
        return PrismTranslationResolver.resolve(voice.transcription?.language, tracks, shown.languages)?.text
    }

    private suspend fun MessageHistoryReader.painted(): List<String?> = recentMessages(CONVERSATION).map { it.painted() }

    private fun CacheResult<List<LocalMessage>>.painted(): List<String?> = valueOrNull.orEmpty().map { it.painted() }

    @Test
    fun `la fenetre recente et l historique demandent les langues du lecteur dans leur ordre`() = runHarnessTest { harness ->
        val gateway = gateway()
        val history = harness.history()

        history.refresh(CONVERSATION)
        history.loadOlder(CONVERSATION)

        assertThat(gateway.languages).containsExactly("fr,es", "fr,es").inOrder()
        assertThat(gateway.requests.map { it.requestUrl?.queryParameter("before") }).containsExactly(null, TEXT_MESSAGE).inOrder()
        assertThat(history.painted()).containsExactly(SPANISH_TEXT, SPANISH_TEXT, SPANISH_VOICE).inOrder()
    }

    @Test
    fun `changer de langue abandonne le validateur garde, la meme langue le renvoie`() = runHarnessTest { harness ->
        val gateway = gateway()
        val history = harness.history()

        repeat(3) { history.refresh(CONVERSATION) }
        reader.value = GERMAN_FIRST
        repeat(2) { history.refresh(CONVERSATION) }
        reader.value = FRENCH_THEN_SPANISH
        history.refresh(CONVERSATION)

        val (french, germanFirst) = gateway.validators.filterNotNull().distinct()
        assertThat(gateway.languages).containsExactly("fr,es", "fr,es", "fr,es", "de,fr,es", "de,fr,es", "fr,es").inOrder()
        assertThat(gateway.validators).containsExactly(null, french, french, null, germanFirst, null).inOrder()
        assertThat(history.painted()).containsExactly(SPANISH_TEXT, SPANISH_VOICE).inOrder()
    }

    @Test
    fun `gagner une langue relit le fil ouvert, meme encore frais, sans cesser de le montrer`() = runHarnessTest { harness ->
        val gateway = gateway()
        val history = harness.history()
        history.refresh(CONVERSATION)
        val seen = CopyOnWriteArrayList<CacheResult<List<LocalMessage>>>()

        coroutineScope {
            val opened = CompletableDeferred<Unit>()
            val translated = async {
                history.messagesStream(CONVERSATION)
                    .onEach { seen += it; opened.complete(Unit) }
                    .first { GERMAN_TEXT in it.painted() && it is CacheResult.Fresh }
            }
            opened.await()
            reader.value = GERMAN_FIRST
            assertThat(translated.await().painted()).containsExactly(GERMAN_TEXT, GERMAN_VOICE).inOrder()
        }

        assertThat(seen.first()).isInstanceOf(CacheResult.Fresh::class.java)
        assertThat(seen.map { it.valueOrNull.orEmpty().size }.distinct()).containsExactly(2)
        assertThat(gateway.languages).containsExactly("fr,es", "de,fr,es").inOrder()
    }

    @Test
    fun `un fil ferme pendant le changement de langue n est plus frais, et se relit a son ouverture`() = runHarnessTest { harness ->
        val gateway = gateway()
        val history = harness.history()
        history.refresh(CONVERSATION)
        assertThat(history.isCacheFresh(CONVERSATION)).isTrue()

        reader.value = GERMAN_FIRST

        assertThat(history.isCacheFresh(CONVERSATION)).isFalse()
        val reopened = history.messagesStream(CONVERSATION).first { it is CacheResult.Fresh && GERMAN_TEXT in it.painted() }
        assertThat(reopened.painted()).containsExactly(GERMAN_TEXT, GERMAN_VOICE).inOrder()
        assertThat(history.isCacheFresh(CONVERSATION)).isTrue()
        assertThat(gateway.requests).hasSize(2)
    }

    @Test
    fun `quitter une langue ou connaitre son lecteur apres coup ne redemande rien`() = runHarnessTest { harness ->
        val gateway = gateway()
        val history = harness.history()

        reader.value = GERMAN_FIRST
        history.refresh(CONVERSATION)
        reader.value = FRENCH_THEN_SPANISH
        val afterLeavingGerman = history.messagesStream(CONVERSATION).first()

        reader.value = null
        history.refresh(CONVERSATION)
        reader.value = GERMAN_FIRST
        val afterKnowingTheReader = history.messagesStream(CONVERSATION).first()

        assertThat(afterLeavingGerman).isInstanceOf(CacheResult.Fresh::class.java)
        assertThat(afterKnowingTheReader).isInstanceOf(CacheResult.Fresh::class.java)
        assertThat(gateway.languages).containsExactly("de,fr,es", null).inOrder()
    }

    @Test
    fun `une page garde les langues que sa requete portait, meme si son lecteur n etait pas connu au depart`() = runHarnessTest { harness ->
        val gateway = gateway()
        reader.value = null
        val history = harness.history(readerKnownWhileAsking(FRENCH_THEN_SPANISH))

        repeat(2) { history.refresh(CONVERSATION) }
        val freshForItsReader = history.isCacheFresh(CONVERSATION)
        reader.value = GERMAN_FIRST

        assertThat(gateway.languages).containsExactly("fr,es", "fr,es").inOrder()
        assertThat(gateway.validators.map { it != null }).containsExactly(false, true).inOrder()
        assertThat(freshForItsReader).isTrue()
        assertThat(history.isCacheFresh(CONVERSATION)).isFalse()
        val translated = history.messagesStream(CONVERSATION).first { it is CacheResult.Fresh && GERMAN_TEXT in it.painted() }
        assertThat(translated.painted()).containsExactly(GERMAN_TEXT, GERMAN_VOICE).inOrder()
    }

    @Test
    fun `une page demandee dans l ancienne langue et recue apres la nouvelle ne reprend pas le fil`() = runHarnessTest { harness ->
        val gateway = gateway()
        val history = harness.history()
        val release = CountDownLatch(1)
        gateway.heldBack = "fr,es" to release

        coroutineScope {
            val late = async { history.refresh(CONVERSATION) }
            withContext(Dispatchers.IO) { while (gateway.requests.isEmpty()) delay(POLL_MILLIS) }
            reader.value = GERMAN_FIRST
            history.refresh(CONVERSATION)
            release.countDown()
            late.await()
        }

        assertThat(gateway.languages).containsExactly("fr,es", "de,fr,es").inOrder()
        assertThat(history.painted()).containsExactly(GERMAN_TEXT, GERMAN_VOICE).inOrder()
        assertThat(history.messagesStream(CONVERSATION).first { it is CacheResult.Fresh }.painted())
            .containsExactly(GERMAN_TEXT, GERMAN_VOICE).inOrder()
    }

    @Test
    fun `gagner une langue pendant une panne garde le fil a l ecran, ne boucle pas, et se reprend a la lecture suivante`() = runHarnessTest { harness ->
        val gateway = gateway()
        val history = harness.history()
        history.refresh(CONVERSATION)
        val seen = CopyOnWriteArrayList<CacheResult<List<LocalMessage>>>()
        val failed = CompletableDeferred<Unit>()
        gateway.isDown = true

        coroutineScope {
            val watching = launch { history.messagesStream(CONVERSATION, onSyncError = { failed.complete(Unit) }).collect { seen += it } }
            reader.value = GERMAN_FIRST
            failed.await()
            withContext(Dispatchers.IO) { delay(QUIET_MILLIS) }
            assertThat(gateway.languages).containsExactly("fr,es", "de,fr,es").inOrder()
            assertThat(seen.map { it.valueOrNull.orEmpty().size }.distinct()).containsExactly(2)
            assertThat(seen.last().painted()).containsExactly(SPANISH_TEXT, SPANISH_VOICE).inOrder()
            watching.cancel()
        }

        gateway.isDown = false
        val recovered = history.messagesStream(CONVERSATION).first { it is CacheResult.Fresh && GERMAN_TEXT in it.painted() }
        assertThat(recovered.painted()).containsExactly(GERMAN_TEXT, GERMAN_VOICE).inOrder()
        assertThat(gateway.validators).containsExactly(null, null, null)
    }

    @Test
    fun `une passerelle qui ignore les langues et sert toutes les traductions peint le meme fil`() = runHarnessTest { harness ->
        val gateway = gateway(ignoresLanguages = true)
        val history = harness.history()

        history.refresh(CONVERSATION)
        assertThat(history.painted()).containsExactly(SPANISH_TEXT, SPANISH_VOICE).inOrder()
        history.refresh(CONVERSATION)
        reader.value = GERMAN_FIRST
        history.refresh(CONVERSATION)

        assertThat(history.painted()).containsExactly(GERMAN_TEXT, GERMAN_VOICE).inOrder()
        val etag = gateway.validators.filterNotNull().single()
        assertThat(gateway.validators).containsExactly(null, etag, null).inOrder()
    }

    private companion object {
        const val HOLD_SECONDS = 20L
        const val POLL_MILLIS = 5L

        /** Le temps qu'une boucle de relectures se montrerait. */
        const val QUIET_MILLIS = 300L
        const val CONVERSATION = "507f1f77bcf86cd799439101"
        const val TEXT_MESSAGE = "507f1f77bcf86cd799439210"
        const val SPANISH_TEXT = "Nos vemos en la estación"
        const val GERMAN_TEXT = "Wir sehen uns am Bahnhof"
        const val SPANISH_VOICE = "/api/v1/attachments/file/voice-es.m4a"
        const val GERMAN_VOICE = "/api/v1/attachments/file/voice-de.m4a"

        /** La locale de l'appareil est celle que la passerelle garde : le témoin ne dépend pas du poste. */
        val FRENCH_THEN_SPANISH = MeeshyUser(
            id = "507f1f77bcf86cd799439122", username = "lecteur", systemLanguage = "fr", regionalLanguage = "es", deviceLocale = "fr-FR",
        )
        val GERMAN_FIRST = FRENCH_THEN_SPANISH.copy(systemLanguage = "de", regionalLanguage = "fr", customDestinationLanguage = "es")
    }
}
