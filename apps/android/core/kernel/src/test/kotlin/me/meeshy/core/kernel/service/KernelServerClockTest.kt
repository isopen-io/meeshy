package me.meeshy.core.kernel.service

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import kotlinx.coroutines.test.runTest
import org.junit.Test

/** #24587 — une échéance du Kernel se juge à l'heure du serveur, même sur un appareil mal réglé. */
class KernelServerClockTest {

    private val server = Instant.parse("2026-12-25T10:00:00Z").toEpochMilli()
    private val header = "Fri, 25 Dec 2026 10:00:00 GMT"
    private val until = "2026-12-25T11:00:00.000Z"

    /** Un appareil en avance de deux heures : sans traduction, une pause d'une heure lui semblerait finie. */
    private val ahead = server + 7_200_000
    private val untilOnDevice = "2026-12-25T13:00:00Z"

    private fun service(status: Int, body: String, date: String? = header) =
        KernelService({ KernelResponse(status, body.encodeToByteArray(), date) }, now = { ahead })

    @Test
    fun `l'écart est ce dont l'appareil avance, le trajet n'en est pas un`() {
        assertThat(KernelServerClock.leadMs(header, ahead)).isEqualTo(7_200_000)
        assertThat(KernelServerClock.leadMs(header, server - 600_000)).isEqualTo(-600_000)
        assertThat(KernelServerClock.leadMs(header, server + 2_000)).isEqualTo(0)
        assertThat(KernelServerClock.leadMs(null, ahead)).isEqualTo(0)
        assertThat(KernelServerClock.leadMs("hier", ahead)).isEqualTo(0)
        assertThat(KernelServerClock.onDevice("illisible", 7_200_000)).isEqualTo("illisible")
    }

    @Test
    fun `un appareil en avance voit la pause entière, et la fin de sa session`() = runTest {
        val status = service(200, """{"success":true,"data":{"state":"ACTIVE","ready":true,"lockedUntil":"$until","unlockRetryAt":"$until"}}""").status()
        assertThat(status.lockedUntil).isEqualTo(untilOnDevice)
        assertThat(status.unlockRetryAt).isEqualTo(untilOnDevice)

        val grant = service(200, """{"success":true,"data":{"sessionToken":"s","expiresAt":"$until","epoch":1}}""").unlockFinish("l", "f", session = "outer")
        assertThat(grant.expiresAt).isEqualTo(untilOnDevice)
    }

    @Test
    fun `un refus porte sa pause en heure de l'appareil aussi`() = runTest {
        val locked = service(423, """{"success":false,"error":"x","code":"KERNEL_LOCKED","lockedUntil":"$until","consecutiveFailures":3}""").unlockAbort("l")
        assertThat(locked).isEqualTo(KernelServiceError.Locked(untilOnDevice, 3))

        val wrong = service(403, """{"success":false,"error":"x","code":"KERNEL_WRONG_CODE","lockedUntil":"$until","consecutiveFailures":3}""").unlockAbort("l")
        assertThat((wrong as KernelServiceError.WrongCode).failure.lockedUntil).isEqualTo(untilOnDevice)
    }

    @Test
    fun `sans date servie, rien ne change`() = runTest {
        val status = service(200, """{"success":true,"data":{"state":"ACTIVE","ready":true,"lockedUntil":"$until"}}""", date = null).status()
        assertThat(status.lockedUntil).isEqualTo(until)
    }
}
