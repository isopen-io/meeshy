package me.meeshy.sdk.net

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.sdk.net.ValidatedReadsInventoryTest.Reading.CALLER
import me.meeshy.sdk.net.ValidatedReadsInventoryTest.Reading.KEPT
import me.meeshy.sdk.net.ValidatedReadsInventoryTest.Reading.LEFT
import me.meeshy.sdk.net.ValidatedReadsInventoryTest.Reading.UNREAD
import me.meeshy.sdk.net.api.RepositoryRoot
import me.meeshy.sdk.net.api.RetrofitRouteSources
import okhttp3.Request
import org.junit.Test
import java.io.File

/**
 * Le relevé du 2026-12-28 (#26651) : les lectures JSON que la passerelle sert sous leur propre validateur, et ce qu'Android en
 * fait. Une route qui cesse d'être revalidée, ou une interface qui en déclare une nouvelle sans dire comment, rougit ici.
 */
class ValidatedReadsInventoryTest {

    internal enum class Reading {
        /** [KeptReads] garde son corps et rend son validateur. */
        KEPT,

        /** L'appelant tient lui-même le validateur, avec ce qu'il a enregistré. */
        CALLER,

        /** Relue en entier, à dessein : la raison est sur [KeptReads]. */
        LEFT,

        /** Aucune interface d'Android ne la déclare. */
        UNREAD,
    }

    private val survey: Map<String, Reading> = mapOf(
        "directory/friend-requests" to KEPT,
        "directory/blocks" to KEPT,
        "directory/contacts" to KEPT,
        "directory/people/{handle}" to KEPT,
        "users/identities" to KEPT,
        "users/{userId}/stats" to KEPT,
        "conversations/{conversationId}/receipts" to KEPT,
        "me/preferences" to KEPT,
        "translation-requests" to KEPT,
        "world" to KEPT,
        "sticker-packs/aliases" to KEPT,
        "social/posts" to KEPT,
        "posts/hashtag/{tag}" to KEPT,
        "conversations" to CALLER,
        "conversations/{id}/messages" to CALLER,
        "relations" to CALLER,
        "translation-display" to CALLER,
        "sync" to CALLER,
        "me/game/seasons/calendar" to CALLER,
        "attachments/{attachmentId}/metadata" to LEFT,
        "posts/nearby" to UNREAD,
        "sounds/{id}/posts" to UNREAD,
        "relations/summary" to UNREAD,
        "me/contents-summary" to UNREAD,
        "sticker-combinations" to UNREAD,
        "sticker-packs/installed/revisions" to UNREAD,
        "sticker-packs/{slug}/revisions/{rev}" to UNREAD,
    )

    /** Chaque `GET` déclaré : son chemin comparable, et si l'appelant y passe son propre validateur. */
    private val declared: List<Pair<List<String>, Boolean>> by lazy {
        val generated = RetrofitRouteSources.generatedPaths()
        RetrofitRouteSources.apiSourceFiles().flatMap { file ->
            file.readText().split(verb).mapNotNull { declaration ->
                get.find(declaration)?.destructured?.let { (literal, constant) ->
                    RetrofitRouteSources.canonical(literal.ifEmpty { generated.getValue(constant) }) to (OWN_VALIDATOR in declaration)
                }
            }
        }
    }

    private fun readingOf(route: String): Reading {
        val callers = declared.filter { (path, _) -> path == RetrofitRouteSources.canonical(route) }
        return when {
            callers.isEmpty() -> UNREAD
            covers(route) -> KEPT
            callers.any { (_, ownValidator) -> ownValidator } -> CALLER
            else -> LEFT
        }
    }

    private fun covers(route: String, query: String = ""): Boolean =
        KeptReads.covers(Request.Builder().url("https://gate.example/api/v1/${route.replace(placeholder, IDENTIFIER)}$query").build())

    @Test
    fun `every read the gateway validates is read again under its validator, or left for a stated reason`() {
        assertThat(declared.size).isAtLeast(100)
        assertThat(survey.mapValues { (route, _) -> readingOf(route) }).isEqualTo(survey)
    }

    @Test
    fun `the conversations shared with a person and the first page are kept, the next pages and the differences are not`() {
        val kept = listOf("?withUserId=$IDENTIFIER&limit=30", "?offset=0&limit=50")
        val left = listOf("", "?offset=30&limit=30", "?updatedSince=$SINCE", "?offset=0&limit=100&updatedSince=$SINCE")

        assertThat((kept + left).filter { covers("conversations", it) }).isEqualTo(kept)
    }

    @Test
    fun `an administration route is not mistaken for the one whose name it ends with`() {
        assertThat(listOf("admin/users/{userId}/stats", "admin/posts/{postId}").filter { covers(it) }).isEmpty()
    }

    /** Un corps gardé n'est juste que si le validateur suit le corps : chaque route gardée hache encore ce qu'elle sert. */
    @Test
    fun `the gateway still hashes what it serves on every kept read`() {
        val routes = File(RepositoryRoot.containing(GATEWAY_ROUTES), GATEWAY_ROUTES)
        assertThat(File(routes.parentFile, "server.ts").readText()).contains("addHook('onSend', conditionalGetOnSend)")
        val sources = routes.walkTopDown().filter { it.extension == "ts" && "__tests__" !in it.path }
            .associate { it.relativeTo(routes).invariantSeparatorsPath to it.readText() }

        (survey.filterValues { it == KEPT }.keys + "conversations").forEach { route ->
            val handlers = sources.flatMap { (file, source) -> handlersOf(route, file, source) }
            assertWithMessage("$route : aucun fichier de la passerelle ne l'enregistre").that(handlers).isNotEmpty()
            val validated = if (route in hashedOnTheWire) handlers.none { ownCaching in it } else handlers.any { hashed in it }
            assertWithMessage("$route a perdu son validateur").that(validated).isTrue()
        }
    }

    /** Ce qui sert [route] dans [source], enregistrée entière ou amputée du préfixe que porte le nom de [file] (`directory/blocks.ts`). */
    private fun handlersOf(route: String, file: String, source: String): List<String> {
        val wanted = RetrofitRouteSources.canonical(route)
        return registration.findAll(source).filter { match ->
            val path = RetrofitRouteSources.canonical(match.groupValues[1]).filter(String::isNotEmpty)
            val prefix = wanted.dropLast(path.size)
            wanted == prefix + path && file.startsWith(prefix.joinToString("/"))
        }.map { match -> blockAt(source, relays[route]?.let(source::indexOf) ?: match.range.first) }.toList()
    }

    /** Du [start] au gestionnaire suivant : un voisin du même fichier qui hache ne répond pas pour celui qui ne hache plus. */
    private fun blockAt(source: String, start: Int): String {
        check(start >= 0) { "le gestionnaire nommé dans `relays` n'existe plus sous ce nom" }
        return source.substring(start, nextBlock.find(source, start + 1)?.range?.first ?: source.length)
    }

    private companion object {
        const val IDENTIFIER = "65f0c0ffee65f0c0ffee65f0"
        const val OWN_VALIDATOR = "@Header(\"If-None-Match\")"
        const val GATEWAY_ROUTES = "services/gateway/src/routes"
        const val SINCE = "2026-12-28T00:00:00.000Z"

        /** Les routes qui répondent par une fonction nommée ailleurs dans leur fichier : c'est elle qui hache. */
        val relays = mapOf(
            "conversations/{conversationId}/receipts" to "getReceipts: guarded(",
            "social/posts" to "function envoyerFeedUnifie(",
        )

        /** Les routes qui ne posent ni `ETag` ni `Cache-Control` : `conditionalGetOnSend` hache les octets servis, pour toute l'application. */
        val hashedOnTheWire = setOf("translation-requests")
        val ownCaching = Regex("""(?i)['"](?:etag|cache-control)['"]""")
        val placeholder = Regex("""\{\w+\}""")
        val verb = Regex("""(?=@(?:GET|POST|PUT|PATCH|DELETE|HEAD|HTTP)\()""")
        val get = Regex("""^@GET\(\s*(?:"([^"]*)"|(ApiRoutes\w+\.\w+))\s*\)""")
        val registration = Regex("""\.get\s*(?:<[^()]*>)?\s*\(\s*['"`]([^'"`]*)['"`]""")
        val nextBlock = Regex("""\n(?:export )?(?:async )?function |\bfastify\.(?:get|post|put|patch|delete|route)\b|\n {4}\w+: guarded\(""")
        val hashed = Regex("""sendWithETag\(|computeETag\(|sendListingPage\(|sha256""")
    }
}
