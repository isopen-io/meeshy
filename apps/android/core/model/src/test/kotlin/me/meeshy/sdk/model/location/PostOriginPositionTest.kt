package me.meeshy.sdk.model.location

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.model.PrivacyPreferences
import org.junit.Test

class PostOriginPositionTest {

    @Test
    fun `the precise position is rounded to the city grid before it leaves the device`() {
        val origin = PostOriginPosition.of(48.8973, 2.2364, "Courbevoie", "fr")!!

        assertThat(origin.latitude).isEqualTo(48.9)
        assertThat(origin.longitude).isEqualTo(2.2)
        assertThat(origin.city).isEqualTo("Courbevoie")
        assertThat(origin.countryCode).isEqualTo("FR")
    }

    @Test
    fun `a negative coordinate rounds without floating noise`() {
        val origin = PostOriginPosition.of(-34.6037, -58.3816)!!

        assertThat(origin.latitude).isEqualTo(-34.6)
        assertThat(origin.longitude).isEqualTo(-58.4)
        assertThat(origin.longitude.toString()).isEqualTo("-58.4")
    }

    @Test
    fun `a coordinate off the globe or not finite gives no origin`() {
        assertThat(PostOriginPosition.of(91.0, 0.0)).isNull()
        assertThat(PostOriginPosition.of(0.0, -180.5)).isNull()
        assertThat(PostOriginPosition.of(Double.NaN, 2.0)).isNull()
        assertThat(PostOriginPosition.of(48.0, Double.POSITIVE_INFINITY)).isNull()
    }

    @Test
    fun `the city is trimmed and bounded, a malformed country is dropped`() {
        val long = "x".repeat(200)

        val origin = PostOriginPosition.of(1.0, 1.0, "  $long  ", "FRA")!!
        val blank = PostOriginPosition.of(1.0, 1.0, "   ", "f1")!!

        assertThat(origin.city).hasLength(PostOriginPosition.MAX_CITY_LENGTH)
        assertThat(origin.countryCode).isNull()
        assertThat(blank.city).isNull()
        assertThat(blank.countryCode).isNull()
    }

    @Test
    fun `the wire shape is the gateway originPosition and omits what the device does not know`() {
        val wire = Json { explicitNulls = false }

        val full = wire.parseToJsonElement(wire.encodeToString(PostOriginPosition.serializer(), PostOriginPosition.of(48.8973, 2.2364, "Courbevoie", "FR")!!)).jsonObject
        val bare = wire.parseToJsonElement(wire.encodeToString(PostOriginPosition.serializer(), PostOriginPosition.of(48.8973, 2.2364)!!)).jsonObject

        assertThat(full.keys).containsExactly("latitude", "longitude", "city", "countryCode")
        assertThat(full["latitude"]!!.jsonPrimitive.content).isEqualTo("48.9")
        assertThat(full["city"]!!.jsonPrimitive.content).isEqualTo("Courbevoie")
        assertThat(bare.keys).containsExactly("latitude", "longitude")
    }

    @Test
    fun `the city is attached only with a granted permission and the setting not turned off`() {
        assertThat(PostOriginPolicy.attaches(PrivacyPreferences(), locationPermissionGranted = true)).isTrue()
        assertThat(PostOriginPolicy.attaches(null, locationPermissionGranted = true)).isTrue()
        assertThat(PostOriginPolicy.attaches(PrivacyPreferences(), locationPermissionGranted = false)).isFalse()
        assertThat(PostOriginPolicy.attaches(PrivacyPreferences(attachCityToPublications = false), locationPermissionGranted = true)).isFalse()
    }

    @Test
    fun `the budget never delays a publication more than a second and a half`() {
        assertThat(PostOriginPolicy.BUDGET_MILLIS).isAtMost(1_500L)
        assertThat(PostOriginPolicy.FIX_BUDGET_MILLIS).isLessThan(PostOriginPolicy.BUDGET_MILLIS)
    }
}
