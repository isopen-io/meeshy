package me.meeshy.app.feed

import androidx.compose.runtime.Immutable
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.lang.LanguageCodeNormalizer
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.lang.ReaderPrism
import me.meeshy.sdk.lang.displayed
import me.meeshy.sdk.model.LanguageData
import me.meeshy.sdk.outbox.OutboxIds
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.translation.TranslatableContent
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.sdk.translation.TranslationContentHost
import me.meeshy.sdk.translation.TranslationDisplaySettings
import me.meeshy.sdk.translation.TranslationEngineDecision
import me.meeshy.sdk.translation.TranslationNews
import me.meeshy.sdk.translation.TranslationOffer
import me.meeshy.sdk.translation.TranslationReading
import me.meeshy.sdk.translation.TranslationPlace
import me.meeshy.sdk.translation.TranslationRequest
import me.meeshy.sdk.translation.TranslationRequestCenter
import me.meeshy.sdk.translation.TranslationRequestLedger
import me.meeshy.sdk.translation.TranslationSheetLaw
import me.meeshy.sdk.translation.TranslationSpeech
import me.meeshy.sdk.translation.TranslationUnderWay

/** Une version qui vient d'arriver du serveur pour un texte social. */
data class SocialTranslationArrival(val target: TranslationRequest.Target, val language: String, val text: String)

/** La version servie d'un texte : [language] `null`, l'original. Pour une voix, [text] est l'adresse de la piste. */
@Immutable
data class SocialVersion(val text: String, val language: String?)

/** Ce qu'une rangée montre d'un contenu : son texte dans la version lue, et ce qu'elle propose dessous. */
@Immutable
data class SocialTranslationView(
    val text: String,
    /** La langue de la version montrée ; `null` : l'original. */
    val language: String? = null,
    /** La version de chaque texte ou voix qui suit ce contenu. */
    val companions: Map<TranslationRequest.Target, SocialVersion> = emptyMap(),
    val action: TranslationAction = TranslationAction.None,
    /** La feuille a quelque chose à dire de ce contenu. */
    val canExplore: Boolean = false,
    /** La personne a choisi cette version ; faux : ses réglages décident. */
    val isChosen: Boolean = false,
    /** La langue choisie, quand sa version n'est pas encore ici et que rien ne la prépare. */
    val missing: String? = null,
)

/** Le contenu dont la feuille est ouverte, et les textes qui suivent son choix. */
@Immutable
data class SocialTranslationSheetSubject(val content: TranslatableContent, val companions: List<TranslatableContent> = emptyList())

/**
 * **La traduction des publications, réels, commentaires et légendes (#26315)** : la langue choisie sur chacun, la demande de
 * ce qui manque, les versions arrivées et la feuille. Un choix vaut partout où ce contenu paraît, que l'écran qui le porte
 * écoute le serveur ou non. Jumeau de `SocialTranslation.swift`.
 *
 * Une légende partage l'adresse de sa publication : le choix fait sur l'une vaut pour l'autre.
 */
class SocialTranslations(
    private val scope: CoroutineScope,
    private val reader: StateFlow<LanguageResolver.ContentLanguagePreferences?> = MutableStateFlow(null),
    /** `null` : rien ne se demande ici, ce qui est déjà là se montre. */
    private val requests: TranslationRequestCenter? = null,
    private val arrivals: Flow<SocialTranslationArrival> = emptyFlow(),
    private val isOnline: Flow<Boolean> = flowOf(true),
    private val reread: suspend (TranslatableContent, String) -> String? = { _, _ -> null },
    /** Écrit le réglage : celui du compte, ou celui de la conversation dont l'identifiant est donné. */
    private val writeSetting: suspend (TranslationSheetLaw.Setting, String?) -> Unit = { _, _ -> },
) : TranslationContentHost, PerAccountCache {

    /** La version choisie d'un contenu ; [language] `null` : l'original. */
    private data class Choice(val language: String?)

    /** Les versions arrivées d'un texte ; un texte modifié les rend périmées. */
    private data class Held(val text: String, val versions: Map<String, String> = emptyMap())

    private data class Known(val choices: Map<String, Choice> = emptyMap(), val held: Map<TranslationRequest.Target, Held> = emptyMap())

    private data class Shown(val content: TranslatableContent, val places: Int)

    private val known = MutableStateFlow(Known())
    private val shown = MutableStateFlow<Map<TranslationRequest.Target, Shown>>(emptyMap())

    /** Les langues choisies depuis une pilule, avant que leur contenu soit à l'écran. */
    private val awaited = MutableStateFlow<Map<String, String>>(emptyMap())
    private val mutableSheet = MutableStateFlow<SocialTranslationSheetSubject?>(null)
    val sheet: StateFlow<SocialTranslationSheetSubject?> = mutableSheet

    private val ledger: StateFlow<TranslationRequestLedger> = requests?.ledger ?: MutableStateFlow(TranslationRequestLedger())

    /** Le dernier état du réseau : une demande qui attend de partir le dit (#26426). */
    private val online = MutableStateFlow(true)

    /** Tout ce qui change ce qu'une rangée montre. */
    private val changes: Flow<Unit> = combine(
        combine(known, ledger, online) { _, _, _ -> },
        TranslationDisplaySettings.state, TranslationDisplaySettings.interfaceLanguage, reader,
    ) { _, _, _, _ -> }

    private val speech = TranslationSpeech()

    /** Ce que donnent les gestes sur les contenus sociaux, à dire une fois à voix haute (#26430). */
    val news: Flow<TranslationNews> = speech.news

    private fun speechStateOf(targetIds: Set<String>): TranslationSpeech.State? =
        shown.value.values.firstOrNull { it.content.target.id in targetIds }?.let { view(it.content) }?.let { TranslationSpeech.State(it.action, it.language) }

    fun start() {
        scope.launch { isOnline.collect { online.value = it } }
        requests?.attach(this)
        scope.launch { arrivals.collect(::keep) }
        scope.launch { changes.collect { speech.follow(isOnScreen = { speechStateOf(it) != null }, state = ::speechStateOf) } }
        requests?.let { center -> scope.launch { followPillSheets(center) } }
    }

    // Ce que la rangée montre

    fun view(content: TranslatableContent, companions: List<TranslatableContent> = emptyList()): SocialTranslationView {
        val current = content.adding(arrivedOf(content))
        val offer = offerFor(content)
        val language = displayedLanguage(current, offer)
        val choice = known.value.choices[content.place.contentId]
        return SocialTranslationView(
            text = current.textIn(language),
            language = language,
            companions = companions.associate { it.target to version(it) },
            action = current.action(chosenOf(content), offer),
            canExplore = content.hasText && (offer.canRequest || current.translations.isNotEmpty()),
            isChosen = choice != null,
            missing = choice?.language?.takeIf { !offer.isUnderWay(it) && current.isMissing(it) },
        )
    }

    fun views(content: TranslatableContent, companions: List<TranslatableContent> = emptyList()): Flow<SocialTranslationView> =
        changes.map { view(content, companions) }.distinctUntilChanged()

    private fun version(content: TranslatableContent): SocialVersion {
        val current = content.adding(arrivedOf(content))
        val language = displayedLanguage(current, offerFor(content))
        return SocialVersion(current.textIn(language), language)
    }

    private fun displayedLanguage(current: TranslatableContent, offer: TranslationOffer): String? {
        val choice = known.value.choices[current.place.contentId]
        if (choice != null && choice.language == null) return null
        return current.displayedLanguage(chosenOf(current), offer, ReaderPrism.displayed(reader.value, current.kind))
    }

    private fun chosenOf(content: TranslatableContent): String? =
        known.value.choices[content.place.contentId]?.let { it.language ?: content.originalLanguage }

    /** Ce qui est arrivé pour CE texte : une version de l'ancien ne se montre pas sous le nouveau. */
    private fun arrivedOf(content: TranslatableContent): Map<String, String> =
        known.value.held[content.target]?.takeIf { it.text == content.text }?.versions.orEmpty()

    private fun offerFor(content: TranslatableContent): TranslationOffer {
        val news = TranslationUnderWay.of(ledger.value.entries.values.filter { it.request.target == content.target }, online.value)
        return TranslationOffer(
            settings = TranslationDisplaySettings.settings(null),
            interfaceLanguage = TranslationDisplaySettings.interfaceLanguage.value ?: Locale.getDefault().language,
            readerLanguages = ReaderPrism.resolve(reader.value ?: EmptyContentPreferences, Locale.getDefault()),
            canRequest = mayRequest(content),
            requests = news.requests,
            isOnline = news.isOnline,
        )
    }

    /** Un contenu protégé ne se traduit pas, une publication pas encore partie n'existe pas chez le serveur. */
    private fun mayRequest(content: TranslatableContent): Boolean =
        requests != null && reader.value != null && content.hasText && content.isRequestable && !content.isProtected &&
            !OutboxIds.isCmid(content.target.id) && !OutboxIds.isCmid(content.place.contentId)

    // Choisir

    /** [language] `null` : l'original. Une version qui manque se demande à Meeshy, pour le texte et pour [companions]. */
    fun show(content: TranslatableContent, language: String?, companions: List<TranslatableContent> = emptyList()) {
        noteReading(content, language)
        speech.ask(language, setOf(content.target.id), speechStateOf(setOf(content.target.id)))
        known.update { it.copy(choices = it.choices + (content.place.contentId to Choice(language))) }
        if (language == null) return
        (listOf(content) + companions).distinctBy { it.target }.forEach { text ->
            hold(text)
            if (mayRequest(text) && text.adding(arrivedOf(text)).isMissing(language)) requests?.ask(text.target, language, text.place)
        }
    }

    private fun noteReading(content: TranslatableContent, language: String?) {
        if (content.isProtected) return
        val current = content.adding(arrivedOf(content))
        requests?.quality?.note(
            contentId = content.target.id, kind = content.kind, originalLanguage = content.originalLanguage,
            from = displayedLanguage(current, offerFor(content)), to = language,
            isThere = language == null || !current.isMissing(language),
        )
    }

    /** « Traduction incorrecte » ; `null` devant l'original et devant un contenu protégé. */
    fun incorrectReport(content: TranslatableContent): (() -> Unit)? {
        val quality = requests?.quality?.takeUnless { content.isProtected } ?: return null
        val shownNow = shown.value[content.target]?.content ?: content
        val language = displayedLanguage(shownNow.adding(arrivedOf(shownNow)), offerFor(shownNow)) ?: return null
        return { quality.reportIncorrect(TranslationReading(content.target.id, content.kind, content.originalLanguage, language)) }
    }

    private fun hold(content: TranslatableContent) = known.update { state ->
        if (state.held[content.target]?.text == content.text) state else state.copy(held = state.held + (content.target to Held(content.text)))
    }

    // Suivre ce qui est à l'écran

    fun appear(content: TranslatableContent) {
        shown.update { it + (content.target to Shown(content, (it[content.target]?.places ?: 0) + 1)) }
        forgetIfEdited(content)
        val contentId = content.place.contentId
        val language = awaited.value[contentId] ?: return
        awaited.update { it - contentId }
        adopt(contentId, language)
    }

    fun leave(content: TranslatableContent) = shown.update { current ->
        val places = (current[content.target]?.places ?: return@update current) - 1
        if (places <= 0) current - content.target else current + (content.target to current.getValue(content.target).copy(places = places))
    }

    /** Un texte modifié rend ses versions périmées : le choix fait dessus tombe avec elles. */
    private fun forgetIfEdited(content: TranslatableContent) = known.update { state ->
        val previous = state.held[content.target]
        if (previous == null || previous.text == content.text) return@update state
        state.copy(choices = if (content.isCompanion) state.choices else state.choices - content.place.contentId, held = state.held - content.target)
    }

    private fun keep(arrival: SocialTranslationArrival) {
        val content = shown.value[arrival.target]?.content ?: return
        if (content.isProtected || arrival.text.isBlank()) return
        known.update { state ->
            val held = state.held[arrival.target]?.takeIf { it.text == content.text } ?: Held(content.text)
            state.copy(held = state.held + (arrival.target to held.copy(versions = held.versions + (arrival.language to arrival.text))))
        }
    }

    // La feuille

    fun openSheet(content: TranslatableContent, companions: List<TranslatableContent> = emptyList()) {
        mutableSheet.value = SocialTranslationSheetSubject(content, companions)
    }

    fun closeSheet() {
        mutableSheet.value = null
    }

    fun sheetLaws(content: TranslatableContent): Flow<TranslationSheetLaw> =
        combine(changes, isOnline, shown) { _, online, contents -> sheetLaw(contents[content.target]?.content ?: content, online) }
            .distinctUntilChanged()

    internal fun sheetLaw(content: TranslatableContent, isOnline: Boolean): TranslationSheetLaw {
        val current = content.adding(arrivedOf(content))
        val offer = offerFor(content)
        return TranslationSheetLaw.resolve(
            TranslationSheetLaw.Input(
                originalLanguage = content.originalLanguage,
                displayedLanguage = displayedLanguage(current, offer),
                availableLanguages = current.translations.keys.sorted(),
                requests = ledger.value.requestsFor(content.target).map(TranslationSheetLaw::Request),
                interfaceLanguage = offer.interfaceLanguage,
                profileLanguages = offer.readerLanguages,
                supportedLanguages = if (offer.canRequest) LanguageData.serverTranslationCodes else emptyList(),
                engine = engineFor(content, offer.canRequest, isOnline),
                setting = settingContext(content),
            ),
        )
    }

    /** Un texte d'une conversation se règle avec elle ; un post, un commentaire, un réel ou une story, avec le compte. */
    private fun settingContext(content: TranslatableContent): TranslationSheetLaw.SettingContext {
        val conversationId = content.conversationId
        val settings = TranslationDisplaySettings.settings(conversationId)
        val hasAccount = reader.value != null
        return if (conversationId == null) {
            TranslationSheetLaw.SettingContext.Account(settings.account, hasAccount)
        } else {
            TranslationSheetLaw.SettingContext.Conversation(settings.conversation, settings.account, hasAccount)
        }
    }

    /** L'interrupteur en tête de la feuille (#26428) : la loi dit ce qui s'écrit. */
    fun changeSetting(setting: TranslationSheetLaw.Setting, content: TranslatableContent) {
        scope.launch { writeSetting(setting, content.conversationId) }
    }

    private val TranslatableContent.conversationId: String? get() = (place as? TranslationPlace.Message)?.conversationId

    private fun engineFor(content: TranslatableContent, canRequest: Boolean, isOnline: Boolean): TranslationEngineDecision =
        if (!canRequest && !content.isProtected) {
            TranslationEngineDecision.Available
        } else {
            TranslationEngineDecision.resolve(
                TranslationEngineDecision.Input(
                    available = false,
                    automatic = false,
                    encryptionMode = null,
                    isProtected = content.isProtected,
                    isDeleted = false,
                    device = TranslationEngineDecision.DeviceCapability.UNSUPPORTED,
                    isOnline = isOnline,
                ),
            )
        }

    /** La pilule d'un échec mène ici, à la feuille du contenu qui a échoué, dès qu'il est à l'écran. */
    private suspend fun followPillSheets(center: TranslationRequestCenter) {
        combine(center.sheetContentId, shown) { id, contents ->
            val texts = contents.values.map { it.content }.filter { it.place.contentId == id }.sortedBy { it.isCompanion }
            texts.firstOrNull(::hasFailed) ?: texts.firstOrNull()
        }.distinctUntilChanged().collect { content ->
            if (content == null) return@collect
            openSheet(content)
            center.sheetOpened(content.place.contentId)
        }
    }

    private fun hasFailed(content: TranslatableContent): Boolean =
        ledger.value.requestsFor(content.target).any { it.state == TranslationRequest.State.FAILED }

    // Les demandes : TranslationContentHost

    override fun shows(contentId: String): Boolean = shown.value.values.any { it.content.place.contentId == contentId }

    override fun isClosedToReader(contentId: String): Boolean =
        shown.value.values.any { it.content.place.contentId == contentId && it.content.isProtected }

    override fun display(language: String, contentId: String) {
        if (shows(contentId)) adopt(contentId, language) else awaited.update { it + (contentId to language) }
    }

    private fun adopt(contentId: String, language: String) {
        known.update { it.copy(choices = it.choices + (contentId to Choice(language))) }
        requests?.adopted(contentId)
    }

    /** Le serveur donne d'ordinaire la version juste avant de conclure ; quand l'app l'a manquée, elle se relit. */
    override suspend fun translationArrived(entry: TranslationRequestLedger.Entry) {
        val language = entry.request.targetLanguage
        if (shown.value[entry.request.target] == null) return
        delay(ARRIVAL_GRACE_MILLIS)
        val content = shown.value[entry.request.target]?.content ?: return
        if (!content.adding(arrivedOf(content)).isMissing(language)) return
        val text = reread(content, language) ?: return
        if (shown.value[content.target]?.content?.text == content.text) keep(SocialTranslationArrival(content.target, language, text))
    }

    override suspend fun clear() {
        known.value = Known()
        awaited.value = emptyMap()
        closeSheet()
    }

    /** Une légende ou une voix : elle suit le texte qui la porte. */
    private val TranslatableContent.isCompanion: Boolean
        get() = target.kind == TranslationRequest.Kind.MEDIA_CAPTION || target.kind == TranslationRequest.Kind.POST_MEDIA

    companion object {
        const val ARRIVAL_GRACE_MILLIS: Long = 800

        /** La version de [language] dans une carte servie, quelle que soit l'écriture de son code. */
        internal fun Map<String, String>.versionIn(language: String): String? {
            val key = LanguageCodeNormalizer.normalizeForDedup(language)
            return entries.firstOrNull { LanguageCodeNormalizer.normalizeForDedup(it.key) == key }?.value?.takeIf(String::isNotBlank)
        }
    }
}
