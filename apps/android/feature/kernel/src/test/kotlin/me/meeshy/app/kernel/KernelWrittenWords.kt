package me.meeshy.app.kernel

import java.io.File

/** Les textes tels que les ressources les écrivent, langue par langue : ce que l'app montre, sans l'ouvrir sept fois. */
internal object KernelWrittenWords {
    val folders = listOf("values", "values-fr", "values-de", "values-es", "values-it", "values-pt", "values-ar")
    val android: File = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "feature/kernel").isDirectory }

    fun of(module: String, folder: String, name: String): List<String> =
        File(android, "$module/src/main/res/$folder").listFiles { file -> file.extension == "xml" }.orEmpty()
            .flatMap { file -> Regex("""<string name="$name"[^>]*>(.*?)</string>""").findAll(file.readText()).map { it.groupValues[1] } }
}
