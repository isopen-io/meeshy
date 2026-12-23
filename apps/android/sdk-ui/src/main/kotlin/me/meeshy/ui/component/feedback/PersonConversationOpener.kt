package me.meeshy.ui.component.feedback

import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.staticCompositionLocalOf

/** Mène à la conversation directe avec une personne, créée au besoin (iOS `CloseOneToastOpener`, #26116) : le « > » d'un toast d'envoi. */
public fun interface PersonConversationOpener {
    public fun open(userId: String)
}

/** `null` hors de l'application (aperçus, tests) : le toast n'offre alors aucune destination. */
public val LocalPersonConversationOpener: ProvidableCompositionLocal<PersonConversationOpener?> = staticCompositionLocalOf { null }
