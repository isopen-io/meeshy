package me.meeshy.app.widget.kit

import android.content.Context
import android.content.SharedPreferences

/**
 * Le prisme du lecteur tel que les widgets le relisent. Un `GlanceAppWidget` se met à jour dans un
 * processus à froid où la session n'est pas hydratée (même raison que `TokenStore.userId`) : l'app
 * en grave donc ici ce que la porte d'affichage `ReaderPrism.displayed` ouvre, et le widget le rend
 * à `resolveLastMessagePreview` — jamais une seconde loi de langue. Vide ⇒ l'original.
 *
 * [conversations] ne porte que celles qui ont leur propre réglage ; les autres suivent [account].
 */
internal data class WidgetReaderPrism(
    val account: List<String> = emptyList(),
    val conversations: Map<String, List<String>> = emptyMap(),
) {
    fun of(conversationId: String): List<String> = conversations[conversationId] ?: account
}

internal object WidgetReaderPrismCodec {
    private const val SEPARATOR = ","
    private const val ENTRY = ";"
    private const val VALUE = "="

    fun encode(prism: List<String>): String =
        prism.map(String::trim).filter { it.isNotEmpty() }.joinToString(SEPARATOR)

    fun decode(raw: String?): List<String> =
        raw.orEmpty().split(SEPARATOR).map(String::trim).filter { it.isNotEmpty() }

    fun encodeConversations(conversations: Map<String, List<String>>): String =
        conversations.toSortedMap().entries.joinToString(ENTRY) { (id, prism) -> id + VALUE + encode(prism) }

    fun decodeConversations(raw: String?): Map<String, List<String>> =
        raw.orEmpty().split(ENTRY).filter { VALUE in it }
            .associate { it.substringBefore(VALUE) to decode(it.substringAfter(VALUE)) }
}

internal class WidgetReaderPrismStore(private val prefs: SharedPreferences) {

    constructor(context: Context) : this(
        context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE),
    )

    fun load(): WidgetReaderPrism = WidgetReaderPrism(
        account = WidgetReaderPrismCodec.decode(prefs.getString(KEY, null)),
        conversations = WidgetReaderPrismCodec.decodeConversations(prefs.getString(CONVERSATIONS_KEY, null)),
    )

    /** `true` quand la descente gravée a changé : les widgets déjà posés doivent se repeindre. */
    fun save(prism: WidgetReaderPrism): Boolean {
        val account = WidgetReaderPrismCodec.encode(prism.account)
        val conversations = WidgetReaderPrismCodec.encodeConversations(prism.conversations)
        val unchanged = account == prefs.getString(KEY, null).orEmpty() && conversations == prefs.getString(CONVERSATIONS_KEY, null).orEmpty()
        if (unchanged) return false
        prefs.edit().putString(KEY, account).putString(CONVERSATIONS_KEY, conversations).apply()
        return true
    }

    private companion object {
        const val FILE = "widget_reader_prism"
        const val KEY = "languages"
        const val CONVERSATIONS_KEY = "conversations"
    }
}
