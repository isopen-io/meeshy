package me.meeshy.ui.component.lottie

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import org.junit.Test
import java.io.File

/**
 * Le type d'abord, TOUJOURS — sur une JVM nue, sans Robolectric : `org.json` y est la copie de `org.json:json`
 * (socket.io), dont les objets ne gardent pas l'ordre des clés. C'est la copie que l'app publiée utilisait une fois
 * renommée par R8 (3.1.3) : chaque ellipse y perdait sa taille et l'app tombait au premier contour d'avatar animé,
 * alors que le débogage et Robolectric, qui lisent l'`org.json` d'Android, restaient verts (#22091).
 */
class LottieTypeFirstTest {

    @Test
    fun `une ellipse garde son type en tete puis ses cles dans leur ordre`() {
        val normalized = LottieTypeFirst.normalize("""{"nm":"rond","d":1,"p":{"a":0,"k":[0,0]},"s":{"a":0,"k":[46.5,46]},"ty":"el"}""")

        assertThat(normalized).isEqualTo("""{"ty":"el","nm":"rond","d":1,"p":{"a":0,"k":[0,0]},"s":{"a":0,"k":[46.5,46]}}""")
    }

    @Test
    fun `chaque film d'apparence embarque sort avec le type en tete de chaque objet`() {
        val films = checkNotNull(BUNDLED.listFiles { file -> file.extension == "json" }) { "films introuvables : $BUNDLED" }
        assertThat(films).isNotEmpty()

        val misplaced = films.filter { typeAfterAnotherKey(Json.parseToJsonElement(LottieTypeFirst.normalize(it.readText()))) }

        assertWithMessage("films dont une forme perd les clés posées avant son type").that(misplaced.map { it.name }).isEmpty()
    }

    private fun typeAfterAnotherKey(value: JsonElement): Boolean = when (value) {
        is JsonObject -> ("ty" in value && value.keys.first() != "ty") || value.values.any(::typeAfterAnotherKey)
        is JsonArray -> value.any(::typeAfterAnotherKey)
        else -> false
    }

    private companion object {
        val BUNDLED = File("../sdk-core/src/main/assets/appearance-lottie")
    }
}
