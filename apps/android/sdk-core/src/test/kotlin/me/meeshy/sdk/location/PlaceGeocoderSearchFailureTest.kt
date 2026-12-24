package me.meeshy.sdk.location

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowGeocoder

/** Une panne du service de lieux n'est pas « aucun lieu » (#26246) : la recherche la lève, l'adresse d'un point l'ignore. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PlaceGeocoderSearchFailureTest {

    private val geocoder = AndroidPlaceGeocoder(RuntimeEnvironment.getApplication(), Dispatchers.Unconfined)

    @Test
    fun `sans service de lieux, chercher lève une panne`() = runBlocking {
        ShadowGeocoder.setIsPresent(false)
        val answer = runCatching { geocoder.search("gare", near = null, limit = 8) }
        assertThat(answer.exceptionOrNull()).isInstanceOf(IOException::class.java)
    }

    @Test
    fun `sans service de lieux, un point reste sans adresse`() = runBlocking {
        ShadowGeocoder.setIsPresent(false)
        assertThat(geocoder.reverse(me.meeshy.sdk.model.location.GeoPoint(48.0, 2.0))).isNull()
    }
}
