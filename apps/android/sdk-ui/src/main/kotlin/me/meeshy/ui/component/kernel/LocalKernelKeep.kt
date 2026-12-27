package me.meeshy.ui.component.kernel

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.staticCompositionLocalOf
import me.meeshy.core.kernel.keep.KernelKeeping

/**
 * « Ajouter au Kernel » (#24445), fourni à tout l'arbre par l'application : chaque hôte du verbe — menu d'un message,
 * aperçu d'une pièce, plein écran d'une photo, d'une vidéo ou d'un son — le lit ici et ne sait rien du coffre. Absent hors de l'application (aperçus, tests) : le verbe
 * n'existe alors nulle part, jamais grisé.
 */
public val LocalKernelKeep: ProvidableCompositionLocal<KernelKeeping> = staticCompositionLocalOf { KernelKeeping.Absent }

/**
 * Le Kernel est-il là pour garder ? Lu par l'hôte, recomposé quand le serveur, le client ou le compte changent ; un hôte
 * qui paraît relit une porte restée muette (hors ligne au lancement), pour que le verbe arrive avec le réseau.
 *
 * Pendant qu'une garde se prépare, le verbe n'est offert nulle part (relecture 2 de la PR #24615) : une seconde demande
 * serait écartée par la garde, et son plein écran se refermerait sans rien garder. Il revient à la fin de la lecture.
 */
@Composable
public fun kernelKeepOffered(): Boolean {
    val keeping = LocalKernelKeep.current
    LaunchedEffect(keeping) { keeping.refresh() }
    val available by keeping.isAvailable.collectAsState()
    val preparing by keeping.isPreparing.collectAsState()
    return available && !preparing
}

/** Cette passerelle garde-t-elle des messages, des publications et des communautés ([KernelKeeping.servesKept]) ? */
@Composable
public fun kernelServesKept(): Boolean {
    val served by LocalKernelKeep.current.servesKept.collectAsState()
    return served
}
