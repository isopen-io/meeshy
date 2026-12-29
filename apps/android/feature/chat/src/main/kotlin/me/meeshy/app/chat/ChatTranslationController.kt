package me.meeshy.app.chat

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.conversation.LocalSendState
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.lang.LanguageCodeNormalizer
import me.meeshy.sdk.lang.PrismRank
import me.meeshy.sdk.lang.ReaderPrism
import me.meeshy.sdk.lang.displayed
import me.meeshy.sdk.model.conversationoptions.ConversationTranslationChoice
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.LanguageData
import me.meeshy.sdk.model.isAudio
import me.meeshy.sdk.model.translation.DeviceTranslationEligibility
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.sdk.socket.collectArrived
import me.meeshy.sdk.translation.TranslationContentHost
import me.meeshy.sdk.translation.TranslationDisplay.ContentKind
import me.meeshy.sdk.translation.TranslationDisplaySettings
import me.meeshy.sdk.translation.TranslationNews
import me.meeshy.sdk.translation.TranslationOffer
import me.meeshy.sdk.translation.TranslationPlace
import me.meeshy.sdk.translation.TranslationReading
import me.meeshy.sdk.translation.TranslationRequest
import me.meeshy.sdk.translation.TranslationRequestLedger
import me.meeshy.sdk.translation.TranslationSheetLaw
import me.meeshy.sdk.translation.TranslationSpeech
import me.meeshy.sdk.translation.TranslationSuite
import me.meeshy.ui.component.bubble.translatedLanguages
import java.util.Locale

/**
 * **La traduction d'un fil (#26314)** : la langue choisie sur chaque message, la demande de ce qui manque, et la feuille.
 *
 * L'original s'affiche ; « Voir en français » choisit une langue, « Voir l'original » épingle la langue d'origine. Ce qui
 * manque se demande à l'appareil quand il sait, sinon à Meeshy, et la demande vit dans [ChatTranslationServices.requests] :
 * elle survit à la feuille et à l'écran. Rien n'est demandé au serveur pour un message qu'il n'a pas le droit de lire.
 */
internal class ChatTranslationController(
    private val scope: CoroutineScope,
    private val state: ChatStateAccess,
    private val messages: StateFlow<List<LocalMessage>>,
    private val messageRepository: MessageRepository,
    private val sessionRepository: SessionRepository,
    private val messageSocketManager: MessageSocketManager,
    private val conversationId: String,
    /** `null` : rien ne se demande ici, ce qui est déjà là se montre. */
    private val services: ChatTranslationServices? = null,
) : TranslationContentHost {

    private val choices = MutableStateFlow<Map<String, String>>(emptyMap())
    private val deviceTexts = MutableStateFlow<Map<String, Map<String, String>>>(emptyMap())
    private val deviceTargets = MutableStateFlow<Map<String, Set<String>>>(emptyMap())

    /** Les langues choisies depuis une pilule, avant que leur message soit chargé. */
    private val awaited = MutableStateFlow<Map<String, String>>(emptyMap())
    private val shown = MutableStateFlow<Set<String>>(emptySet())

    private val offers: Flow<TranslationOffer> = combine(
        TranslationDisplaySettings.state, TranslationDisplaySettings.interfaceLanguage, sessionRepository.currentUser,
    ) { _, _, _ -> offer() }.distinctUntilChanged()

    private val accesses: Flow<ChatTranslationAccess> = combine(
        state.flow.map { it.encryptionMode to it.isEndToEnd }.distinctUntilChanged(), sessionRepository.currentUser, deviceTargets,
    ) { _, _, _ -> access() }.distinctUntilChanged()

    /** Ce que la projection des bulles lit. */
    val reading: Flow<ChatReading> = combine(
        choices, services?.requests?.underWay(conversationId, state.flow.map { !it.isOffline }.distinctUntilChanged()) ?: flowOf(emptyMap()),
        deviceTexts, offers, accesses, ::ChatReading,
    ).distinctUntilChanged()

    /** Ce que lit la première image d'un fil, avant que rien n'ait encore parlé : les gestes y sont déjà. */
    fun currentReading() = ChatReading(choices = choices.value, deviceTexts = deviceTexts.value, offer = offer(), access = access())

    /** Les langues dans lesquelles un message s'affiche ici de lui-même : vides, l'original. */
    fun displayedPrism(): List<String> = ReaderPrism.displayed(sessionRepository.currentUser.value, ContentKind.MESSAGE, conversationId)

    /** La langue sous les yeux de la personne, pour les seuls messages où elle a choisi. */
    fun chosenLanguages(): Map<String, String> = choices.value.filter { (id, language) ->
        messageOf(id)?.let { language isSame it.originalLanguage || language isIn it.translatedLanguages } == true
    }

    /** L'offre n'a pas encore été relue : elle passe pour déjà montrée, et ne paraît pas pour rien. */
    private var wasOffered = true

    /** Cette visite du fil, qui propose de tout traduire après une deuxième suite traduite d'un geste (#26427). */
    val visit = ChatTranslationVisit(scope, object : ChatTranslationVisit.Port {
        override fun settings() = TranslationDisplaySettings.settings(conversationId)
        override fun wasShown() = wasOffered
        override fun remember() {
            wasOffered = true
            val services = services ?: return
            val accountId = sessionRepository.currentUser.value?.id ?: return
            quietly { services.offerMemory.remember(conversationId, accountId) }
        }
        override suspend fun write(choice: ConversationTranslationChoice) = services?.writeDisplay(conversationId, choice) ?: true
    })

    private val speech = TranslationSpeech()

    /** Ce que donnent les gestes de ce fil, à dire une fois à voix haute (#26430). */
    val news: Flow<TranslationNews> = speech.news

    fun start() {
        scope.launch {
            state.flow.map { it.messages }.distinctUntilChanged().collect { bubbles ->
                speech.follow(isOnScreen = { ids -> ids.any(shown.value::contains) }) { ids -> ChatGroupBearers.speechStateOf(bubbles, ids) }
            }
        }
        scope.launch { TranslationDisplaySettings.state.collect { visit.settingsChanged() } }
        scope.launch { followSends() }
        quietly { readOfferMemory() }
        scope.launch { sheetLaws().collect { law -> state.update { it.copy(translationSheet = law) } } }
        scope.launch { messages.collect { adoptAwaited(it) } }
        scope.launch { followDeviceTargets() }
        services?.let { services -> scope.launch { followPillSheets(services) } }
        scope.launch {
            messageSocketManager.messageEdited.collectArrived { if (it.conversationId == conversationId) forget(it.id) }
        }
        scope.launch {
            /* `message:translation` ne porte pas de `conversationId` (#18069) : la portée vient du dépôt, indexé par
               `messageId`, où une traduction d'un message absent de ce fil ne fait rien. */
            messageSocketManager.translationReceived.collectArrived { event ->
                event.usable.forEach { messageRepository.applyTranslation(event.messageId, it.targetLanguage, it.translatedContent) }
            }
        }
        services?.requests?.attach(this)
    }

    /** L'écran s'en va : les demandes continuent, sans lui. */
    fun stop() {
        services?.requests?.detach(this)
    }

    /** Un texte modifié n'a plus de traduction : l'original revient. */
    private fun forget(messageId: String) {
        choices.update { it - messageId }
        deviceTexts.update { it - messageId }
    }

    // Montrer

    /** [language] `null`, ou celle du message (le drapeau d'origine d'un vocal, #26780) : l'original. Une langue qui manque se demande. */
    fun show(messageId: String, language: String?) {
        val origin = messageOf(messageId)?.originalLanguage
        speakOf(setOf(messageId), language?.takeUnless { it isSame origin })
        present(messageId, language)
    }

    /** Une suite est UN contenu : son geste ne se dit qu'une fois. */
    private fun speakOf(messageIds: Set<String>, language: String?) =
        speech.ask(language, messageIds, ChatGroupBearers.speechStateOf(state.value.messages, messageIds))

    private fun present(messageId: String, language: String?) {
        val message = messageOf(messageId) ?: return
        val chosen = language ?: message.originalLanguage ?: return
        noteReading(message, language)
        choices.update { it + (messageId to chosen) }
        if (language != null) requestWhatIsMissing(message, language)
        if (language != null) noteTranslated(message, language)
    }

    /** Un geste vient de montrer ou de demander cette version : la visite compte la suite de ce message. */
    private fun noteTranslated(message: ApiMessage, language: String) {
        val access = access()
        val isThere = language isIn message.translatedLanguages
        if (!access.isAccount || language isSame message.originalLanguage || !(isThere || access.mayTranslate(message, language))) return
        visit.translated(
            suite = ChatGroupBearers.suiteOf(state.value.messages, message.id).ifEmpty { listOf(message.id) },
            engine = ChatTranslationSheet.conversationEngine(
                message, messages.value.map { it.message }, access, offer().interfaceLanguage, isOnline = !state.value.isOffline,
            ),
        )
    }

    private suspend fun readOfferMemory() {
        val memory = services?.offerMemory ?: return
        val accountId = sessionRepository.currentUser.value?.id ?: return
        wasOffered = memory.wasShown(conversationId, accountId)
    }

    /** Tout ce qui part (texte, vocal, média, sticker) retire l'offre : un message en cours d'envoi que ce fil n'avait pas. */
    private suspend fun followSends() {
        val seen = HashSet<String>()
        messages.collect { loaded ->
            val sending = loaded.filter { it.sendState == LocalSendState.SENDING }.map { it.message.id }
            if (seen.addAll(sending)) visit.tell(ChatTranslationVisit.Gesture.SENT)
        }
    }

    /**
     * Le geste d'une rangée plate vaut pour toute la suite (#24663) : chacun prend la version que SA propre action propose
     * (`TranslationSuite.follows`). « Voir l'original » retire aussi le choix de qui n'a pas abouti ; un message que la
     * personne sait lire, ou voilé, ne bouge pas.
     */
    fun showGroup(members: List<TranslationSuite.Member>, language: String?) {
        val followers = members.filter { TranslationSuite.follows(it.action, isChosen = it.id in choices.value, tapped = language) }.map { it.id }
        speakOf(followers.toSet(), language)
        followers.forEach { present(it, language) }
    }

    private fun requestWhatIsMissing(message: ApiMessage, language: String) {
        val requests = services?.requests ?: return
        val access = access()
        if (!access.mayTranslate(message, language) || language isSame message.originalLanguage) return
        val place = TranslationPlace.Message(conversationId, message.id)
        val hasText = message.translations.any { it.targetLanguage isSame language && it.translatedContent.isNotBlank() }
        if (message.content.isNotBlank() && !hasText) requestText(message, language, place, access)
        if (!access.serverReads(message)) return
        message.attachments.filter { it.isAudio }.forEach { piece ->
            val isSpoken = language isSame (piece.transcription?.language ?: message.originalLanguage)
            val isThere = piece.translations.orEmpty().any { (code, track) -> code isSame language && !track.url.isNullOrBlank() }
            if (!isSpoken && !isThere) requests.ask(TranslationRequest.Target(TranslationRequest.Kind.ATTACHMENT, piece.id), language, place)
        }
    }

    private fun requestText(message: ApiMessage, language: String, place: TranslationPlace, access: ChatTranslationAccess) {
        val services = services ?: return
        val target = TranslationRequest.Target(TranslationRequest.Kind.MESSAGE, message.id)
        val serverReads = access.serverReads(message)
        if (!access.deviceTranslates(message, language)) {
            if (serverReads) services.requests.ask(target, language, place)
            return
        }
        services.requests.follow(target, language, place, mayLeaveDevice = serverReads) {
            val text = services.translateOnDevice(message.content, message.originalLanguage.orEmpty(), language) ?: return@follow false
            if (serverReads) {
                messageRepository.applyTranslation(message.id, language, text)
            } else {
                deviceTexts.update { it + (message.id to (it[message.id].orEmpty() + (language to text))) }
            }
            true
        }
    }

    // La qualité

    /** Rien ne se dit d'un message que le serveur ne lit pas, ni d'un message protégé. */
    private fun mayTellQuality(message: ApiMessage): Boolean =
        access().serverReads(message) && DeviceTranslationEligibility.isUnprotected(message)

    private fun kindOf(message: ApiMessage) = if (message.content.isNotBlank()) ContentKind.MESSAGE else ContentKind.VOICE

    /** La langue de la traduction affichée ; `null` pour l'original. */
    private fun displayedTranslation(message: ApiMessage, choice: String?, offer: TranslationOffer): String? {
        val languages = message.translatedLanguages
        val displayed = offer.standingChoice(choice, message.originalLanguage, languages)
            ?: PrismRank.admissible(displayedPrism(), message.originalLanguage).firstOrNull { it isSame message.originalLanguage || it isIn languages }
        return displayed?.takeUnless { it isSame message.originalLanguage }
    }

    private fun noteReading(message: ApiMessage, language: String?) {
        if (!mayTellQuality(message)) return
        services?.requests?.quality?.note(
            contentId = message.id, kind = kindOf(message), originalLanguage = message.originalLanguage,
            from = displayedTranslation(message, choices.value[message.id], offer()), to = language,
            isThere = language == null || language isSame message.originalLanguage || language isIn message.translatedLanguages,
        )
    }

    /** « Traduction incorrecte » ; `null` quand rien ne peut se signaler. */
    fun incorrectReport(messageId: String): (() -> Unit)? {
        val quality = services?.requests?.quality ?: return null
        val message = messageOf(messageId)?.takeIf(::mayTellQuality) ?: return null
        val language = displayedTranslation(message, choices.value[messageId], offer()) ?: return null
        return { quality.reportIncorrect(TranslationReading(messageId, kindOf(message), message.originalLanguage, language)) }
    }

    // La feuille

    fun openSheet(messageId: String) {
        val message = messageOf(messageId) ?: return
        state.update { it.copy(translationSheetMessageId = messageId, actionMessageId = null) }
        val services = services ?: return
        if (access().serverReads(message)) quietly { services.fetchTranslations(messageId) } else quietly { readDeviceTargets(services, message) }
    }

    fun closeSheet() = state.update { it.copy(translationSheetMessageId = null) }

    /** L'interrupteur en tête de la feuille (#26428) : la loi dit ce qui s'écrit. */
    fun changeSetting(setting: TranslationSheetLaw.Setting) {
        val services = services ?: return
        if (setting !is TranslationSheetLaw.Setting.Conversation) return
        scope.launch { services.writeDisplay(conversationId, ConversationTranslationChoice.of(setting.writes)) }
    }

    private suspend fun followPillSheets(services: ChatTranslationServices) {
        combine(services.requests.sheetContentId, messages) { id, _ -> id?.takeIf { messageOf(it) != null } }
            .distinctUntilChanged()
            .collect { id ->
                if (id == null) return@collect
                openSheet(id)
                services.requests.sheetOpened(id)
            }
    }

    private fun sheetLaws(): Flow<TranslationSheetLaw?> = combine(
        state.flow.map { Triple(it.translationSheetMessageId, it.isOffline, it.isEndToEnd) }.distinctUntilChanged(),
        messages, services?.requests?.ledger ?: flowOf(TranslationRequestLedger()), reading,
    ) { (id, isOffline, _), _, ledger, reading ->
        id?.let(::messageOf)?.let { sheetLaw(reading.read(it), ledger, reading, isOnline = !isOffline) }
    }.distinctUntilChanged()

    private fun sheetLaw(message: ApiMessage, ledger: TranslationRequestLedger, reading: ChatReading, isOnline: Boolean): TranslationSheetLaw {
        val serverReads = reading.access.serverReads(message)
        val languages = message.translatedLanguages
        val offer = reading.offerFor(message) ?: offer()
        return TranslationSheetLaw.resolve(
            TranslationSheetLaw.Input(
                originalLanguage = message.originalLanguage,
                displayedLanguage = displayedTranslation(message, reading.choices[message.id], offer),
                availableLanguages = languages,
                requests = ledger.requestsFor(message.id).filter { it.requestedAt >= message.editedAt.orEmpty() }.map(TranslationSheetLaw::Request),
                interfaceLanguage = offer.interfaceLanguage,
                profileLanguages = offer.readerLanguages,
                supportedLanguages = if (serverReads) {
                    LanguageData.serverTranslationCodes
                } else {
                    LanguageData.serverTranslationCodes.filter { reading.access.deviceTranslates(message, it) }
                },
                engine = ChatTranslationSheet.engine(message, reading.access, offer.interfaceLanguage, isOnline),
                transcript = ChatTranslationSheet.transcript(message, serverReads),
                setting = TranslationSheetLaw.SettingContext.Conversation(
                    conversationDisplay = offer.settings.conversation,
                    accountDisplay = offer.settings.account,
                    hasAccount = reading.access.isAccount,
                ),
            ),
        )
    }

    // Les demandes : TranslationContentHost

    /** Les messages que le fil montre ; vide quand il n'est plus à l'écran. */
    fun noteShown(messageIds: Collection<String>) = shown.update { messageIds.toSet() }

    override fun shows(contentId: String): Boolean = contentId in shown.value

    override fun isClosedToReader(contentId: String): Boolean =
        messageOf(contentId)?.let { !DeviceTranslationEligibility.isUnprotected(it) } == true

    override suspend fun translationArrived(entry: TranslationRequestLedger.Entry) {
        val message = messageOf(entry.contentId) ?: return
        if (entry.request.target.kind != TranslationRequest.Kind.MESSAGE || !access().serverReads(message)) return
        if (entry.request.targetLanguage !in message.translatedLanguages) services?.fetchTranslations(message.id)
    }

    override fun display(language: String, contentId: String) {
        awaited.update { it + (contentId to language) }
        adoptAwaited(messages.value)
    }

    private fun adoptAwaited(loaded: List<LocalMessage>) {
        val waiting = awaited.value.takeIf { it.isNotEmpty() } ?: return
        loaded.map { it.message.id }.filter { it in waiting }.forEach { id ->
            choices.update { it + (id to waiting.getValue(id)) }
            awaited.update { it - id }
            services?.requests?.adopted(id)
        }
    }

    // Les faits

    private fun messageOf(id: String): ApiMessage? = messages.value.firstOrNull { it.message.id == id }?.message

    private fun offer() = TranslationOffer(
        settings = TranslationDisplaySettings.settings(conversationId),
        interfaceLanguage = TranslationDisplaySettings.interfaceLanguage.value ?: Locale.getDefault().language,
        readerLanguages = ReaderPrism.resolve(sessionRepository.currentUser.value ?: EmptyContentPreferences, Locale.getDefault()),
    )

    private fun access() = ChatTranslationAccess(
        encryptionMode = state.value.encryptionMode,
        isEndToEnd = state.value.isEndToEnd,
        isAccount = sessionRepository.currentUser.value != null,
        deviceTargets = deviceTargets.value,
    )

    /** Ce que l'appareil sait faire des langues de ce fil vers celle de l'interface : « Voir en … » n'est proposé que s'il sait. */
    private suspend fun followDeviceTargets() {
        val services = services ?: return
        combine(
            messages.map { loaded -> loaded.mapNotNullTo(LinkedHashSet()) { it.message.originalLanguage?.normalized() } }.distinctUntilChanged(),
            offers.map { it.interfaceLanguage.normalized() }.distinctUntilChanged(),
        ) { sources, target -> sources to target }.collect { (sources, target) ->
            sources.forEach { source -> addDeviceTargets(source, services.readyTargets(source, listOf(target))) }
        }
    }

    private suspend fun readDeviceTargets(services: ChatTranslationServices, message: ApiMessage) {
        val source = message.originalLanguage?.normalized() ?: return
        addDeviceTargets(source, services.readyTargets(source, LanguageData.serverTranslationCodes))
    }

    private fun addDeviceTargets(source: String, targets: Set<String>) {
        if (targets.isNotEmpty()) deviceTargets.update { it + (source to (it[source].orEmpty() + targets)) }
    }

    /** Une lecture de confort : sans réseau, ce qui est déjà là reste. */
    private fun quietly(read: suspend () -> Unit) {
        scope.launch {
            try {
                read()
            } catch (cancellation: CancellationException) {
                throw cancellation
            } catch (_: Exception) {
                Unit
            }
        }
    }
}

private fun String.normalized(): String = LanguageCodeNormalizer.normalizeForDedup(this)

private infix fun String.isSame(other: String?): Boolean = other != null && normalized() == other.normalized()

private infix fun String.isIn(languages: List<String>): Boolean = languages.any { it isSame this }
