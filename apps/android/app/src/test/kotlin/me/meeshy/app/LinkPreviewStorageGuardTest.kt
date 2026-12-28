package me.meeshy.app

import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.app.i18n.ResourceTree
import org.junit.Test

/**
 * Le cache des aperçus de lien ne quitte jamais l'appareil (#19120, miroir Android d'IOS-05 #12768) : le titre, la
 * description et l'image qu'un site a rendus pour une adresse lue dans un message ne vivent qu'en MÉMOIRE
 * ([me.meeshy.app.chat.LinkPreviewStore], et pour le compte [me.meeshy.sdk.link.GatewayLinkPreviewFetcher], dont l'image
 * tient dans la réponse), et l'image d'un aperçu lu par l'appareil dans le cache disque par défaut de Coil, sous
 * `cacheDir`, qu'Android ne sauvegarde ni ne transfère jamais. Les règles d'extraction et `allowBackup` sont épinglées
 * par [NetworkSecurityGuardTest].
 *
 * Ce garde rougit le jour où la chaîne de l'aperçu prend un stockage durable (fichier, Room, DataStore, préférences,
 * cache disque d'OkHttp) ou où le chargeur d'images déplace son cache disque : ce jour-là, le stockage se pose dans
 * `noBackupFilesDir` ou `cacheDir`, l'ancien emplacement s'efface au lancement, et ce garde s'adapte avec lui.
 */
class LinkPreviewStorageGuardTest {

    private val root get() = ResourceTree.androidRoot()

    private val previewChain = listOf(
        "feature/chat/src/main/kotlin/me/meeshy/app/chat/LinkPreviewStore.kt",
        "sdk-core/src/main/kotlin/me/meeshy/sdk/link/LinkPreviewCache.kt",
        "sdk-core/src/main/kotlin/me/meeshy/sdk/link/LinkPreviewFetcher.kt",
        "sdk-core/src/main/kotlin/me/meeshy/sdk/link/GatewayLinkPreviewFetcher.kt",
        "sdk-core/src/main/kotlin/me/meeshy/sdk/link/LinkPreviewParser.kt",
        "sdk-core/src/main/kotlin/me/meeshy/sdk/link/LinkPreviewState.kt",
        "sdk-core/src/main/kotlin/me/meeshy/sdk/link/LinkMetadata.kt",
    )

    private val durableImports = listOf(
        "java.io.",
        "java.nio.file.",
        "android.content.",
        "androidx.room.",
        "androidx.datastore.",
        "me.meeshy.core.database.",
        "me.meeshy.core.datastore.",
        "me.meeshy.sdk.cache.",
        "okhttp3.Cache",
    )

    private val imageLoaderSources = listOf(
        "sdk-ui/src/main/kotlin/me/meeshy/ui/component/media/MeeshyImageLoader.kt",
        "app/src/main/kotlin/me/meeshy/app/MeeshyApplication.kt",
    )

    /** Ce qu'un import ne montre pas : une classe du même paquet, un nom pleinement qualifié, un dossier de l'app. */
    private val durableTokens = Regex(
        """\bFile\(|\bPaths\.|SharedPreferences|DataStore|\bRoom\b|KeyedJsonCache|LinksCache|LinkCacheRepository|""" +
            """okhttp3\.Cache|\bCache\(|filesDir|cacheDir|getExternal""",
    )

    private fun source(path: String): String = File(root, path).readText()

    private fun imports(text: String): List<String> =
        Regex("""^import\s+(\S+)""", RegexOption.MULTILINE).findAll(text).map { it.groupValues[1] }.toList()

    @Test
    fun `the preview chain imports no durable storage`() {
        val offending = previewChain.flatMap { path ->
            imports(source(path)).filter { imported -> durableImports.any(imported::startsWith) }.map { "$path → $it" }
        }

        assertThat(offending).isEmpty()
    }

    @Test
    fun `the preview chain names no durable storage in its code either`() {
        val offending = previewChain.flatMap { path ->
            durableTokens.findAll(source(path)).map { "$path → ${it.value}" }.toList()
        }

        assertThat(offending).isEmpty()
    }

    @Test
    fun `the preview card loads its image through the app's shared loader`() {
        val card = source("feature/chat/src/main/kotlin/me/meeshy/app/chat/LinkPreviewCard.kt")

        assertThat(card).doesNotContainMatch("""imageLoader\s*=""")
    }

    @Test
    fun `the preview fetcher gives its http client no disk cache`() {
        val fetcher = source("sdk-core/src/main/kotlin/me/meeshy/sdk/link/LinkPreviewFetcher.kt")

        assertThat(fetcher).contains("OkHttpClient.Builder()")
        assertThat(fetcher).doesNotContainMatch("""\.cache\s*\(""")
    }

    @Test
    fun `the image loader keeps the preview images in coil's default cache directory`() {
        val redirected = imageLoaderSources.filter { path -> Regex("""\.diskCache\s*[({]""").containsMatchIn(source(path)) }

        assertThat(redirected).isEmpty()
    }
}
