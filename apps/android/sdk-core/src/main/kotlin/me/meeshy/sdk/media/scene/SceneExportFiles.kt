package me.meeshy.sdk.media.scene

import java.io.File

/**
 * Les rendus de scènes en attente d'un lecteur : un sous-dossier par course. Un fichier peut être lu par une autre appli,
 * prêté à la garde du Kernel jusqu'à « Réessayer », ou tenu par un autre écran ; aucun export n'efface donc celui d'un autre.
 * Ce qui reste part au lancement suivant ([sweepOrphans]) ou avec le compte ([sweep]).
 */
public object SceneExportFiles {
    private const val DIRECTORY = "scene-exports"

    public fun directory(cacheDir: File): File = File(cacheDir, DIRECTORY)

    /** Les courses d'un processus mort : tout ce qui date d'avant [processStartedAt]. */
    public fun sweepOrphans(cacheDir: File, processStartedAt: Long) {
        directory(cacheDir).listFiles().orEmpty().filter { it.lastModified() < processStartedAt }.forEach { it.deleteRecursively() }
    }

    public fun sweep(cacheDir: File) {
        directory(cacheDir).listFiles().orEmpty().forEach { it.deleteRecursively() }
    }

    /** Un rendu qui n'a plus de lecteur part avec son dossier, s'il était seul. */
    public fun discard(rendered: File) {
        rendered.delete()
        rendered.parentFile?.delete()
    }
}
