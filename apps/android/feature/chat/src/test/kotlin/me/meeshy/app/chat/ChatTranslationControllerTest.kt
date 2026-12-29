package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import io.mockk.verify
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.sdk.conversation.ConversationPreferenceActions
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.LocalSendState
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.conversation.MessageTranslationsFetcher
import me.meeshy.sdk.conversation.PreferenceWrite
import me.meeshy.sdk.model.conversationoptions.ConversationTranslationChoice
import me.meeshy.sdk.model.ApiAttachmentTranscription
import me.meeshy.sdk.model.ApiAttachmentTranslation
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiTextTranslation
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.TranslationEntry
import me.meeshy.sdk.model.TranslationEvent
import me.meeshy.sdk.model.translation.DeviceTranslationPair
import me.meeshy.sdk.net.api.TranslationQualityReportBody
import me.meeshy.sdk.preferences.InMemoryPreferenceSnapshotStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.sdk.translation.ConversationTranslationOffer
import me.meeshy.sdk.translation.ConversationTranslationOfferMemory
import me.meeshy.sdk.translation.DeviceTranslator
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind
import me.meeshy.sdk.translation.TranslationDisplaySettings
import me.meeshy.sdk.translation.TranslationEngine
import me.meeshy.sdk.translation.TranslationEngineDecision
import me.meeshy.sdk.translation.TranslationNews
import me.meeshy.sdk.translation.TranslationPlace
import me.meeshy.sdk.translation.TranslationPrivacyNote
import me.meeshy.sdk.translation.TranslationQualityReporter
import me.meeshy.sdk.translation.TranslationRequest
import me.meeshy.sdk.translation.TranslationRequestCenter
import me.meeshy.sdk.translation.TranslationRequestLedger
import me.meeshy.sdk.translation.TranslationSheetLaw
import me.meeshy.sdk.translation.TranslationSuite
import me.meeshy.sdk.translation.TranslationUnderWay
import me.meeshy.sdk.translation.device.DeviceTranslationAvailability
import me.meeshy.sdk.translation.device.DeviceTranslationEngine
import me.meeshy.ui.component.bubble.BubbleContent
import org.junit.After
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.util.Locale

@OptIn(ExperimentalCoroutinesApi::class)
class ChatTranslationControllerTest {

    private val viewer = MeeshyUser(id = "me", username = "atabeth", systemLanguage = "fr", regionalLanguage = "es")

    private val posted: Locale = Locale.getDefault()

    @Before
    fun setUp() {
        // La langue du poste entre dans le prisme : elle ne doit pas décider de ce que cette suite lit.
        Locale.setDefault(Locale.FRENCH)
        // Les réglages sont un objet du processus : un modèle de vue d'une autre suite peut encore les suivre sur Main.
        Dispatchers.setMain(UnconfinedTestDispatcher())
        TranslationDisplaySettings.adoptInterfaceLanguage("fr")
    }

    @After
    fun tearDown() {
        TranslationDisplaySettings.reset()
        TranslationDisplaySettings.adoptInterfaceLanguage(null)
        Dispatchers.resetMain()
        Locale.setDefault(posted)
    }

    private fun hello(id: String = "m1", translations: List<String> = listOf("es"), content: String = "Hello there") = LocalMessage(
        ApiMessage(
            id = id, conversationId = "c1", senderId = "other", content = content, originalLanguage = "en",
            translations = translations.map { ApiTextTranslation(targetLanguage = it, translatedContent = "[$it]") },
        ),
    )

    private fun voice(translated: List<String> = emptyList(), isViewOnce: Boolean = false, transcribed: Boolean = true) = LocalMessage(
        ApiMessage(
            id = "v1", conversationId = "c1", senderId = "other", content = "", originalLanguage = "en", isViewOnce = isViewOnce,
            attachments = listOf(
                ApiMessageAttachment(
                    id = "a1", mimeType = "audio/mp4", fileUrl = "https://cdn.test/a1.m4a", isViewOnce = false, isBlurred = false,
                    transcription = if (transcribed) ApiAttachmentTranscription(text = "Hello", language = "en") else null,
                    translations = translated.associateWith { ApiAttachmentTranslation(url = "https://cdn.test/$it.mp3") },
                ),
            ),
        ),
    )

    private class Rig(
        val controller: ChatTranslationController,
        val flow: MutableStateFlow<ChatUiState>,
        val messages: MutableStateFlow<List<LocalMessage>>,
        val repo: MessageRepository,
        val requests: TranslationRequestCenter,
        val fetched: MutableList<String>,
        val ledger: MutableStateFlow<TranslationRequestLedger>,
        val sheetContentId: MutableStateFlow<String?>,
        val underWay: MutableStateFlow<Map<String, TranslationUnderWay>>,
        val translationReceived: MutableSharedFlow<TranslationEvent>,
        val edited: MutableSharedFlow<ApiMessage>,
        val quality: List<TranslationQualityReportBody>,
        val preferences: ConversationPreferenceActions,
    ) {
        val sheet: TranslationSheetLaw? get() = flow.value.translationSheet

        suspend fun reading(): ChatReading = controller.reading.first()
        suspend fun choices(): Map<String, String> = reading().choices
        fun messageTarget(id: String = "m1") = TranslationRequest.Target(TranslationRequest.Kind.MESSAGE, id)
    }

    private fun TestScope.rig(
        loaded: List<LocalMessage> = listOf(hello()),
        state: ChatUiState = ChatUiState(conversationId = "c1"),
        user: MeeshyUser? = viewer,
        devicePairs: Set<DeviceTranslationPair> = emptySet(),
    ): Rig {
        val flow = MutableStateFlow(state)
        val messages = MutableStateFlow(loaded)
        val repo = mockk<MessageRepository>(relaxed = true)
        val session = mockk<SessionRepository>()
        every { session.currentUser } returns MutableStateFlow(user)
        val translationReceived = MutableSharedFlow<TranslationEvent>()
        val edited = MutableSharedFlow<ApiMessage>()
        val socket = mockk<MessageSocketManager>()
        every { socket.translationReceived } returns translationReceived
        every { socket.messageEdited } returns edited
        val ledger = MutableStateFlow(TranslationRequestLedger())
        val sheetContentId = MutableStateFlow<String?>(null)
        val underWay = MutableStateFlow<Map<String, TranslationUnderWay>>(emptyMap())
        val requests = mockk<TranslationRequestCenter>(relaxed = true)
        every { requests.ledger } returns ledger
        every { requests.sheetContentId } returns sheetContentId
        every { requests.underWay("c1", any()) } returns underWay
        val told = mutableListOf<TranslationQualityReportBody>()
        every { requests.quality } returns TranslationQualityReporter(screenScope()) { told += it }
        val engine = mockk<DeviceTranslationEngine>()
        coEvery { engine.availability(any()) } answers {
            if (firstArg<DeviceTranslationPair>() in devicePairs) DeviceTranslationAvailability.READY else DeviceTranslationAvailability.UNSUPPORTED
        }
        val device = mockk<DeviceTranslator>()
        coEvery { device.translate(any(), any(), any()) } answers { "device:${thirdArg<String>()}" }
        val preferences = mockk<ConversationPreferenceActions>()
        coEvery { preferences.setTranslationDisplay(any(), any()) } returns PreferenceWrite.Queued
        val offerMemory = ConversationTranslationOfferMemory(InMemoryPreferenceSnapshotStore(), object : CacheClock { override fun nowMillis() = 0L })
        val fetched = mutableListOf<String>()
        val fetcher = mockk<MessageTranslationsFetcher>()
        coEvery { fetcher.fetch(any()) } answers { fetched += firstArg<String>(); 0 }
        val controller = ChatTranslationController(
            scope = screenScope(), state = ChatStateAccess(flow), messages = messages, messageRepository = repo,
            sessionRepository = session, messageSocketManager = socket, conversationId = "c1",
            services = ChatTranslationServices(requests, engine, device, fetcher, preferences, offerMemory),
        )
        return Rig(controller, flow, messages, repo, requests, fetched, ledger, sheetContentId, underWay, translationReceived, edited, told, preferences)
    }

    private fun Rig.verifyNothingAsked() {
        verify(exactly = 0) { requests.ask(any(), any(), any()) }
        verify(exactly = 0) { requests.follow(any(), any(), any(), any(), any()) }
    }

    // Montrer

    @Test
    fun `an incorrect translation is reported by its languages alone`() = runTest {
        val rig = rig()
        assertThat(rig.controller.incorrectReport("m1")).isNull()

        rig.controller.show("m1", "es")
        rig.controller.incorrectReport("m1")!!.invoke()
        advanceUntilIdle()

        assertThat(rig.quality).containsExactly(
            TranslationQualityReportBody("shown", "en", "es", "meeshy", "message"),
            TranslationQualityReportBody("incorrect", "en", "es", "meeshy", "message"),
        ).inOrder()
    }

    @Test
    fun `an encrypted thread says nothing about what is read`() = runTest {
        val rig = rig(state = ChatUiState(conversationId = "c1", encryptionMode = "e2ee"))

        rig.controller.show("m1", "es")
        rig.controller.show("m1", null)
        advanceUntilIdle()

        assertThat(rig.controller.incorrectReport("m1")).isNull()
        assertThat(rig.quality).isEmpty()
    }

    @Test
    fun `a version already there is shown without asking for anything`() = runTest {
        val r = rig()

        r.controller.show("m1", "es")

        assertThat(r.choices()).containsExactly("m1", "es")
        r.verifyNothingAsked()
    }

    @Test
    fun `the original pins the language the message was written in`() = runTest {
        TranslationDisplaySettings.adoptAccount("translated")
        val r = rig()

        r.controller.show("m1", null)

        assertThat(r.choices()).containsExactly("m1", "en")
        assertThat(r.controller.chosenLanguages()).containsExactly("m1", "en")
    }

    @Test
    fun `a missing language is chosen at once and asked for this message`() = runTest {
        val r = rig()

        r.controller.show("m1", "fr")

        assertThat(r.choices()).containsExactly("m1", "fr")
        verify(exactly = 1) { r.requests.ask(r.messageTarget(), "fr", TranslationPlace.Message("c1", "m1")) }
        assertThat(r.controller.chosenLanguages()).isEmpty()
    }

    @Test
    fun `a voice note asks for its track, not for a text it does not have`() = runTest {
        val r = rig(loaded = listOf(voice()))

        r.controller.show("v1", "fr")

        val piece = TranslationRequest.Target(TranslationRequest.Kind.ATTACHMENT, "a1")
        verify(exactly = 1) { r.requests.ask(piece, "fr", TranslationPlace.Message("c1", "v1")) }
        verify(exactly = 1) { r.requests.ask(any(), any(), any()) }
    }

    @Test
    fun `a voice note already spoken in the language asks for nothing`() = runTest {
        val r = rig(loaded = listOf(voice(translated = listOf("fr"))))

        r.controller.show("v1", "fr")

        assertThat(r.choices()).containsExactly("v1", "fr")
        r.verifyNothingAsked()
    }

    @Test
    fun `a message that is not loaded changes nothing`() = runTest {
        val r = rig()

        r.controller.show("ghost", "fr")

        assertThat(r.choices()).isEmpty()
        r.verifyNothingAsked()
    }

    @Test
    fun `#24663 the gesture of a run shows every message that can follow, and asks only for those that can be translated`() = runTest {
        val r = rig(loaded = listOf(hello(), hello("m2", translations = listOf("fr")), hello("s1", translations = emptyList(), content = "")))

        r.controller.showGroup(
            listOf(
                TranslationSuite.Member("m1", TranslationAction.Translate("fr", TranslationAction.State.REQUEST)),
                TranslationSuite.Member("m2", TranslationAction.Translate("fr", TranslationAction.State.READY)),
                TranslationSuite.Member("s1", TranslationAction.None),
            ),
            "fr",
        )

        assertThat(r.choices()).containsExactly("m1", "fr", "m2", "fr")
        verify(exactly = 1) { r.requests.ask(any(), any(), any()) }
    }

    @Test
    fun `#26433 the original of a run is given back to who is translated or was asked, never to who was read as is`() = runTest {
        val r = rig(loaded = listOf(hello(), hello("m2"), hello("m3")))
        r.controller.show("m1", "es")
        r.controller.show("m2", "fr")

        r.controller.showGroup(
            listOf(
                TranslationSuite.Member("m1", TranslationAction.ShowOriginal),
                TranslationSuite.Member("m2", TranslationAction.Translate("fr", TranslationAction.State.FAILED)),
                TranslationSuite.Member("m3", TranslationAction.Translate("fr", TranslationAction.State.REQUEST)),
            ),
            null,
        )

        assertThat(r.choices()).containsExactly("m1", "en", "m2", "en")
    }

    private fun bubble(id: String, action: TranslationAction, displayed: String? = null) = BubbleContent(
        messageId = id, text = "Hello", isOutgoing = false, isTranslated = false, originalText = null, senderName = "Bob",
        showSenderName = false, isEdited = false, isDeleted = false, createdAtIso = "2026-12-27T10:00:00Z",
        translation = action, originalLanguage = "en", displayedLanguage = displayed,
    )

    @Test
    fun `#26430 the gesture of a run is heard once, when the whole run is shown`() = runTest {
        val r = rig(loaded = listOf(hello(), hello("m2")))
        r.controller.start()
        val heard = mutableListOf<TranslationNews>()
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { r.controller.news.collect { heard += it } }
        val request = TranslationAction.Translate("fr", TranslationAction.State.REQUEST)
        val pending = TranslationAction.Translate("fr", TranslationAction.State.PENDING)
        fun paint(first: TranslationAction, second: TranslationAction) {
            val painted = listOf("m1" to first, "m2" to second).map { (id, action) -> bubble(id, action, "fr".takeIf { action == TranslationAction.ShowOriginal }) }
            r.flow.update { it.copy(messages = painted) }
            advanceUntilIdle()
        }
        paint(request, request)
        r.controller.noteShown(listOf("m1", "m2"))

        r.controller.showGroup(listOf(TranslationSuite.Member("m1", request), TranslationSuite.Member("m2", request)), "fr")
        paint(pending, pending)
        paint(TranslationAction.ShowOriginal, pending)
        paint(TranslationAction.ShowOriginal, TranslationAction.ShowOriginal)

        assertThat(heard).containsExactly(TranslationNews.Status(pending), TranslationNews.Shown("fr")).inOrder()
    }

    @Test
    fun `#26780 the flag of the message's own language is heard as the original`() = runTest {
        val r = rig(loaded = listOf(hello()))
        r.controller.start()
        val heard = mutableListOf<TranslationNews>()
        backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { r.controller.news.collect { heard += it } }

        r.controller.show("m1", "es")
        r.controller.show("m1", "en")
        advanceUntilIdle()

        assertThat(heard).containsExactly(TranslationNews.OriginalShown)
        assertThat(r.choices()).containsExactly("m1", "en")
    }

    private fun Rig.entry(at: String = "2027-01-15T08:00:00Z") = TranslationRequestLedger().begin(
        messageTarget(), "fr", TranslationPlace.Message("c1", "m1"), TranslationEngine.MEESHY, mayReachServer = true,
        nowMillis = Instant.parse(at).toEpochMilli(),
    )

    private suspend fun Rig.action(message: ApiMessage = hello().message) =
        reading().offerFor(message)!!.action(ContentKind.MESSAGE, "en", listOf("es"), choices()["m1"])

    @Test
    fun `#26426 a request kept offline waits for the network, a refused one offers to try again`() = runTest {
        val r = rig()
        r.controller.show("m1", "fr")

        r.underWay.value = mapOf("m1" to TranslationUnderWay.of(r.entry().entries.values.toList(), isOnline = false))
        assertThat(r.action()).isEqualTo(TranslationAction.Translate("fr", TranslationAction.State.WAITING))

        val refused = r.entry().let { it.settle(it.entries.keys.single(), TranslationRequest.Failure.TIMEOUT, nowMillis = 0L) }
        r.underWay.value = mapOf("m1" to TranslationUnderWay.of(refused.entries.values.toList(), isOnline = true))
        assertThat(r.action()).isEqualTo(TranslationAction.Translate("fr", TranslationAction.State.FAILED))
    }

    @Test
    fun `#26426 a request made before the last edit says nothing of the new text`() = runTest {
        val r = rig()
        r.underWay.value = mapOf("m1" to TranslationUnderWay.of(r.entry().entries.values.toList(), isOnline = true))

        val edited = hello().message.copy(editedAt = "2027-01-15T09:00:00Z")

        assertThat(r.reading().offerFor(edited)!!.requests).isEmpty()
        assertThat(r.reading().offerFor(hello().message)!!.requests).hasSize(1)
    }

    @Test
    fun `an edited message goes back to its original`() = runTest {
        val r = rig()
        r.controller.start()
        r.controller.show("m1", "es")
        advanceUntilIdle()

        r.edited.emit(hello().message)
        advanceUntilIdle()

        assertThat(r.choices()).isEmpty()
    }

    @Test
    fun `#26428 the sheet of a message switches the translation of its conversation`() = runTest {
        val r = rig()
        r.controller.start()
        r.controller.openSheet("m1")
        advanceUntilIdle()
        val setting = r.sheet?.setting

        assertThat(setting).isEqualTo(TranslationSheetLaw.Setting.Conversation(isOn = false, writes = "translated"))
        r.controller.changeSetting(setting!!)
        advanceUntilIdle()

        coVerify(exactly = 1) { r.preferences.setTranslationDisplay("c1", ConversationTranslationChoice.TRANSLATED) }
    }

    @Test
    fun `#26428 the switch follows the setting adopted elsewhere while the sheet is open`() = runTest {
        val r = rig()
        r.controller.start()
        r.controller.openSheet("m1")
        TranslationDisplaySettings.adoptConversations(mapOf("c1" to "translated"))
        advanceUntilIdle()

        assertThat(r.sheet?.setting).isEqualTo(TranslationSheetLaw.Setting.Conversation(isOn = true, writes = "inherit"))
    }

    @Test
    fun `#26427 the second suite translated by a gesture offers to translate the conversation, and a send takes it away`() = runTest {
        val r = rig(loaded = listOf(hello(), hello("m2")))
        r.controller.start()
        advanceUntilIdle()
        r.controller.visit.placeIs(onScreen = true)

        r.controller.show("m1", "es")
        assertThat(r.controller.visit.offer.value).isEqualTo(ConversationTranslationOffer.None)
        r.controller.show("m2", "es")
        assertThat(r.controller.visit.offer.value).isEqualTo(ConversationTranslationOffer.Offer)

        r.messages.value += LocalMessage(hello("mine").message, sendState = LocalSendState.SENDING)
        advanceUntilIdle()
        assertThat(r.controller.visit.offer.value).isEqualTo(ConversationTranslationOffer.None)
    }

    @Test
    fun `#26427 a guest has no setting to offer`() = runTest {
        val r = rig(loaded = listOf(hello(), hello("m2")), user = null)
        r.controller.start()
        advanceUntilIdle()
        r.controller.visit.placeIs(onScreen = true)

        r.controller.show("m1", "es")
        r.controller.show("m2", "es")

        assertThat(r.controller.visit.offer.value).isEqualTo(ConversationTranslationOffer.None)
    }

    // Ce qui a le droit de partir

    @Test
    fun `nothing of an end-to-end conversation is ever asked to the server`() = runTest {
        val r = rig(loaded = listOf(hello(), voice()), state = ChatUiState(conversationId = "c1", encryptionMode = "e2ee"))
        r.controller.start()
        advanceUntilIdle()

        r.controller.show("m1", "fr")
        r.controller.show("v1", "fr")
        r.controller.openSheet("m1")
        advanceUntilIdle()

        r.verifyNothingAsked()
        assertThat(r.fetched).isEmpty()
        assertThat(r.reading().offerFor(hello().message)?.canRequest).isFalse()
        assertThat(r.sheet?.refusal).isEqualTo(TranslationEngineDecision.Refusal.ENCRYPTED)
    }

    @Test
    fun `a view-once voice note is never asked for`() = runTest {
        val r = rig(loaded = listOf(voice(isViewOnce = true)))

        r.controller.show("v1", "fr")

        r.verifyNothingAsked()
        assertThat(r.controller.isClosedToReader("v1")).isTrue()
    }

    @Test
    fun `without an account nothing is offered nor asked`() = runTest {
        val r = rig(user = null)

        r.controller.show("m1", "fr")

        r.verifyNothingAsked()
        assertThat(r.reading().offerFor(hello().message)?.canRequest).isFalse()
    }

    @Test
    fun `an end-to-end text the device can translate stays in memory`() = runTest {
        val r = rig(state = ChatUiState(conversationId = "c1", encryptionMode = "e2ee"), devicePairs = setOf(DeviceTranslationPair("en", "fr")))
        r.controller.start()
        advanceUntilIdle()
        val translate = slot<suspend () -> Boolean>()
        every { r.requests.follow(any(), any(), any(), any(), capture(translate)) } returns Unit

        r.controller.show("m1", "fr")

        verify(exactly = 1) { r.requests.follow(r.messageTarget(), "fr", any(), false, any()) }
        assertThat(translate.captured()).isTrue()
        assertThat(r.reading().read(hello().message).translations.last().translatedContent).isEqualTo("device:fr")
        coVerify(exactly = 0) { r.repo.applyTranslation(any(), any(), any()) }
    }

    @Test
    fun `a clear text the device can translate is kept, and may go to Meeshy if the device gives up`() = runTest {
        val r = rig(devicePairs = setOf(DeviceTranslationPair("en", "fr")))
        r.controller.start()
        advanceUntilIdle()
        val translate = slot<suspend () -> Boolean>()
        every { r.requests.follow(any(), any(), any(), any(), capture(translate)) } returns Unit

        r.controller.show("m1", "fr")

        verify(exactly = 1) { r.requests.follow(r.messageTarget(), "fr", any(), true, any()) }
        assertThat(translate.captured()).isTrue()
        coVerify(exactly = 1) { r.repo.applyTranslation("m1", "fr", "device:fr") }
        assertThat(r.reading().deviceTexts).isEmpty()
    }

    // Ce qui arrive

    @Test
    fun `a translation frame is merged into the cache, a blank one is not`() = runTest {
        val r = rig()
        r.controller.start()
        advanceUntilIdle()

        r.translationReceived.emit(
            TranslationEvent(
                messageId = "m1",
                translations = listOf(
                    TranslationEntry(targetLanguage = "fr", translatedContent = "Bonjour"),
                    TranslationEntry(targetLanguage = "de", translatedContent = " "),
                ),
            ),
        )
        advanceUntilIdle()

        coVerify(exactly = 1) { r.repo.applyTranslation("m1", "fr", "Bonjour") }
        coVerify(exactly = 1) { r.repo.applyTranslation(any(), any(), any()) }
    }

    @Test
    fun `a finished request whose text is not here yet is read from the server`() = runTest {
        val r = rig()

        r.controller.translationArrived(entry("fr"))
        r.controller.translationArrived(entry("es"))

        assertThat(r.fetched).containsExactly("m1")
    }

    @Test
    fun `the language of a pill waits for its message to load`() = runTest {
        val r = rig(loaded = emptyList())
        r.controller.start()

        r.controller.display("fr", "m1")
        advanceUntilIdle()
        assertThat(r.choices()).isEmpty()

        r.messages.value = listOf(hello(translations = listOf("fr")))
        advanceUntilIdle()

        assertThat(r.choices()).containsExactly("m1", "fr")
        verify(exactly = 1) { r.requests.adopted("m1") }
    }

    @Test
    fun `only the messages on screen are shown to the reader`() = runTest {
        val r = rig()

        r.controller.noteShown(listOf("m1"))
        assertThat(r.controller.shows("m1")).isTrue()

        r.controller.noteShown(emptyList())
        assertThat(r.controller.shows("m1")).isFalse()
    }

    @Test
    fun `a screen that leaves lets its requests go on without it`() = runTest {
        val r = rig()
        r.controller.start()
        r.controller.stop()

        verify(exactly = 1) { r.requests.attach(r.controller) }
        verify(exactly = 1) { r.requests.detach(r.controller) }
    }

    // La feuille

    @Test
    fun `the sheet lists what is there, what is on its way and who will translate the rest`() = runTest {
        val r = rig(state = ChatUiState(conversationId = "c1", actionMessageId = "m1"))
        r.controller.start()
        r.ledger.value = TranslationRequestLedger().begin(r.messageTarget(), "de", TranslationPlace.Message("c1", "m1"), TranslationEngine.MEESHY, true, 0)

        r.controller.openSheet("m1")
        r.controller.show("m1", "es")
        advanceUntilIdle()

        val sheet = checkNotNull(r.sheet)
        assertThat(sheet.original?.language).isEqualTo("en")
        assertThat(sheet.available.map { it.language to it.isDisplayed }).containsExactly("es" to true)
        assertThat(sheet.running.map { it.language }).containsExactly("de")
        assertThat(sheet.suggested.map { it.language }).containsExactly("fr")
        assertThat(sheet.privacy).isEqualTo(TranslationPrivacyNote.MEESHY_SERVER)
        assertThat(r.flow.value.actionMessageId).isNull()
        assertThat(r.fetched).containsExactly("m1")

        r.controller.closeSheet()
        advanceUntilIdle()
        assertThat(r.sheet).isNull()
    }

    @Test
    fun `offline the sheet keeps what is there and offers nothing new`() = runTest {
        val r = rig(state = ChatUiState(conversationId = "c1", isOffline = true))
        r.controller.start()

        r.controller.openSheet("m1")
        advanceUntilIdle()

        assertThat(r.sheet?.available?.map { it.language }).containsExactly("es")
        assertThat(r.sheet?.refusal).isEqualTo(TranslationEngineDecision.Refusal.OFFLINE)
        assertThat(r.sheet?.suggested).isEmpty()
    }

    @Test
    fun `a voice note without its text can be transcribed from the sheet`() = runTest {
        val r = rig(loaded = listOf(voice(transcribed = false)))
        r.controller.start()

        r.controller.openSheet("v1")
        advanceUntilIdle()

        assertThat(r.sheet?.canTranscribe).isTrue()
    }

    @Test
    fun `the pill of a failure opens the sheet of its message once it is loaded`() = runTest {
        val r = rig(loaded = emptyList())
        r.controller.start()
        r.sheetContentId.value = "m1"
        advanceUntilIdle()
        assertThat(r.flow.value.translationSheetMessageId).isNull()

        r.messages.value = listOf(hello())
        advanceUntilIdle()

        assertThat(r.flow.value.translationSheetMessageId).isEqualTo("m1")
        verify(exactly = 1) { r.requests.sheetOpened("m1") }
    }

    private fun entry(language: String) = TranslationRequestLedger()
        .begin(TranslationRequest.Target(TranslationRequest.Kind.MESSAGE, "m1"), language, TranslationPlace.Message("c1", "m1"), TranslationEngine.MEESHY, true, 0)
        .entries.values.single()
}
