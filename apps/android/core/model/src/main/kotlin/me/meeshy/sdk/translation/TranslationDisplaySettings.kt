package me.meeshy.sdk.translation

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.Serializable

/**
 * **Ce que la personne et le serveur ont décidé de l'affichage des traductions (#26314).**
 *
 * Trois faits : le réglage du compte, celui de chaque conversation qui en a un, et les paires ouvertes par le serveur.
 * Les producteurs les y déposent ; tout ce qui affiche les lit par `ReaderPrism.displayed(…)`. Un fait absent rend
 * l'ORIGINAL. La déconnexion efface tout. Jumeau de `TranslationDisplayStore` (iOS).
 */
object TranslationDisplaySettings {

    data class Settings(
        val account: TranslationDisplay.Setting = TranslationDisplay.Setting.UNSET,
        val conversation: TranslationDisplay.Setting = TranslationDisplay.Setting.UNSET,
        val rules: List<TranslationDisplay.DefaultRule> = emptyList(),
    )

    /** Une paire telle que le serveur la sert ; `*` = tout contenu, tout moteur. */
    @Serializable
    data class ServedRule(val source: String, val target: String, val kind: String = ANY, val engine: String = ANY) {
        internal fun read(): TranslationDisplay.DefaultRule? {
            val readKind = if (kind == ANY) null else TranslationDisplay.ContentKind.of(kind) ?: return null
            val readEngine = if (engine == ANY) null else TranslationEngine.entries.firstOrNull { it.wire == engine } ?: return null
            return TranslationDisplay.DefaultRule(source, target, readKind, readEngine)
        }
    }

    /** Ce qui se range tel quel sur l'appareil ; [interfaceLanguage] vit avec l'application, jamais dans la copie. */
    @Serializable
    data class State(
        val account: String? = null,
        val conversations: Map<String, String> = emptyMap(),
        val rules: List<ServedRule> = emptyList(),
    ) {
        fun settings(conversationId: String? = null): Settings = Settings(
            account = TranslationDisplay.Setting.of(account),
            conversation = TranslationDisplay.Setting.of(conversationId?.let(conversations::get)),
            rules = readRules(),
        )

        /** Tout ou rien : une moitié de liste traduirait une partie que personne n'a choisie. */
        private fun readRules(): List<TranslationDisplay.DefaultRule> =
            rules.mapNotNull(ServedRule::read).takeIf { it.size == rules.size }.orEmpty()
    }

    private const val ANY = "*"

    private val mutableState = MutableStateFlow(State())
    val state: StateFlow<State> = mutableState.asStateFlow()

    private val mutableInterfaceLanguage = MutableStateFlow<String?>(null)

    /** La langue de l'interface, celle que « Voir en français » nomme. */
    val interfaceLanguage: StateFlow<String?> = mutableInterfaceLanguage.asStateFlow()

    fun settings(conversationId: String? = null): Settings = state.value.settings(conversationId)

    fun adopt(stored: State) = mutableState.update { stored }

    fun adoptAccount(display: String?) = mutableState.update { it.copy(account = display) }

    /** TOUTES les conversations qui portent un choix : une absente suit le réglage du compte, comme `inherit`. */
    fun adoptConversations(displays: Map<String, String>) =
        mutableState.update { it.copy(conversations = displays.filterValues { display -> display != INHERIT }) }

    fun adoptRules(rules: List<ServedRule>) = mutableState.update { it.copy(rules = rules) }

    fun adoptInterfaceLanguage(code: String?) = mutableInterfaceLanguage.update { code }

    /** Déconnexion : le compte suivant ne reprend aucun choix du précédent. */
    fun reset() = mutableState.update { State() }

    private val INHERIT = TranslationDisplay.Setting.INHERIT.wire
}
