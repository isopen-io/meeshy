package me.meeshy.app.chat.appearance

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.attachment.AttachmentAddress
import me.meeshy.sdk.mediahub.BackgroundPhotoSource
import me.meeshy.sdk.model.AutoDownloadPolicy
import me.meeshy.sdk.model.MediaDownloadPreferences
import me.meeshy.sdk.model.NetworkCondition
import org.junit.Test

/**
 * #26356 — la vidéo d'un fond : déjà sur l'appareil, elle joue sans rien demander ; sinon elle se télécharge UNE fois,
 * quand le réglage des vidéos et le réseau l'admettent, sous l'adresse que la passerelle vient de redonner.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class BackgroundFilmLoaderTest {

    private val identity = "https://gate.example/api/v1/attachments/v1"
    private val known = "https://gate.example/api/v1/attachments/file/2026/12/plage.mp4"
    private val byRoute = BackgroundPhotoSource(null, identity, authenticated = true, identityUrl = identity)

    private class Fixture(
        condition: NetworkCondition = NetworkCondition.WIFI,
        policy: AutoDownloadPolicy = AutoDownloadPolicy.WIFI_ONLY,
        saver: Boolean = false,
        val held: MutableSet<String> = mutableSetOf(),
        var arrives: Boolean = true,
        var address: AttachmentAddress = AttachmentAddress.Fresh("/api/v1/attachments/signed/plage.mp4"),
    ) {
        val condition = MutableStateFlow(condition)
        val preferences = MutableStateFlow(MediaDownloadPreferences(video = policy))
        val dataSaver = MutableStateFlow(saver)
        val asked = mutableListOf<String>()
        val fetched = mutableListOf<Pair<String, String>>()

        private val cache = object : BackgroundFilmCache {
            override suspend fun isOnDevice(address: String): Boolean = address in held

            override suspend fun fetch(address: String, identity: String): Boolean {
                fetched += address to identity
                if (arrives) held += identity
                return arrives
            }
        }

        val films = BackgroundFilmLoader(
            cache = cache,
            address = { id -> asked += id; address },
            condition = this.condition,
            preferences = preferences,
            dataSaver = dataSaver,
            apiBaseUrl = "https://gate.example/api/v1",
        )
    }

    /** Ce que le fil reçoit pendant [act], le fond restant ouvert. */
    private suspend fun TestScope.shown(f: Fixture, source: BackgroundPhotoSource = byRoute, act: suspend () -> Unit = {}): List<BackgroundFilm> {
        val seen = mutableListOf<BackgroundFilm>()
        val watching = launch { f.films.film("v1", source).toList(seen) }
        runCurrent()
        act()
        runCurrent()
        watching.cancelAndJoin()
        return seen
    }

    @Test
    fun `deja sur l appareil, elle joue hors ligne sans rien demander`() = runTest {
        val f = Fixture(condition = NetworkCondition.OFFLINE, held = mutableSetOf(identity))

        assertThat(shown(f)).containsExactly(BackgroundFilm.Ready(identity))
        assertThat(f.asked).isEmpty()
        assertThat(f.fetched).isEmpty()
    }

    @Test
    fun `deja lue dans le fil, elle joue sous l adresse que le fil connait`() = runTest {
        val f = Fixture(condition = NetworkCondition.OFFLINE, held = mutableSetOf(known))

        assertThat(shown(f, BackgroundPhotoSource(null, known, identityUrl = identity))).containsExactly(BackgroundFilm.Ready(known))
        assertThat(f.asked).isEmpty()
    }

    @Test
    fun `absente, elle se telecharge une fois sous l adresse du moment et se range sous son identite`() = runTest {
        val f = Fixture()

        assertThat(shown(f)).containsExactly(BackgroundFilm.Ready(identity))
        assertThat(f.fetched).containsExactly("https://gate.example/api/v1/attachments/signed/plage.mp4" to identity)

        assertThat(shown(f)).containsExactly(BackgroundFilm.Ready(identity))
        assertThat(f.fetched).hasSize(1)
    }

    @Test
    fun `le reglage des videos decide du reseau`() = runTest {
        val f = Fixture(condition = NetworkCondition.GOOD_CELLULAR)

        val seen = shown(f) {
            assertThat(f.asked).isEmpty()
            f.condition.value = NetworkCondition.WIFI
        }

        assertThat(seen).containsExactly(BackgroundFilm.Ready(identity))
        assertThat(shown(Fixture(policy = AutoDownloadPolicy.NEVER))).isEmpty()
        assertThat(shown(Fixture(condition = NetworkCondition.OFFLINE, policy = AutoDownloadPolicy.ALWAYS))).isEmpty()
    }

    @Test
    fun `l economie de donnees retient le telechargement, meme sous Toujours`() = runTest {
        val f = Fixture(condition = NetworkCondition.BAD_CELLULAR, policy = AutoDownloadPolicy.ALWAYS, saver = true)

        val seen = shown(f) {
            assertThat(f.asked).isEmpty()
            f.dataSaver.value = false
        }

        assertThat(seen).containsExactly(BackgroundFilm.Ready(identity))
    }

    @Test
    fun `une piece disparue le dit et ne se redemande pas`() = runTest {
        val f = Fixture(address = AttachmentAddress.Gone)

        val seen = shown(f) { f.condition.value = NetworkCondition.GOOD_CELLULAR }

        assertThat(seen).containsExactly(BackgroundFilm.Gone)
        assertThat(f.asked).hasSize(1)
        assertThat(f.fetched).isEmpty()
    }

    @Test
    fun `une panne garde l image fixe et se reprend au changement de reseau`() = runTest {
        val f = Fixture(address = AttachmentAddress.Unavailable, policy = AutoDownloadPolicy.ALWAYS)

        val seen = shown(f) {
            f.address = AttachmentAddress.Fresh("/api/v1/attachments/signed/plage.mp4")
            f.arrives = false
            f.condition.value = NetworkCondition.GOOD_CELLULAR
            runCurrent()
            assertThat(f.fetched).hasSize(1)
            f.arrives = true
            f.condition.value = NetworkCondition.WIFI
        }

        assertThat(seen).containsExactly(BackgroundFilm.Ready(identity))
        assertThat(f.fetched).hasSize(2)
    }

    @Test
    fun `seule la passerelle dit qu une piece a disparu`() = runTest {
        assertThat(Fixture(address = AttachmentAddress.Gone).films.isGone("v1")).isTrue()
        assertThat(Fixture(address = AttachmentAddress.Unavailable).films.isGone("v1")).isFalse()
        assertThat(Fixture().films.isGone("v1")).isFalse()
    }
}
