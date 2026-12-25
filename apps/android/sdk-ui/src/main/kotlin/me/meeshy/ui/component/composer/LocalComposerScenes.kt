package me.meeshy.ui.component.composer

import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.staticCompositionLocalOf
import me.meeshy.core.kernel.scenes.SceneSource

/**
 * Mes stories, réels et publications, que l'onglet Meeshy du panneau d'ajout montre (#24446) ; `null` : pas de compte, donc
 * pas de puce. Chaque hôte tient SA source, le cache est commun.
 */
public val LocalComposerScenes: ProvidableCompositionLocal<(() -> SceneSource)?> = staticCompositionLocalOf { null }
