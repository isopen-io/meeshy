package me.meeshy.sdk.model.conversationsettings

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiConversationPreferences
import me.meeshy.sdk.model.appearance.ConversationAppearance
import me.meeshy.sdk.model.appearance.ConversationBackground
import me.meeshy.sdk.model.appearance.SharedConversationBackground

/**
 * UN réglage commun à tous les membres (« Awa et moi », « Le groupe »), touché seul : ce qu'il change dans la ligne affichée,
 * le champ qu'il envoie à `PATCH /conversations/:id`, et ce que son refus remet. Un `null` part EXPLICITE : il retire.
 */
sealed interface ConversationSettingEdit {

    /** Le réglage touché : un geste plus récent sur le même remplace le précédent. */
    val field: String

    val value: JsonElement

    fun applyTo(conversation: ApiConversation): ApiConversation

    /** Remet dans [shown] ce que [before] disait de ce réglage ; `shown` inchangé si un autre l'a déjà remplacé. */
    fun revert(shown: ApiConversation, before: ApiConversation): ApiConversation =
        if (applyTo(shown) == shown) restore(shown, before) else shown

    fun restore(shown: ApiConversation, before: ApiConversation): ApiConversation

    fun body(): JsonObject = JsonObject(mapOf(field to value))

    data class Lifetime(val seconds: Int?) : ConversationSettingEdit {
        override val field get() = "messageLifetimeSeconds"
        override val value get() = seconds?.let(::JsonPrimitive) ?: JsonNull
        override fun applyTo(conversation: ApiConversation) = conversation.copy(messageLifetimeSeconds = seconds)
        override fun restore(shown: ApiConversation, before: ApiConversation) = shown.copy(messageLifetimeSeconds = before.messageLifetimeSeconds)
    }

    /**
     * Le fond de tous ([background] nul ou Signature : aucun). Le serveur remet aussi MON fond à zéro, l'accent restant
     * (`giveWayToSharedBackground`) : l'écran le fait dans le même geste, dans les deux sens.
     */
    data class SharedBackground(val background: ConversationBackground?) : ConversationSettingEdit {
        private val wire: JsonObject? = background?.let(SharedConversationBackground::toWire)
        override val field get() = "sharedBackground"
        override val value get() = wire ?: JsonNull

        override fun applyTo(conversation: ApiConversation) =
            conversation.copy(sharedBackground = wire).withPreferences { it.copy(appearance = it.appearance?.let(::givingWay)) }

        override fun restore(shown: ApiConversation, before: ApiConversation) =
            shown.copy(sharedBackground = before.sharedBackground).withPreferences { it.copy(appearance = before.resolvedPreferences?.appearance) }

        private fun givingWay(mine: JsonElement): JsonElement {
            val appearance = ConversationAppearance.read(mine)
            return if (appearance.background == ConversationBackground.Signature) mine else appearance.withSignature().toWire()
        }

        private fun ApiConversation.withPreferences(change: (ApiConversationPreferences) -> ApiConversationPreferences): ApiConversation {
            val current = resolvedPreferences ?: return this
            val next = change(current)
            return if (next == current) this else copy(preferences = next)
        }
    }

    data class WriteRole(val role: ConversationWriteRole) : ConversationSettingEdit {
        override val field get() = "defaultWriteRole"
        override val value get() = JsonPrimitive(role.wire)
        override fun applyTo(conversation: ApiConversation) = conversation.copy(defaultWriteRole = role.wire)
        override fun restore(shown: ApiConversation, before: ApiConversation) = shown.copy(defaultWriteRole = before.defaultWriteRole)
    }

    data class Announcement(val enabled: Boolean) : ConversationSettingEdit {
        override val field get() = "isAnnouncementChannel"
        override val value get() = JsonPrimitive(enabled)
        override fun applyTo(conversation: ApiConversation) = conversation.copy(isAnnouncementChannel = enabled)
        override fun restore(shown: ApiConversation, before: ApiConversation) = shown.copy(isAnnouncementChannel = before.isAnnouncementChannel)
    }

    data class SlowMode(val seconds: Int) : ConversationSettingEdit {
        override val field get() = "slowModeSeconds"
        override val value get() = JsonPrimitive(seconds)
        override fun applyTo(conversation: ApiConversation) = conversation.copy(slowModeSeconds = seconds)
        override fun restore(shown: ApiConversation, before: ApiConversation) = shown.copy(slowModeSeconds = before.slowModeSeconds)
    }

    data class Title(val title: String) : ConversationSettingEdit {
        override val field get() = "title"
        override val value get() = JsonPrimitive(title)
        override fun applyTo(conversation: ApiConversation) = conversation.copy(title = title)
        override fun restore(shown: ApiConversation, before: ApiConversation) = shown.copy(title = before.title)
    }

    data class Description(val description: String) : ConversationSettingEdit {
        override val field get() = "description"
        override val value get() = JsonPrimitive(description)
        override fun applyTo(conversation: ApiConversation) = conversation.copy(description = description)
        override fun restore(shown: ApiConversation, before: ApiConversation) = shown.copy(description = before.description)
    }

    data class Avatar(val url: String?) : ConversationSettingEdit {
        override val field get() = "avatar"
        override val value get() = url?.let(::JsonPrimitive) ?: JsonNull
        override fun applyTo(conversation: ApiConversation) = conversation.copy(avatar = url)
        override fun restore(shown: ApiConversation, before: ApiConversation) = shown.copy(avatar = before.avatar)
    }

    data class Banner(val url: String?) : ConversationSettingEdit {
        override val field get() = "banner"
        override val value get() = url?.let(::JsonPrimitive) ?: JsonNull
        override fun applyTo(conversation: ApiConversation) = conversation.copy(banner = url)
        override fun restore(shown: ApiConversation, before: ApiConversation) = shown.copy(banner = before.banner)
    }
}
