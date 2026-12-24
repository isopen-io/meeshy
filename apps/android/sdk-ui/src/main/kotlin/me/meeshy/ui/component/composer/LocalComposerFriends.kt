package me.meeshy.ui.component.composer

import androidx.compose.runtime.staticCompositionLocalOf
import me.meeshy.sdk.friend.ComposerFriendsSource

/** Les amis de la session, fournis à la racine de l'app ; absents (aperçus, tests), l'onglet Contact ne sert que le carnet. */
public val LocalComposerFriends = staticCompositionLocalOf<ComposerFriendsSource?> { null }
