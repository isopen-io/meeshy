package me.meeshy.app.startup

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #22012 — la base chiffrée s'ouvrait sur le fil principal, au milieu de l'injection de l'Application (25 % de
 * celle-ci dans le profil du S8). Elle s'ouvre désormais sur un fil à elle, lancé dès `attachBaseContext` : quand
 * l'injection la demande, elle est prête ou en cours d'ouverture.
 */
class EarlyDatabaseWarmUpTest {

    private class RecordingSpawn {
        val started = mutableListOf<Runnable>()
        fun spawn(task: Runnable) {
            started += task
        }
    }

    @Test
    fun `start hands the opening to another thread and returns at once`() {
        val spawn = RecordingSpawn()
        var opens = 0

        EarlyDatabaseWarmUp.start(open = { opens++ }, spawn = spawn::spawn)

        assertThat(opens).isEqualTo(0)
        assertThat(spawn.started).hasSize(1)
        spawn.started.single().run()
        assertThat(opens).isEqualTo(1)
    }

    @Test
    fun `an unreadable database never escapes the warm-up thread`() {
        val spawn = RecordingSpawn()

        EarlyDatabaseWarmUp.start(open = { throw IllegalStateException("sqlcipher") }, spawn = spawn::spawn)

        spawn.started.single().run()
    }

    @Test
    fun `the default spawn runs the opening off the calling thread`() {
        val caller = Thread.currentThread()
        var opener: Thread? = null
        val done = java.util.concurrent.CountDownLatch(1)

        EarlyDatabaseWarmUp.start(open = {
            opener = Thread.currentThread()
            done.countDown()
        })

        assertThat(done.await(5, java.util.concurrent.TimeUnit.SECONDS)).isEqualTo(true)
        assertThat(opener).isNotSameInstanceAs(caller)
    }
}
