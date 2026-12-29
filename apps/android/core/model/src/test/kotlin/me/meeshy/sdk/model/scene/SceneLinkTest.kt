package me.meeshy.sdk.model.scene

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import org.junit.Test

/** Un lien posé sur une scène n'ouvre que le web (#25072) — les cas de `packages/shared/__tests__/scene-link.test.ts`. */
class SceneLinkTest {

    @Test
    fun `une adresse web s ouvre`() {
        listOf("https://meeshy.me/p/abc", "http://example.org", "HTTPS://Example.org/a?b=c#d").forEach { url ->
            assertWithMessage(url).that(SceneLink.isSafe(url)).isTrue()
            assertWithMessage(url).that(SceneLink.safe(url)).isEqualTo(url)
        }
    }

    @Test
    fun `tout ce qui n est pas une adresse web sans identifiants est refuse`() {
        listOf(
            "javascript:alert(1)",
            "JavaScript:alert(1)",
            "file:///etc/passwd",
            "data:text/html,<script>alert(1)</script>",
            "meeshy://conversation/1",
            "ftp://example.org",
            "https://user:secret@example.org",
            "https://banque.fr@pirate.io",
            "https://",
            "https:///chemin",
            "https:example.org",
            "https://exa mple.org",
            " https://example.org",
            "https://example.org/\n",
            "https://example.org/\u0000",
            "https://example.org/\u007f",
            "https://example.org/\u00a0",
            "https://banque.fr\\@pirate.io",
            "",
        ).forEach { url ->
            assertWithMessage(url).that(SceneLink.isSafe(url)).isFalse()
            assertWithMessage(url).that(SceneLink.safe(url)).isNull()
        }
        assertThat(SceneLink.safe(null)).isNull()
    }

    @Test
    fun `une adresse trop longue est refusee`() {
        assertThat(SceneLink.isSafe("https://example.org/${"a".repeat(2100)}")).isFalse()
        val limit = "https://example.org/".length
        assertThat(SceneLink.isSafe("https://example.org/${"a".repeat(SceneLink.MAX_LENGTH - limit)}")).isTrue()
    }

    @Test
    fun `l adresse qu un sticker porte se lit dans son emplacement, relue par la loi`() {
        assertThat(SceneLink.urlOf(mapOf("linkUrl" to "https://meeshy.me"))).isEqualTo("https://meeshy.me")
        assertThat(SceneLink.urlOf(mapOf("linkUrl" to "javascript:alert(1)"))).isNull()
        assertThat(SceneLink.urlOf(mapOf("text" to "Bonjour"))).isNull()
        assertThat(SceneLink.urlOf(emptyMap())).isNull()
    }

    @Test
    fun `les emplacements d un lien sont l adresse et son hote, le titre seulement s il existe`() {
        assertThat(SceneLink.slots("https://www.lemonde.fr/x")).isEqualTo(mapOf("linkUrl" to "https://www.lemonde.fr/x", "linkHost" to "lemonde.fr"))
        assertThat(SceneLink.slots("https://lemonde.fr/x", title = "  Le Monde "))
            .isEqualTo(mapOf("linkUrl" to "https://lemonde.fr/x", "linkHost" to "lemonde.fr", "linkTitle" to "Le Monde"))
        assertThat(SceneLink.slots("https://lemonde.fr/x", title = " ")).doesNotContainKey("linkTitle")
        assertThat(SceneLink.slots("javascript:alert(1)")).isNull()
    }

    @Test
    fun `dans le champ Lien, l auteur a dit qu il ecrivait une adresse`() {
        assertThat(SceneLink.typed("exemple.museum")?.url).isEqualTo("https://exemple.museum")
        assertThat(SceneLink.typed(" meeshy.me/a ")?.url).isEqualTo("https://meeshy.me/a")
        assertThat(SceneLink.typed("meeshy.me:8080/a")?.url).isEqualTo("https://meeshy.me:8080/a")
        assertThat(SceneLink.typed("HTTP://meeshy.me")?.url).isEqualTo("HTTP://meeshy.me")
        assertThat(SceneLink.typed("meeshy")?.host).isEqualTo("meeshy")
    }

    @Test
    fun `dans le champ Lien, un autre schema, des identifiants ou une phrase ne sont jamais reecrits`() {
        listOf("va voir meeshy.me", "jc@meeshy.me", "javascript:alert(1)", "mailto:jc@meeshy.me", "https://banque.fr@pirate.io", "", "  ").forEach {
            assertWithMessage(it).that(SceneLink.typed(it)).isNull()
        }
    }

    @Test
    fun `seul un sticker de la famille lien ouvre une adresse`() {
        val slots = mapOf("linkUrl" to "https://meeshy.me")
        assertThat(SceneLink.of("link.note", slots)).isEqualTo("https://meeshy.me")
        assertThat(SceneLink.of("text.neon", slots)).isNull()
        assertThat(SceneLink.of("", slots)).isNull()
        assertThat(SceneLink.of("link.card", mapOf("linkUrl" to "https://banque.fr@pirate.io"))).isNull()
    }
}
