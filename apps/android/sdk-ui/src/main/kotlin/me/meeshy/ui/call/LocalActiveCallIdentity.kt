package me.meeshy.ui.call

import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import me.meeshy.sdk.model.call.ActiveCallIdentity

/**
 * L'appel de CET appareil, posé une seule fois à la racine (#24244) : la ligne de liste et la bulle du fil
 * comparent leur conversation ou leur `callId` sans observer l'appel elles-mêmes (iso iOS `activeCallIdentity`).
 * Sans hôte (aperçus, tests) : aucun appel, donc « Rejoindre » comme avant.
 */
public val LocalActiveCallIdentity: ProvidableCompositionLocal<ActiveCallIdentity> =
    compositionLocalOf { ActiveCallIdentity.NONE }

/**
 * Le geste qui ramène l'écran d'appel déjà ouvert (jamais un nouvel appel), posé par l'application : la ligne de
 * liste « dans l'appel » le déclenche à son toucher. Sans hôte : sans effet.
 */
public val LocalReturnToActiveCall: ProvidableCompositionLocal<() -> Unit> =
    compositionLocalOf { {} }
