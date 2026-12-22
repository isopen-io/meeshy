package me.meeshy.ui.component.focal

import androidx.annotation.StringRes
import me.meeshy.sdk.model.reading.focal.FocalCallLivePrompt
import me.meeshy.ui.R

/**
 * **Le nom de l'action TalkBack de la bulle d'un appel dit ce que le geste FAIT** (#25693) : « Rejoindre l'appel »
 * quand l'appareil n'y est pas, « revenir à l'appel » quand il y est déjà (iOS `call.live.self.back.a11y`),
 * « Rappeler » quand l'appel est fini.
 */
internal object FocalCallAction {
    @StringRes
    fun label(isLive: Boolean, prompt: FocalCallLivePrompt): Int = when {
        !isLive -> R.string.focal_call_callback_action
        prompt.returnsToCall -> R.string.focal_call_back_action
        else -> R.string.focal_call_join_action
    }
}
