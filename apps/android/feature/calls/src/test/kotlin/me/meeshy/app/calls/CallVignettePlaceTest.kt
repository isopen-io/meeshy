package me.meeshy.app.calls

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.geometry.Offset
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.model.call.CallVignettePlacement
import org.junit.Test

/** #26108 — le porteur de la place : le glissé et le lancer, en px (ici 1 px = 1 dp, écran de 320 × 640). */
class CallVignettePlaceTest {
    private val placed = mutableListOf<CallVignettePlacement>()

    private fun place(placement: CallVignettePlacement = CallVignettePlacement()) = CallVignettePlace(
        placement = placement,
        scope = CoroutineScope(Dispatchers.Unconfined),
        stage = mutableStateOf(callVignetteStage(onPlaced = { placed += it })),
    )

    @Test
    fun `it starts at rest against the remembered edge, never in the header band`() {
        assertThat(place().position.value).isEqualTo(Offset(210f, 56f))
        assertThat(place(CallVignettePlacement(trailing = false, verticalFraction = 0.5f)).position.value)
            .isEqualTo(Offset(20f, 320f))
    }

    @Test
    fun `the finger is followed from where the vignette was grabbed`() {
        val place = place()

        place.grab()
        place.carry(Offset(-30f, 10f))
        val pointer = place.carry(Offset(-20f, 0f))

        assertThat(pointer).isEqualTo(Offset(160f, 66f))
        assertThat(place.travelledX).isEqualTo(-50f)
        assertThat(place.start).isEqualTo(Offset(210f, 56f))
    }

    @Test
    fun `released, it settles against the nearest edge and tells its host`() {
        val place = place()
        runBlocking { place.follow(Offset(40f, 300f)) }

        place.settle(Offset.Zero)

        assertThat(place.position.value).isEqualTo(Offset(20f, 300f))
        assertThat(placed).containsExactly(CallVignettePlacement(trailing = false, verticalFraction = 300f / 640f))
    }

    @Test
    fun `thrown, the momentum carries it to the other edge`() {
        val place = place()

        place.settle(Offset(-2000f, 0f))

        assertThat(place.position.value.x).isEqualTo(20f)
    }

    @Test
    fun `put on a side, it rests at the finger's height against that edge`() {
        val place = place()
        place.grab()
        place.carry(Offset(0f, 200f))

        place.restOnSide(trailing = false, pinned = true)

        assertThat(place.position.value).isEqualTo(Offset(20f, 256f))
        assertThat(placed).containsExactly(CallVignettePlacement(trailing = false, verticalFraction = 0.4f, onEdge = true))
    }

    @Test
    fun `new bounds bring it back inside without telling the host`() {
        val place = place()
        runBlocking {
            place.follow(Offset(900f, 900f))
            place.keepInside()
        }

        assertThat(place.position.value).isEqualTo(Offset(210f, 460f))
        assertThat(placed).isEmpty()
    }
}
