package me.meeshy.ui.component.feedback

import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.staticCompositionLocalOf
import me.meeshy.sdk.feedback.FeedbackToastCenter

/**
 * La pile des toasts de retour de l'application (iOS `FeedbackToastManager.shared`), fournie à tout l'arbre de navigation :
 * le résultat d'une action locale se dit par elle, jamais par un toast système. `null` hors de l'application (aperçus, tests).
 */
public val LocalFeedbackToastCenter: ProvidableCompositionLocal<FeedbackToastCenter?> = staticCompositionLocalOf { null }
