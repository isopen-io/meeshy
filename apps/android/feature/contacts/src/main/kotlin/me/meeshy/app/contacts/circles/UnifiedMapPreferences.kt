package me.meeshy.app.contacts.circles

import android.content.Context
import me.meeshy.sdk.model.SharedMapStyle
import me.meeshy.sdk.model.relation.MapPublicationMode
import me.meeshy.sdk.model.relation.UnifiedMapStyle

/**
 * CE QUE LA CARTE UNIFIÉE RETIENT D'UNE OUVERTURE À L'AUTRE (#22645), iso `UnifiedMapDefaultsPreferences` (iOS) : le fond
 * et l'affichage des publications. Rien de sensible. Une valeur qu'on ne reconnaît pas, ou un fond qu'aucune tuile ne sert
 * encore (le relief, #22660), revient au plan et à la densité.
 */
internal class UnifiedMapPreferences(
    private val read: (String) -> String?,
    private val write: (String, String) -> Unit,
) {
    var style: UnifiedMapStyle
        get() = UnifiedMapStyle.fromStorage(read(STYLE_KEY), UnifiedMapStyle.SERVED_BY_TILES)
        set(value) = write(STYLE_KEY, value.storageValue)

    var publicationMode: MapPublicationMode
        get() = MapPublicationMode.fromStorage(read(MODE_KEY))
        set(value) = write(MODE_KEY, value.storageValue)

    companion object {
        const val STYLE_KEY: String = "unifiedMap.style"
        const val MODE_KEY: String = "unifiedMap.publicationMode"
        private const val PREFS = "meeshy.unifiedMap"

        fun of(context: Context): UnifiedMapPreferences {
            val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            return UnifiedMapPreferences(
                read = { key -> prefs.getString(key, null) },
                write = { key, value -> prefs.edit().putString(key, value).apply() },
            )
        }
    }
}

/** Les tuiles qui posent un fond : le plan sur OSM, le satellite sur l'imagerie annotée ; le relief n'a pas encore de source. */
internal val UnifiedMapStyle.tiles: SharedMapStyle
    get() = when (this) {
        UnifiedMapStyle.STANDARD, UnifiedMapStyle.RELIEF -> SharedMapStyle.STANDARD
        UnifiedMapStyle.SATELLITE -> SharedMapStyle.HYBRID
    }
