package me.meeshy.ui.component.bubble

import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf

/**
 * Ce que le fil dit à UNE rangée de la pose en cours (#25181) : [arrives] quand elle est le message qui
 * arrive (ses drapeaux attendent alors la fin de la pose pour paraître), et [traveled], lu au dessin, le
 * chemin qu'elle a déjà parcouru — ce dont les drapeaux qui s'effacent se décalent à rebours pour rester
 * sur place. Hors d'un fil, ou au repos : rien n'arrive et rien n'a bougé.
 */
@Stable
public class ThreadRowSettle(
    public val arrives: Boolean,
    public val traveled: () -> Float,
) {
    public companion object {
        public val Rest: ThreadRowSettle = ThreadRowSettle(arrives = false, traveled = { 0f })
    }
}

public val LocalThreadRowSettle = compositionLocalOf<ThreadRowSettle> { ThreadRowSettle.Rest }
