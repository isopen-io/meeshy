package me.meeshy.sdk.net

import me.meeshy.sdk.model.chat.MessageWindowQuery
import okhttp3.Interceptor
import okhttp3.Response

/**
 * Pose sur chaque lecture de messages ce que le lecteur en lit ([MessageWindowQuery], #26651) : ses langues, et le
 * renoncement au décompte de la page récente. Un seul site pour toutes les fenêtres, l'ouverture, la pagination, le
 * rattrapage et le préchargement : la même question part toujours sous la même forme, donc son `ETag` reste valable de
 * l'une à l'autre. [readerLanguages] se relit à chaque requête : un changement de langue vaut dès la suivante.
 */
class MessageWindowInterceptor(
    private val readerLanguages: () -> List<String>,
) : Interceptor {

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val url = request.url
        if (request.method != "GET" || url.pathSegments.lastOrNull() !in windowRoutes) return chain.proceed(request)
        val additions = MessageWindowQuery.additions(request.method, url.pathSegments, url.queryParameterNames, readerLanguages())
        if (additions.isEmpty()) return chain.proceed(request)
        val asked = url.newBuilder().apply { additions.forEach { (name, value) -> addQueryParameter(name, value) } }.build()
        return chain.proceed(request.newBuilder().url(asked).build())
    }

    private companion object {
        val windowRoutes = setOf("messages", "sync")
    }
}
