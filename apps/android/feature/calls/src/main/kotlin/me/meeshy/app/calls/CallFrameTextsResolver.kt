package me.meeshy.app.calls

import java.text.DateFormat
import java.util.Date
import java.util.Locale
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.Flow
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.call.CallHeaderNames
import me.meeshy.sdk.model.call.frames.CallFrameCallContext
import me.meeshy.sdk.model.call.frames.CallFrameConversationInfo
import me.meeshy.sdk.model.call.frames.CallFrameTexts
import me.meeshy.sdk.model.call.frames.CallFrameTextsRule
import me.meeshy.sdk.theme.accentColorPalette

/**
 * Ce qu'un cadre écrit hors des visages, résolu pour l'appel en cours (miroir de iOS `CallFrameTextsResolver`,
 * #8743, #13687). **CACHE-FIRST** : le nom du groupe, son type et son accent viennent de la conversation en
 * cache ; à défaut, de ce que l'appel sait déjà. Aucune requête ne part d'ici.
 *
 * Un groupe rangé dans le Kernel sort d'ici sans son nom ni sa couleur (#26800) : l'en-tête, l'appel réduit, les photos et
 * les montages les lisent tous ici. Un tête-à-tête reste entier : c'est la personne à qui l'on parle.
 */
@Singleton
class CallFrameTextsResolver internal constructor(
    private val cached: suspend (String) -> ApiConversation?,
    private val now: () -> Date,
    private val locale: () -> Locale,
    private val privacy: CallNamePrivacy = CallNamePrivacy.None,
) {
    @Inject
    constructor(repository: ConversationRepository, privacy: CallNamePrivacy) :
        this({ repository.cachedById(it) }, ::Date, Locale::getDefault, privacy)

    /** Émet aussitôt, puis chaque fois qu'un chat est rangé ou rendu : un nom déjà lu se relit. */
    val nameChanges: Flow<Unit> get() = privacy.changes

    /** Ce qu'on sait sans rien lire : le cadre s'affiche tout de suite, le cache l'affine ensuite. */
    fun immediate(call: CallFrameCallContext): CallFrameTexts =
        CallFrameTextsRule.texts(null, call.copy(knownGroupTitle = named(call.conversationId, call.knownGroupTitle)), dateText())

    suspend fun texts(call: CallFrameCallContext): CallFrameTexts {
        val id = call.conversationId?.takeIf { it.isNotBlank() } ?: return immediate(call)
        val conversation = runCatching { cached(id) }.getOrNull()
        if (conversation == null) return immediate(call)
        return CallFrameTextsRule.texts(info(conversation), call, dateText())
    }

    /** #17341 — les noms de la capsule d'en-tête, lus dans la même conversation en cache (aucune requête). */
    suspend fun headerNames(conversationId: String?, knownGroupTitle: String?): CallHeaderNames {
        val id = conversationId?.takeIf { it.isNotBlank() } ?: return CallHeaderNames.resolve(null, knownGroupTitle)
        return CallHeaderNames.resolve(runCatching { cached(id) }.getOrNull()?.let(::info), named(id, knownGroupTitle))
    }

    private fun named(conversationId: String?, groupTitle: String?): String? =
        groupTitle?.let { conversationId?.let(privacy::neutralGroupName) ?: it }

    /** La date du jour, au format court de la langue de l'appareil (iOS `.abbreviated`). */
    private fun dateText(): String = DateFormat.getDateInstance(DateFormat.MEDIUM, locale()).format(now())

    private fun info(conversation: ApiConversation): CallFrameConversationInfo {
        val neutral = if (CallFrameTextsRule.isGroup(conversation.type)) privacy.neutralGroupName(conversation.id) else null
        if (neutral != null) return CallFrameConversationInfo(conversation.type, null, neutral, null, null)
        val palette = conversation.accentColorPalette()
        return CallFrameConversationInfo(
            type = conversation.type,
            customName = conversation.resolvedPreferences?.customName,
            title = conversation.title,
            accentPrimary = palette.primary,
            accentSecondary = palette.secondary,
        )
    }
}
