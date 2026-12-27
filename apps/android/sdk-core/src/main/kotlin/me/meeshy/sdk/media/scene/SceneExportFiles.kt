package me.meeshy.sdk.media.scene

import java.io.File
import java.util.Collections

/**
 * Les rendus de scènes en attente d'un lecteur : un sous-dossier par course. Un fichier peut être lu par une autre appli,
 * prêté à la garde du Kernel jusqu'à « Réessayer », ou tenu par un autre écran ; aucun export n'efface donc celui d'un autre
 * avant [MAX_AGE_MILLIS]. Ce qui reste part à cet âge ([sweepExpired]), au lancement suivant ([sweepOrphans]) ou avec le
 * compte ([sweep]).
 */
public object SceneExportFiles {
    private const val DIRECTORY = "scene-exports"

    /** Passé une heure, l'appli qui recevait un rendu l'a lu. */
    public const val MAX_AGE_MILLIS: Long = 60 * 60 * 1_000L

    public fun directory(cacheDir: File): File = File(cacheDir, DIRECTORY)

    /** Les courses d'un processus mort : tout ce qui date d'avant [processStartedAt]. */
    public fun sweepOrphans(cacheDir: File, processStartedAt: Long) {
        directory(cacheDir).listFiles().orEmpty().filter { it.lastModified() < processStartedAt }.forEach { it.deleteRecursively() }
    }

    /** Les rendus prêtés : une proposition de réessayer dure tant que personne ne la ferme, application gelée comprise. */
    private val lent = Collections.synchronizedSet(mutableSetOf<File>())

    /** Garde [rendered] de l'âge jusqu'à son [discard]. */
    public fun lend(rendered: File) {
        lent += rendered.absoluteFile
    }

    /** Les courses auxquelles rien n'a touché depuis [MAX_AGE_MILLIS] ; un rendu en train de s'écrire est toujours jeune, un prêté reste. */
    public fun sweepExpired(directory: File, now: Long) {
        val held = synchronized(lent) { lent.mapNotNull { it.parentFile }.toSet() }
        directory.listFiles().orEmpty()
            .filterNot { it.absoluteFile in held }
            .filter { run -> run.walkBottomUp().maxOf(File::lastModified) < now - MAX_AGE_MILLIS }
            .forEach { it.deleteRecursively() }
    }

    public fun sweep(cacheDir: File) {
        directory(cacheDir).listFiles().orEmpty().forEach { it.deleteRecursively() }
    }

    /** Un rendu qui n'a plus de lecteur part avec son dossier, s'il était seul. */
    public fun discard(rendered: File) {
        lent -= rendered.absoluteFile
        rendered.delete()
        rendered.parentFile?.delete()
    }
}
