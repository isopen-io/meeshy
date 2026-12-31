package me.meeshy.sdk.playback

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import me.meeshy.sdk.model.fullscreen.AudioFullscreenAutoplay
import me.meeshy.sdk.session.PerAccountCache

/** Le choix « Lecture automatique » du plein écran audio (#26782), retenu d'une ouverture à l'autre. */
public interface AudioFullscreenAutoplayStore {
    public val isOn: StateFlow<Boolean>
    public fun set(on: Boolean)
}

/** Volatile — tests et aperçus. */
public class InMemoryAudioFullscreenAutoplayStore(
    initial: Boolean = AudioFullscreenAutoplay.DEFAULT_ON,
) : AudioFullscreenAutoplayStore {
    private val state = MutableStateFlow(initial)
    override val isOn: StateFlow<Boolean> = state.asStateFlow()
    override fun set(on: Boolean) { state.value = on }
}

/** Le choix en préférences de l'appareil ; il part avec le compte ([PerAccountCache]). */
public class SharedPreferencesAudioFullscreenAutoplayStore(context: Context) : AudioFullscreenAutoplayStore, PerAccountCache {
    private val preferences = context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)
    private val state = MutableStateFlow(preferences.getBoolean(KEY, AudioFullscreenAutoplay.DEFAULT_ON))

    override val isOn: StateFlow<Boolean> = state.asStateFlow()

    override fun set(on: Boolean) {
        if (state.value == on) return
        preferences.edit().putBoolean(KEY, on).apply()
        state.value = on
    }

    override suspend fun clear() {
        preferences.edit().remove(KEY).apply()
        state.value = AudioFullscreenAutoplay.DEFAULT_ON
    }

    private companion object {
        const val FILE_NAME = "meeshy_audio_fullscreen"
        const val KEY = "autoplay"
    }
}
