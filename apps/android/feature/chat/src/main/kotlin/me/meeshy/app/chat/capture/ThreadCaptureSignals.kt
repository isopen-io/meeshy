package me.meeshy.app.chat.capture

import kotlinx.coroutines.flow.Flow

/** Ce que l'appareil sait d'un enregistrement d'écran. */
enum class ScreenRecordingPhase {
    IDLE,
    RECORDING,

    /** L'application n'est plus filmée, sans qu'on sache si l'enregistrement est fini : il garde son identifiant, rien ne se déclare. */
    SUSPENDED,
}

/**
 * Les captures de CET appareil, fournies par l'application : le fil ne voit pas le module des appels, qui les relève. Une
 * version d'Android qui ne les détecte pas (avant l'API 34 pour une capture, 35 pour un enregistrement) n'émet rien.
 */
interface ThreadCaptureSignals {
    val screenshots: Flow<Unit>
    val recording: Flow<ScreenRecordingPhase>
}
