package me.meeshy.sdk.model.banner

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlin.math.abs
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Test

/**
 * Rejeu Android de `packages/shared/design/appearance/entity-banner-fixtures.json` (#22624) : la bannière d'une entité
 * a la hauteur que la loi TypeScript lui donne sur chaque surface. Sur divergence, le TS a raison.
 */
class EntityBannerVectorsTest {

    @Serializable
    private data class Input(val surface: String, val width: Double, val avatar: Double? = null)

    @Serializable
    private data class Expected(
        val height: Double,
        val minHeight: Double,
        val maxHeight: Double,
        val aspect: Double,
        val avatarOverlap: Double,
    )

    @Serializable
    private data class Case(val name: String, val input: Input, val expected: Expected)

    @Serializable
    private data class Fixtures(val cases: List<Case>)

    private val json = Json { ignoreUnknownKeys = true }

    private val cases: List<Case> by lazy { json.decodeFromString(Fixtures.serializer(), fixtureText()).cases }

    private fun fixtureText(): String {
        var dir: File? = File(".").absoluteFile
        while (dir != null) {
            val candidate = File(dir, FIXTURE)
            if (candidate.isFile) return candidate.readText()
            dir = dir.parentFile
        }
        throw AssertionError("Fixture partagée introuvable : $FIXTURE")
    }

    private fun numbers(value: EntityBanner): List<Double> =
        listOf(value.height, value.minHeight, value.maxHeight, value.aspect, value.avatarOverlap)

    private fun numbers(value: Expected): List<Double> =
        listOf(value.height, value.minHeight, value.maxHeight, value.aspect, value.avatarOverlap)

    @Test
    fun `the shared file is read`() {
        assertThat(cases.size).isAtLeast(100)
    }

    @Test
    fun `every case renders the height bounds and avatar bite of the TypeScript law`() {
        val failures = cases.filter { entry ->
            val surface = EntityBannerSurface.entries.firstOrNull { it.wire == entry.input.surface }
            surface == null || !numbers(EntityBanner.resolve(surface, entry.input.width, entry.input.avatar))
                .zip(numbers(entry.expected))
                .all { (mine, theirs) -> abs(mine - theirs) <= TOLERANCE }
        }.map { it.name }
        assertWithMessage("cas divergents").that(failures).isEmpty()
    }

    @Test
    fun `every surface of the law has its Kotlin case and the hero ignores the width`() {
        assertThat(EntityBannerSurface.entries.map { it.wire }).containsExactly("ribbon", "strip", "link", "card", "hero").inOrder()
        assertThat(EntityBanner.resolve(EntityBannerSurface.HERO, 320.0).height)
            .isEqualTo(EntityBanner.resolve(EntityBannerSurface.HERO, 1024.0).height)
    }

    private companion object {
        const val FIXTURE = "packages/shared/design/appearance/entity-banner-fixtures.json"
        const val TOLERANCE = 0.00011
    }
}
