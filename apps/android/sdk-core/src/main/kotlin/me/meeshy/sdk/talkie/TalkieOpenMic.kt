package me.meeshy.sdk.talkie

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Mon micro talkie est-il ouvert EN CE MOMENT (#20583) ? L'émetteur l'écrit par [marking] ; le lecteur des voix reçues le
 * lit pour qu'une voix jouée sur le haut-parleur ne revienne pas à son expéditeur.
 */
@Singleton
class TalkieOpenMic @Inject constructor() {
    private val _open = MutableStateFlow(false)
    val open: StateFlow<Boolean> = _open.asStateFlow()

    /** [capture], dont l'ouverture se sait AVANT la première trame captée et la fermeture même si l'arrêt échoue. */
    fun marking(capture: TalkieCapturing): TalkieCapturing = object : TalkieCapturing {
        override suspend fun start(onFrame: (data: ByteArray, durationMs: Double) -> Unit): Boolean {
            var started = false
            _open.value = true
            try {
                started = capture.start(onFrame)
            } finally {
                if (!started) _open.value = false
            }
            return started
        }

        override suspend fun stop() {
            try {
                capture.stop()
            } finally {
                _open.value = false
            }
        }
    }
}
