package me.meeshy.sdk.model.avatar

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import org.junit.Test

/**
 * LES BADGES D'UN AVATAR SE PEIGNENT AU-DESSUS DE TOUT CE QUI L'ENTOURE (#25388). `MeeshyAvatar` pose son point de
 * présence, son humeur et sa pastille de cercle dans sa couche de badges, au-dessus du visage et de sa décoration —
 * mais un HÔTE peut encore les défaire :
 *  (a) par le `modifier` qu'il passe à l'avatar : un `border` se peint APRÈS le contenu, donc par-dessus les badges ;
 *      un `clip` (ou une `shadow`, qui rogne par défaut) coupe ce qui déborde de l'empreinte ;
 *  (b) par la `Box` qui l'enveloppe, cernée ou rognée, quand l'avatar porte des badges (présence, humeur, « ici »,
 *      cercle, écoute, badges de l'hôte).
 *
 * Le remède est `Modifier.avatarCutout` (un aplat peint DERRIÈRE l'avatar) ou `Modifier.avatarRimBehind` (le contour
 * d'un hôte plus large, peint derrière son contenu). Jumelle de `AvatarBadgesAboveDecorationSourceGuardTests`
 * (`packages/MeeshySDK/Tests/MeeshySDKTests/Guards`).
 */
class AvatarBadgesAboveDecorationSourceGuardTest {

    @Test
    fun `le balayage voit les avatars de l'application`() {
        val calls = production.sumOf { AvatarCallScanner.calls(it.second).size }
        assertWithMessage("la garde ne voit plus les avatars posés par l'application").that(calls).isGreaterThan(100)
    }

    @Test
    fun `aucun hote ne cerne ni ne rogne un avatar par-dessus ses badges`() {
        val faults = production.flatMap { (name, code) -> AvatarCallScanner.faults(code).map { "$name : $it" } }
        assertWithMessage("avatar cerné ou rogné par-dessus ses badges : poser Modifier.avatarCutout / avatarRimBehind")
            .that(faults).isEmpty()
    }

    @Test
    fun `le detecteur tombe sur un border passe a l'avatar et sur une Box cernee autour d'un avatar a badges`() {
        val bordered = """
            MeeshyAvatar(
                name = name,
                size = 44.dp,
                modifier = Modifier.border(3.dp, rim, CircleShape),
            )
        """.trimIndent()
        val wrapped = """
            Box(
                modifier = Modifier
                    .size(48.dp)
                    .border(ring, accent, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                MeeshyAvatar(name = name, context = ctx, presence = presence)
            }
        """.trimIndent()
        val shadowed = """MeeshyAvatar(name = n, size = 112.dp, modifier = Modifier.shadow(24.dp, CircleShape))"""

        assertThat(AvatarCallScanner.faults(bordered)).hasSize(1)
        assertThat(AvatarCallScanner.faults(wrapped)).hasSize(1)
        assertThat(AvatarCallScanner.faults(shadowed)).hasSize(1)
    }

    @Test
    fun `le detecteur laisse passer une decoupe derriere et une Box rognee autour d'un avatar sans badge`() {
        val cutout = """
            MeeshyAvatar(
                name = name,
                size = 44.dp,
                presence = presence,
                modifier = Modifier.avatarCutout(3.dp, rim).shadow(24.dp, CircleShape, clip = false),
            )
        """.trimIndent()
        val bareFace = """
            Box(Modifier.size(size).clip(CircleShape).then(photoTap)) {
                MeeshyAvatar(name = name, size = size, containerColor = accent, imageUrl = url)
            }
        """.trimIndent()
        val rimBehind = """
            Box(Modifier.size(48.dp).avatarRimBehind(ring, accent)) {
                MeeshyAvatar(name = name, context = ctx, presence = presence)
            }
        """.trimIndent()

        assertThat(AvatarCallScanner.faults(cutout)).isEmpty()
        assertThat(AvatarCallScanner.faults(bareFace)).isEmpty()
        assertThat(AvatarCallScanner.faults(rimBehind)).isEmpty()
    }

    private companion object {
        private val SKIPPED_DIRECTORIES: Set<String> = setOf("build", ".gradle", ".git", "node_modules")

        private fun androidRoot(): File {
            var dir: File? = File("").absoluteFile
            while (dir != null) {
                if (File(dir, "scripts/check-file-budget.sh").isFile && File(dir, "settings.gradle.kts").isFile) return dir
                dir = dir.parentFile
            }
            error("apps/android introuvable depuis ${File("").absolutePath} : la garde ne lirait rien")
        }

        val production: List<Pair<String, String>> by lazy {
            androidRoot().walkTopDown()
                .onEnter { it.name !in SKIPPED_DIRECTORIES }
                .filter { it.isFile && it.extension == "kt" && "/src/main/" in it.invariantSeparatorsPath }
                .map { it.name to AvatarCallScanner.withoutComments(it.readText()) }
                .toList()
        }
    }
}

/** La lecture d'un appel `MeeshyAvatar(…)`, de son `modifier` et de la `Box` qui l'enveloppe. */
private object AvatarCallScanner {
    private val CALL = Regex("""(?<![\w.])MeeshyAvatar\(""")
    private val BLOCK_COMMENT = Regex("""(?s)/\*.*?\*/""")
    private val LINE_COMMENT = Regex("""(^|\s)//.*$""", RegexOption.MULTILINE)

    /** Ce qui, dans un `modifier` passé à l'avatar, se peint par-dessus ses badges ou les rogne. */
    private val OVER_THE_BADGES = Regex("""\.(border|clip|clipToBounds)\(|\.shadow\((?![^)]*clip\s*=\s*false)""")

    /** Ce qui cerne ou rogne une Box qui enveloppe un avatar. */
    private val WRAPPER_FAULT = Regex("""\.(border|clip)\(""")

    /** Un avatar qui porte des badges : présence, humeur, « ici », cercle, écoute, ou ceux de l'hôte. */
    private val CARRIES_BADGES = Regex("""\b(presence|moodEmoji|here|userId|circleUserId|listenedUserId|badges|onDotTap)\s*=""")

    private val MODIFIER_ARGUMENT = Regex("""\bmodifier\s*=\s*""")

    fun withoutComments(text: String): String =
        LINE_COMMENT.replace(BLOCK_COMMENT.replace(text) { "\n".repeat(it.value.count { c -> c == '\n' }) }, "$1")

    fun calls(code: String): List<IntRange> = CALL.findAll(code).mapNotNull { match ->
        val open = match.range.last
        close(code, open)?.let { open..it }
    }.toList()

    fun faults(code: String): List<String> = calls(code).flatMap { call ->
        val arguments = code.substring(call.first + 1, call.last)
        val line = code.substring(0, call.first).count { it == '\n' } + 1
        val own = topLevelModifier(arguments)?.takeIf { OVER_THE_BADGES.containsMatchIn(it) }
            ?.let { "ligne $line : le modifier de l'avatar se peint par-dessus ses badges" }
        val wrapper = wrappingBoxArguments(code, call.first)
            ?.takeIf { CARRIES_BADGES.containsMatchIn(arguments) && WRAPPER_FAULT.containsMatchIn(it) }
            ?.let { "ligne $line : la Box qui l'enveloppe le cerne ou le rogne" }
        listOfNotNull(own, wrapper)
    }

    /** L'argument `modifier = …` de l'appel, jusqu'à la virgule de premier niveau qui le termine. */
    private fun topLevelModifier(arguments: String): String? {
        var start = -1
        MODIFIER_ARGUMENT.findAll(arguments).forEach { match ->
            if (start < 0 && depthAt(arguments, match.range.first) == 0) start = match.range.last + 1
        }
        if (start < 0) return null
        var depth = 0
        var index = start
        while (index < arguments.length) {
            when (arguments[index]) {
                '(', '[', '{' -> depth++
                ')', ']', '}' -> depth--
                ',' -> if (depth == 0) return arguments.substring(start, index)
            }
            index++
        }
        return arguments.substring(start)
    }

    private fun depthAt(text: String, position: Int): Int =
        text.substring(0, position).fold(0) { depth, char ->
            when (char) {
                '(', '[', '{' -> depth + 1
                ')', ']', '}' -> depth - 1
                else -> depth
            }
        }

    /** Les arguments de la `Box(…) {` dont l'avatar est un enfant direct ; `null` sinon. */
    private fun wrappingBoxArguments(code: String, callStart: Int): String? {
        val brace = unmatchedOpening(code, callStart - 1) ?: return null
        if (code[brace] != '{') return null
        var index = brace - 1
        while (index >= 0 && code[index].isWhitespace()) index--
        if (index < 0 || code[index] != ')') return null
        val open = unmatchedOpening(code, index - 1) ?: return null
        val name = code.substring(0, open).takeLastWhile { it.isLetterOrDigit() || it == '_' }
        return if (name == "Box") code.substring(open + 1, index) else null
    }

    private fun unmatchedOpening(code: String, from: Int): Int? {
        var depth = 0
        var index = from
        while (index >= 0) {
            when (code[index]) {
                ')', ']', '}' -> depth++
                '(', '[', '{' -> if (depth == 0) return index else depth--
            }
            index--
        }
        return null
    }

    private fun close(code: String, open: Int): Int? {
        var depth = 0
        var index = open
        var inString = false
        while (index < code.length) {
            val char = code[index]
            if (char == '"' && (index == 0 || code[index - 1] != '\\')) inString = !inString
            if (!inString) {
                when (char) {
                    '(', '[', '{' -> depth++
                    ')', ']', '}' -> {
                        depth--
                        if (depth == 0) return index
                    }
                }
            }
            index++
        }
        return null
    }
}
