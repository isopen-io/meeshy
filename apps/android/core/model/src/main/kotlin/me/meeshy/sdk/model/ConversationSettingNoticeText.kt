package me.meeshy.sdk.model

import me.meeshy.sdk.model.lifetime.MessageLifetimeText
import me.meeshy.sdk.model.preview.LastMessageSystemEvent
import me.meeshy.sdk.model.preview.PreviewParam

/**
 * La phrase d'un avis de réglage pour UN lecteur : dans le fil ([of]) et sur la ligne de liste ([ofRow]), les mêmes mots.
 * Gabarits recopiés des clés `system.lifetime.*` et `system.background.*` de
 * `packages/shared/utils/conversation-preview-strings.ts` ; langue hors catalogue ⇒ français.
 */
object ConversationSettingNoticeText {

    private const val LIFETIME_KEY = "system.message-lifetime"
    private const val BACKGROUND_KEY = "system.conversation-background"

    private data class Phrases(
        val lifetimeSet: String,
        val lifetimeOff: String,
        val backgroundSet: String,
        val backgroundReset: String,
    )

    private val PHRASES: Map<String, Phrases> = mapOf(
        "fr" to Phrases(
            lifetimeSet = "{actor} a réglé la durée de vie sur {duration}",
            lifetimeOff = "{actor} a désactivé la durée de vie des messages",
            backgroundSet = "{actor} a changé le fond",
            backgroundReset = "{actor} a rétabli le fond d’origine",
        ),
        "en" to Phrases(
            lifetimeSet = "{actor} set the message lifetime to {duration}",
            lifetimeOff = "{actor} turned off the message lifetime",
            backgroundSet = "{actor} changed the background",
            backgroundReset = "{actor} restored the original background",
        ),
        "es" to Phrases(
            lifetimeSet = "{actor} fijó la duración de los mensajes en {duration}",
            lifetimeOff = "{actor} desactivó la duración de los mensajes",
            backgroundSet = "{actor} cambió el fondo",
            backgroundReset = "{actor} restableció el fondo original",
        ),
        "pt" to Phrases(
            lifetimeSet = "{actor} definiu a duração das mensagens para {duration}",
            lifetimeOff = "{actor} desativou a duração das mensagens",
            backgroundSet = "{actor} mudou o fundo",
            backgroundReset = "{actor} restaurou o fundo original",
        ),
        "de" to Phrases(
            lifetimeSet = "{actor} hat die Lebensdauer der Nachrichten auf {duration} gesetzt",
            lifetimeOff = "{actor} hat die Lebensdauer der Nachrichten deaktiviert",
            backgroundSet = "{actor} hat den Hintergrund geändert",
            backgroundReset = "{actor} hat den ursprünglichen Hintergrund wiederhergestellt",
        ),
        "it" to Phrases(
            lifetimeSet = "{actor} ha impostato la durata dei messaggi su {duration}",
            lifetimeOff = "{actor} ha disattivato la durata dei messaggi",
            backgroundSet = "{actor} ha cambiato lo sfondo",
            backgroundReset = "{actor} ha ripristinato lo sfondo originale",
        ),
        "ar" to Phrases(
            lifetimeSet = "{actor} ضبط مدة بقاء الرسائل على {duration}",
            lifetimeOff = "{actor} أوقف مدة بقاء الرسائل",
            backgroundSet = "غيّر {actor} الخلفية",
            backgroundReset = "أعاد {actor} الخلفية الأصلية",
        ),
    )

    fun of(notice: ConversationSettingNotice, language: String?): String {
        val phrases = PHRASES.getValue(SystemNoticeText.normalizedLanguage(language))
        val duration = (notice as? ConversationSettingNotice.Lifetime)?.seconds?.let { MessageLifetimeText.full(it, language) }
        val template = when (notice) {
            is ConversationSettingNotice.Lifetime -> if (duration == null) phrases.lifetimeOff else phrases.lifetimeSet
            is ConversationSettingNotice.Background -> when (notice.change) {
                ConversationSettingNotice.Background.Change.SET -> phrases.backgroundSet
                ConversationSettingNotice.Background.Change.RESET -> phrases.backgroundReset
            }
        }
        // La durée d'abord : un nom qui ressemble à un gabarit n'en devient pas un.
        return template.replace("{duration}", duration.orEmpty()).replace("{actor}", SystemNoticeText.sanitizedName(notice.actor.displayName))
    }

    /**
     * La même phrase pour la ligne de liste, depuis la clé et les paramètres servis (`seconds` vaut 0 quand la durée est
     * désactivée) ; `null` pour une autre famille ou des paramètres illisibles, la ligne garde alors le texte servi.
     */
    fun ofRow(event: LastMessageSystemEvent?, language: String?): String? {
        val name = (event?.params?.get("actor") as? PreviewParam.Text)?.value?.takeIf { it.isNotEmpty() } ?: return null
        val actor = ConversationSettingNotice.Actor(participantId = "", displayName = name)
        val notice = when (event.key) {
            LIFETIME_KEY -> {
                val seconds = event.params["seconds"]?.let(::wholeSeconds) ?: return null
                ConversationSettingNotice.Lifetime(actor, seconds.takeIf { it > 0 })
            }
            BACKGROUND_KEY -> {
                val state = (event.params["state"] as? PreviewParam.Text)?.value
                ConversationSettingNotice.Background(actor, ConversationSettingNotice.Background.Change.fromWire(state) ?: return null)
            }
            else -> return null
        }
        return of(notice, language)
    }

    /** Une page sert un nombre, une trame du temps réel ne garde que du texte. */
    private fun wholeSeconds(param: PreviewParam): Long? = when (param) {
        is PreviewParam.Number -> param.value.toLong()
        is PreviewParam.Text -> param.value.toLongOrNull()
    }
}
