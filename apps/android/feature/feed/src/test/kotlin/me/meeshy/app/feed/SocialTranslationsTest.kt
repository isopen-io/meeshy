package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import java.util.Locale
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.net.api.TranslationQualityReportBody
import me.meeshy.sdk.outbox.OutboxIds
import me.meeshy.sdk.preferences.PreferenceSnapshotStore
import me.meeshy.sdk.translation.TranslatableContent
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.sdk.translation.TranslationAskOutcome
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind
import me.meeshy.sdk.translation.TranslationDisplaySettings
import me.meeshy.sdk.translation.TranslationNews
import me.meeshy.sdk.translation.TranslationPlace
import me.meeshy.sdk.translation.TranslationQualityReporter
import me.meeshy.sdk.translation.TranslationRequest
import me.meeshy.sdk.translation.TranslationRequest.Kind
import me.meeshy.sdk.translation.TranslationRequest.Target
import me.meeshy.sdk.translation.TranslationRequestCenter
import me.meeshy.sdk.translation.TranslationRequestsProviding
import me.meeshy.sdk.translation.TranslationSheetLaw
import org.junit.After
import org.junit.Before
import org.junit.Test

/** Ce qu'une publication, un commentaire ou une légende montre et demande (#26315). Jumeau de `SocialTranslationTests.swift`. */
@OptIn(ExperimentalCoroutinesApi::class)
class SocialTranslationsTest {

    private val posted: Locale = Locale.getDefault()
    private val asked = mutableListOf<Pair<Target, String>>()
    private val told = mutableListOf<TranslationQualityReportBody>()
    private val arrivals = MutableSharedFlow<SocialTranslationArrival>(extraBufferCapacity = 8)

    @Before
    fun setUp() {
        Locale.setDefault(Locale.FRENCH)
        TranslationDisplaySettings.reset()
    }

    @After
    fun tearDown() = Locale.setDefault(posted)

    private fun post(
        text: String = "Hello", translations: Map<String, String> = emptyMap(), isProtected: Boolean = false, id: String = "p1",
    ) = TranslatableContent.of(
        Target(Kind.POST, id), TranslationPlace.Post(id), ContentKind.POST, text, "en", translations, isProtected = isProtected,
    )

    private val caption = TranslatableContent.of(
        Target(Kind.MEDIA_CAPTION, "m1"), TranslationPlace.Post("p1"), ContentKind.CAPTION, "Sunset", "en", emptyMap(),
    )

    private val voice = TranslatableContent.of(
        Target(Kind.POST_MEDIA, "m2"), TranslationPlace.Post("p1"), ContentKind.VOICE, "original.m4a", "en", emptyMap(), isRequestable = false,
    )

    private fun TestScope.center() = TranslationRequestCenter(
        service = object : TranslationRequestsProviding {
            override suspend fun ask(target: Target, language: String): TranslationAskOutcome {
                asked += target to language
                return TranslationAskOutcome.NoAnswer
            }

            override suspend fun mine(): List<TranslationRequest> = emptyList()
        },
        store = MemorySnapshotStore(),
        currentAccount = { "lecteur" },
        nowMillis = { 0L },
        announcer = { _, _, _ -> },
        scope = TestScope(UnconfinedTestDispatcher(testScheduler)),
        quality = TranslationQualityReporter(TestScope(UnconfinedTestDispatcher(testScheduler))) { told += it },
    )

    private fun TestScope.sut(reader: LanguageResolver.ContentLanguagePreferences? = MeeshyUser(id = "lecteur", username = "lecteur", systemLanguage = "fr")) =
        SocialTranslations(
            scope = TestScope(UnconfinedTestDispatcher(testScheduler)),
            reader = MutableStateFlow(reader),
            requests = center(),
            arrivals = arrivals,
            isOnline = online,
            writeSetting = { setting, conversationId -> written += setting to conversationId },
        ).also(SocialTranslations::start)

    private val online = MutableStateFlow(true)
    private val written = mutableListOf<Pair<TranslationSheetLaw.Setting, String?>>()

    @Test
    fun `#26428 sous un post la feuille regle le compte, et l interrupteur ecrit ce que la loi dit`() = runTest {
        val sut = sut()
        val setting = sut.sheetLaw(post(), isOnline = true).setting

        assertThat(setting).isEqualTo(TranslationSheetLaw.Setting.Account(isOn = false, language = "fr", writes = "translated"))
        sut.changeSetting(setting!!, post())
        assertThat(written).containsExactly(setting to null)
    }

    @Test
    fun `#26428 sans compte la feuille ne regle rien`() = runTest {
        assertThat(sut(reader = null).sheetLaw(post(), isOnline = true).setting).isNull()
    }

    @Test
    fun `#26426 une demande gardee hors ligne attend le reseau, puis court des qu il revient`() = runTest {
        val sut = sut()
        val content = post()
        sut.show(content, "fr")

        online.value = false
        assertThat(sut.view(content).action).isEqualTo(TranslationAction.Translate("fr", TranslationAction.State.WAITING))

        online.value = true
        assertThat(sut.view(content).action).isEqualTo(TranslationAction.Translate("fr", TranslationAction.State.PENDING))
    }

    @Test
    fun `#26430 un geste repond, puis dit la langue affichee ou l original, une fois`() = runTest {
        val sut = sut()
        val content = post()
        val heard = mutableListOf<TranslationNews>()
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { sut.news.collect { heard += it } }
        sut.appear(content)

        sut.show(content, "fr")
        arrivals.emit(SocialTranslationArrival(content.target, "fr", "Bonjour"))
        assertThat(heard).containsExactly(
            TranslationNews.Status(TranslationAction.Translate("fr", TranslationAction.State.PENDING)), TranslationNews.Shown("fr"),
        ).inOrder()

        sut.show(content, null)
        assertThat(heard.last()).isEqualTo(TranslationNews.OriginalShown)
        assertThat(heard).hasSize(3)
    }

    @Test
    fun `par defaut l original se lit, meme quand une traduction est la`() = runTest {
        val view = sut().view(post(translations = mapOf("fr" to "Bonjour")))
        assertThat(view.text).isEqualTo("Hello")
        assertThat(view.action).isEqualTo(TranslationAction.Translate("fr", TranslationAction.State.READY))
    }

    @Test
    fun `une traduction deja la se montre sans rien demander, et l original revient au meme endroit`() = runTest {
        val sut = sut()
        val content = post(translations = mapOf("fr" to "Bonjour"))

        sut.show(content, "fr")
        assertThat(sut.view(content).text).isEqualTo("Bonjour")
        assertThat(sut.view(content).action).isEqualTo(TranslationAction.ShowOriginal)

        sut.show(content, null)
        assertThat(sut.view(content).text).isEqualTo("Hello")
        assertThat(asked).isEmpty()
    }

    @Test
    fun `une traduction lue puis quittee se compte une fois, sans rien dire du contenu`() = runTest {
        val sut = sut()
        val content = post(translations = mapOf("fr" to "Bonjour"))

        repeat(2) {
            sut.show(content, "fr")
            sut.show(content, null)
        }

        assertThat(told).containsExactly(
            TranslationQualityReportBody("shown", "en", "fr", "meeshy", "post"),
            TranslationQualityReportBody("returned", "en", "fr", "meeshy", "post"),
        ).inOrder()
    }

    @Test
    fun `une traduction incorrecte se signale seulement quand elle est affichee et le contenu libre`() = runTest {
        val sut = sut()
        val content = post(translations = mapOf("fr" to "Bonjour"))
        assertThat(sut.incorrectReport(content)).isNull()

        sut.show(content, "fr")
        assertThat(sut.incorrectReport(post(translations = mapOf("fr" to "Bonjour"), isProtected = true))).isNull()
        sut.incorrectReport(content)!!.invoke()

        assertThat(told.last()).isEqualTo(TranslationQualityReportBody("incorrect", "en", "fr", "meeshy", "post"))
    }

    @Test
    fun `une traduction absente se demande une fois, l original reste, puis la version servie prend sa place`() = runTest {
        val sut = sut()
        val content = post()
        sut.appear(content)

        sut.show(content, "fr")
        assertThat(asked).containsExactly(content.target to "fr")
        assertThat(sut.view(content).text).isEqualTo("Hello")
        assertThat(sut.view(content).action).isEqualTo(TranslationAction.Translate("fr", TranslationAction.State.PENDING))

        arrivals.emit(SocialTranslationArrival(content.target, "fr", "Bonjour"))
        assertThat(sut.view(content).text).isEqualTo("Bonjour")
        assertThat(sut.view(content).action).isEqualTo(TranslationAction.ShowOriginal)
    }

    @Test
    fun `la version arrivee ne touche que son contenu`() = runTest {
        val sut = sut()
        val other = post(id = "p2")
        sut.appear(post())
        sut.appear(other)

        arrivals.emit(SocialTranslationArrival(post().target, "fr", "Bonjour"))

        assertThat(sut.view(other).action).isEqualTo(TranslationAction.Translate("fr", TranslationAction.State.REQUEST))
    }

    @Test
    fun `la legende et la voix suivent le choix de leur publication, la voix sans se demander`() = runTest {
        val sut = sut()
        val content = post(translations = mapOf("fr" to "Bonjour"))
        val companions = listOf(caption, voice.adding(mapOf("fr" to "fr.m4a")))
        companions.forEach(sut::appear)

        sut.show(content, "fr", companions)
        arrivals.emit(SocialTranslationArrival(caption.target, "fr", "Coucher de soleil"))

        val view = sut.view(content, companions)
        assertThat(view.companions[caption.target]).isEqualTo(SocialVersion("Coucher de soleil", "fr"))
        assertThat(view.companions[voice.target]).isEqualTo(SocialVersion("fr.m4a", "fr"))
        assertThat(asked).containsExactly(caption.target to "fr")
    }

    @Test
    fun `un texte modifie oublie le choix et les versions de l ancien`() = runTest {
        val sut = sut()
        sut.appear(post())
        sut.show(post(), "fr")
        arrivals.emit(SocialTranslationArrival(post().target, "fr", "Bonjour"))

        val edited = post(text = "Hello again")
        sut.appear(edited)

        assertThat(sut.view(edited).text).isEqualTo("Hello again")
        assertThat(sut.view(edited).action).isNotEqualTo(TranslationAction.ShowOriginal)
    }

    @Test
    fun `un contenu protege n est ni demande ni propose`() = runTest {
        val sut = sut()
        val content = post(translations = mapOf("fr" to "Bonjour"), isProtected = true)
        sut.appear(content)

        sut.show(content, "fr")
        arrivals.emit(SocialTranslationArrival(content.target, "fr", "Bonjour"))

        assertThat(sut.view(content).text).isEqualTo("Hello")
        assertThat(sut.view(content).canExplore).isFalse()
        assertThat(asked).isEmpty()
    }

    @Test
    fun `sans compte, ce qui est la se lit et rien ne se demande`() = runTest {
        val sut = sut(reader = null)
        assertThat(sut.view(post(translations = mapOf("fr" to "Bonjour"))).canExplore).isTrue()
        assertThat(sut.view(post()).canExplore).isFalse()

        sut.show(post(), "fr")
        assertThat(asked).isEmpty()
    }

    @Test
    fun `une publication pas encore partie ne se demande pas`() = runTest {
        val sut = sut()
        val pending = post(id = OutboxIds.cmid())
        sut.show(pending, "fr")
        assertThat(asked).isEmpty()
    }

    @Test
    fun `se deconnecter efface les choix et ferme la feuille`() = runTest {
        val sut = sut()
        val content = post(translations = mapOf("fr" to "Bonjour"))
        sut.show(content, "fr")
        sut.openSheet(content)

        sut.clear()

        assertThat(sut.view(content).text).isEqualTo("Hello")
        assertThat(sut.sheet.value).isNull()
    }

    @Test
    fun `une langue choisie depuis la pilule attend que son contenu soit a l ecran`() = runTest {
        val sut = sut()
        val content = post(translations = mapOf("fr" to "Bonjour"))
        sut.display("fr", "p1")
        assertThat(sut.view(content).text).isEqualTo("Hello")

        sut.appear(content)

        assertThat(sut.view(content).text).isEqualTo("Bonjour")
    }
}

private class MemorySnapshotStore : PreferenceSnapshotStore {
    private val entries = MutableStateFlow<Map<String, Pair<String, Long>>>(emptyMap())

    override fun observe(key: String): Flow<String?> = entries.map { it[key]?.first }

    override fun lastSyncedAt(key: String): Flow<Long?> = entries.map { it[key]?.second }

    override suspend fun save(key: String, payload: String, syncedAtMillis: Long) {
        entries.value += key to (payload to syncedAtMillis)
    }

    override suspend fun clearAll() {
        entries.value = emptyMap()
    }
}
