package me.meeshy.app.calls

import me.meeshy.sdk.model.call.group.GroupCallTitle
import me.meeshy.sdk.model.call.group.text

/**
 * Les noms qu'un appel montre : ceux de sa composition, puis celui de son groupe une fois le premier correspondant parti
 * (#13768, iOS `groupCallTitleDidChange`), gardé jusqu'à l'appel suivant. Un chat du Kernel s'y tait (#26800).
 */
internal class CallShownNames(
    private val wording: GroupCallTitleWordingSource,
    private val privacy: CallNamePrivacy,
) {
    private var title: GroupCallTitle? = null
    private var titled: String = ""

    /** `true` quand l'appel change de nom. */
    fun adopt(next: GroupCallTitle?, conversationId: String): Boolean {
        if (next == null || (next == title && conversationId == titled)) return false
        title = next
        titled = conversationId
        return true
    }

    fun reset() {
        title = null
        titled = ""
    }

    fun of(config: CallConfig): CallConfig = privacy.onScreen(config)

    fun groupTitle(): String? = title?.let { privacy.shown(it, titled) }?.text(wording.current())

    /** Un appel que je lance se nomme au système par son chat ; celui que je reçois, par la personne qui appelle. */
    fun forSystem(config: CallConfig): String =
        if (config.isOutgoing || config.isNamedAfterItsGroup) {
            privacy.outsideApp(config.peerName, config.conversationId)
        } else {
            config.peerName
        }
}
