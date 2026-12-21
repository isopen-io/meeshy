package me.meeshy.app.contacts.circles

import android.content.Context
import me.meeshy.sdk.model.relation.OwnLocationShareRecents

internal class OwnLocationRecentsStore(
    private val read: (String) -> String?,
    private val write: (String, String) -> Unit,
) {
    val ids: List<String>
        get() = OwnLocationShareRecents.fromStorage(read(KEY))

    fun remember(shared: List<String>): List<String> {
        val next = OwnLocationShareRecents.recorded(ids, shared)
        write(KEY, OwnLocationShareRecents.toStorage(next))
        return next
    }

    companion object {
        const val KEY: String = "ownLocation.recentRecipients"
        private const val PREFS = "meeshy.ownLocationShare"

        fun of(context: Context): OwnLocationRecentsStore {
            val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            return OwnLocationRecentsStore(
                read = { key -> prefs.getString(key, null) },
                write = { key, value -> prefs.edit().putString(key, value).apply() },
            )
        }
    }
}
