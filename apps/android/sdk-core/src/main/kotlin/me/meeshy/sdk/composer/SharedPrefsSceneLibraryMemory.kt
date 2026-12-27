package me.meeshy.sdk.composer

import android.content.Context
import android.content.SharedPreferences
import me.meeshy.core.kernel.scenes.SceneLibraryMemory

/**
 * L'absence des publications, retenue par ORIGINE d'un lancement à l'autre (#22603) : un autre serveur n'en hérite pas. Elle
 * expire, pour qu'une route déployée depuis soit revue, au même délai que sur iOS et le web.
 */
class SharedPrefsSceneLibraryMemory(
    context: Context,
    private val origin: String,
    private val now: () -> Long = System::currentTimeMillis,
) : SceneLibraryMemory {

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)

    override fun isAbsent(): Boolean = prefs.contains(origin) && now() - prefs.getLong(origin, 0L) in 0 until ABSENCE_LIFETIME_MILLIS

    override fun learn(absent: Boolean) {
        if (!absent && !prefs.contains(origin)) return
        val edit = prefs.edit()
        if (absent) edit.putLong(origin, now()) else edit.remove(origin)
        edit.apply()
    }

    private companion object {
        const val FILE_NAME = "meeshy_absent_scene_library_origins"
        const val ABSENCE_LIFETIME_MILLIS = 6 * 3_600_000L
    }
}
