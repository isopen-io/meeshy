package me.meeshy.ui.component.composer

import androidx.compose.runtime.staticCompositionLocalOf
import me.meeshy.sdk.composer.ComposerFilesSource

/** Les fichiers déjà passés par Meeshy, fournis à la racine de l'app ; absents (aperçus, tests), l'onglet Meeshy garde sa porte. */
public val LocalComposerFiles = staticCompositionLocalOf<ComposerFilesSource?> { null }
