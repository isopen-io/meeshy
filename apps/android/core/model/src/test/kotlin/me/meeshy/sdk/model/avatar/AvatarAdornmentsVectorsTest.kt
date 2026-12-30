package me.meeshy.sdk.model.avatar

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlin.math.abs
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.Test

/**
 * Rejeu Android de `packages/shared/design/appearance/avatar-adornments-fixtures.json` (#22621, #22623) : ce que porte
 * un avatar a la taille et la place que la loi TypeScript lui donne. Sur divergence, le TS a raison.
 */
class AvatarAdornmentsVectorsTest {

    @Serializable
    private data class Point(val x: Double, val y: Double)

    @Serializable
    private data class Input(val nominal: Double, val outerRadius: Double? = null, val here: Boolean = false)

    @Serializable
    private data class Presence(val diameter: Double, val center: Point)

    @Serializable
    private data class Mood(val drawn: Boolean, val side: Double, val glyph: Double, val overhang: Double)

    @Serializable
    private data class CircleBadge(val drawn: Boolean, val diameter: Double, val glyph: Double, val center: Point)

    @Serializable
    private data class Peek(val drawn: Boolean, val diameter: Double, val glyph: Double, val center: Point)

    @Serializable
    private data class Battery(val drawn: Boolean, val iconWidth: Double, val iconHeight: Double, val showsLevel: Boolean, val offset: Point)

    @Serializable
    private data class Phone(val drawn: Boolean, val glyph: Double, val offset: Point)

    @Serializable
    private data class Orbit(val drawn: Boolean, val fontSize: Double, val radius: Double, val side: Double, val reach: Double)

    @Serializable
    private data class Expected(
        val rim: Double,
        val presence: Presence,
        val mood: Mood,
        val circle: CircleBadge,
        val peek: Peek,
        val battery: Battery,
        val phone: Phone,
        val orbit: Orbit,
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

    private fun numbers(value: AvatarAdornments): List<Double> = listOf(
        value.rim,
        value.presence.diameter, value.presence.center.x, value.presence.center.y,
        value.mood.side, value.mood.glyph, value.mood.overhang,
        value.circle.diameter, value.circle.glyph, value.circle.center.x, value.circle.center.y,
        value.peek.diameter, value.peek.glyph, value.peek.center.x, value.peek.center.y,
        value.battery.iconWidth, value.battery.iconHeight, value.battery.offset.x, value.battery.offset.y,
        value.phone.glyph, value.phone.offset.x, value.phone.offset.y,
        value.orbit.fontSize, value.orbit.radius, value.orbit.side, value.orbit.reach,
    )

    private fun numbers(value: Expected): List<Double> = listOf(
        value.rim,
        value.presence.diameter, value.presence.center.x, value.presence.center.y,
        value.mood.side, value.mood.glyph, value.mood.overhang,
        value.circle.diameter, value.circle.glyph, value.circle.center.x, value.circle.center.y,
        value.peek.diameter, value.peek.glyph, value.peek.center.x, value.peek.center.y,
        value.battery.iconWidth, value.battery.iconHeight, value.battery.offset.x, value.battery.offset.y,
        value.phone.glyph, value.phone.offset.x, value.phone.offset.y,
        value.orbit.fontSize, value.orbit.radius, value.orbit.side, value.orbit.reach,
    )

    private fun flags(value: AvatarAdornments): List<Boolean> =
        listOf(value.mood.drawn, value.circle.drawn, value.peek.drawn, value.battery.drawn, value.battery.showsLevel, value.phone.drawn, value.orbit.drawn)

    private fun flags(value: Expected): List<Boolean> =
        listOf(value.mood.drawn, value.circle.drawn, value.peek.drawn, value.battery.drawn, value.battery.showsLevel, value.phone.drawn, value.orbit.drawn)

    @Test
    fun `the shared file is read`() {
        assertThat(cases.size).isAtLeast(120)
    }

    @Test
    fun `every case renders the sizes anchors and thresholds of the TypeScript law`() {
        val failures = cases.filter { entry ->
            val resolved = AvatarAdornments.resolve(entry.input.nominal, entry.input.outerRadius, entry.input.here)
            val sameNumbers = numbers(resolved).zip(numbers(entry.expected)).all { (mine, theirs) -> abs(mine - theirs) <= TOLERANCE }
            !sameNumbers || flags(resolved) != flags(entry.expected)
        }.map { it.name }
        assertWithMessage("cas divergents").that(failures).isEmpty()
    }

    @Test
    fun `a decoration never resizes a badge`() {
        framedCases().forEach { entry ->
            val bare = AvatarAdornments.resolve(entry.input.nominal, here = entry.input.here)
            val framed = AvatarAdornments.resolve(entry.input.nominal, entry.input.outerRadius, entry.input.here)
            assertWithMessage(entry.name).that(sizes(framed)).isEqualTo(sizes(bare))
        }
    }

    @Test
    fun `a decoration that overflows pushes every badge out along its own corner`() {
        val overflowing = framedCases().filter { checkNotNull(it.input.outerRadius) > it.input.nominal / 2 }
        assertThat(overflowing).isNotEmpty()
        overflowing.forEach { entry ->
            val bare = AvatarAdornments.resolve(entry.input.nominal, here = entry.input.here)
            val framed = AvatarAdornments.resolve(entry.input.nominal, entry.input.outerRadius, entry.input.here)
            assertWithMessage("${entry.name} : présence").that(framed.presence.center.x).isGreaterThan(bare.presence.center.x)
            assertWithMessage("${entry.name} : humeur").that(framed.mood.overhang).isGreaterThan(bare.mood.overhang)
            assertWithMessage("${entry.name} : cercle").that(framed.circle.center.x).isLessThan(bare.circle.center.x)
            assertWithMessage("${entry.name} : regard").that(framed.peek.center.y).isLessThan(bare.peek.center.y)
            assertWithMessage("${entry.name} : batterie").that(framed.battery.offset.x).isLessThan(bare.battery.offset.x)
            assertWithMessage("${entry.name} : téléphone").that(framed.phone.offset.x).isLessThan(bare.phone.offset.x)
            assertWithMessage("${entry.name} : orbite").that(framed.orbit.radius).isAtLeast(bare.orbit.radius)
        }
    }

    private fun framedCases(): List<Case> = cases.filter { it.input.outerRadius != null && it.input.nominal > 0 }

    private fun sizes(value: AvatarAdornments): List<Double> = listOf(
        value.rim, value.presence.diameter, value.mood.side, value.mood.glyph, value.circle.diameter, value.circle.glyph,
        value.peek.diameter, value.peek.glyph, value.battery.iconWidth, value.battery.iconHeight, value.phone.glyph, value.orbit.fontSize,
    )

    private companion object {
        const val FIXTURE = "packages/shared/design/appearance/avatar-adornments-fixtures.json"
        const val TOLERANCE = 0.00011
    }
}
