package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #17253 — LA VOIX ARRIVE EN MOINS DE 250 MS APRÈS L'APPUI. Le fragmenter
 * Android attendait ~120 ms de voix avant de rien émettre : le premier son
 * attendait donc un fragment complet. Attendu : un PREMIER fragment court dès
 * la première trame AAC (~21 ms), les suivants reprenant le rythme de 120 ms
 * (`TalkieContract.FRAGMENT_DURATION_MS`, inchangé).
 */
class TalkieFirstFragmentLatency17253Test {

    @Test
    fun `la premiere trame emet deja un fragment court`() {
        val fragmenter = TalkieFragmenter()

        val completed = fragmenter.append(ByteArray(10), 21.0, atMs = 1_000L)

        assertThat(completed).hasSize(1)
        assertThat(completed.single().data.size).isEqualTo(10)
        assertThat(completed.single().durationMs).isEqualTo(21.0)
        assertThat(completed.single().capturedAtMs).isEqualTo(1_000L)
        assertThat(fragmenter.flush()).isNull()
    }

    @Test
    fun `apres le premier fragment court, le suivant attend 120 ms de voix`() {
        val fragmenter = TalkieFragmenter()
        fragmenter.append(ByteArray(10), 21.0, atMs = 1_000L)

        // 5 trames de 21 ms = 105 ms : pas encore un fragment.
        val early = (0 until 5).map { fragmenter.append(ByteArray(10), 21.0, atMs = 2_000L + it) }
        assertThat(early.all { it.isEmpty() }).isTrue()

        // La 6e trame porte le fragment à 126 ms : il part, horodaté de sa première trame.
        val sixth = fragmenter.append(ByteArray(10), 21.0, atMs = 2_005L)
        assertThat(sixth).hasSize(1)
        assertThat(sixth.single().data.size).isEqualTo(60)
        assertThat(sixth.single().durationMs).isEqualTo(126.0)
        assertThat(sixth.single().capturedAtMs).isEqualTo(2_000L)
        assertThat(fragmenter.flush()).isNull()
    }

    @Test
    fun `une trame vide ne consomme pas le premier fragment`() {
        val fragmenter = TalkieFragmenter()

        assertThat(fragmenter.append(ByteArray(0), 21.0, atMs = 1_000L)).isEmpty()

        val completed = fragmenter.append(ByteArray(10), 21.0, atMs = 1_000L)
        assertThat(completed).hasSize(1)
        assertThat(completed.single().data.size).isEqualTo(10)
    }

    @Test
    fun `le premier fragment court ne fait pas depasser le plafond d'octets des suivants`() {
        val fragmenter = TalkieFragmenter(maxChunkBytes = 25, fragmentDurationMs = 1_000.0)

        assertThat(fragmenter.append(ByteArray(10), 10.0, atMs = 0L).map { it.data.size }).containsExactly(10)
        assertThat(fragmenter.append(ByteArray(10), 10.0, atMs = 0L)).isEmpty()
        assertThat(fragmenter.append(ByteArray(10), 10.0, atMs = 1L)).isEmpty()
        assertThat(fragmenter.flush()?.data?.size).isEqualTo(20)
    }
}
