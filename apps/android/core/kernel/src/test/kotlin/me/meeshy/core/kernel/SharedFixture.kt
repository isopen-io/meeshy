package me.meeshy.core.kernel

import java.io.File

/** Lit un fichier de `packages/shared/fixtures`, en remontant depuis le dossier du test. */
internal fun sharedFixture(name: String): String {
    var dir: File? = File(".").absoluteFile
    while (dir != null) {
        val candidate = File(dir, "packages/shared/fixtures/$name")
        if (candidate.isFile) return candidate.readText()
        dir = dir.parentFile
    }
    throw AssertionError("Fixture partagée introuvable : packages/shared/fixtures/$name")
}

internal fun String.hexBytes(): ByteArray = chunked(2).map { it.toInt(16).toByte() }.toByteArray()

internal fun ByteArray.hex(): String = joinToString("") { "%02x".format(it) }
