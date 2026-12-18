package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #24493 — une suppression pour tous n'efface le clair que si elle vient de l'appareil qui l'a écrit, d'un appareil du
 * contact que j'ai vérifié, ou d'un des miens. Modèle de menace : serveur compromis qui ajoute sa paire sous un numéro
 * de plus, apprise sans trace avant ma première réponse.
 */
class EndToEndDeletionProofTest {

    private fun erases(fromOwnAccount: Boolean = false, author: Int? = 1, signal: Int = 1, verified: Boolean = false) =
        EndToEndDeletionProof.erasesPlaintext(fromOwnAccount, authorDeviceId = author, signalDeviceId = signal, signalDeviceVerified = verified)

    @Test
    fun `l'appareil qui a ecrit le clair l'efface`() {
        assertThat(erases(author = 3, signal = 3)).isTrue()
    }

    @Test
    fun `un autre appareil du meme contact, non verifie, n'efface pas`() {
        assertThat(erases(author = 1, signal = 2)).isFalse()
    }

    @Test
    fun `un autre appareil du contact que j'ai verifie efface`() {
        assertThat(erases(author = 1, signal = 2, verified = true)).isTrue()
    }

    @Test
    fun `un clair dont l'appareil auteur n'est pas connu ne s'efface que sur un appareil verifie`() {
        assertThat(erases(author = null, signal = 1)).isFalse()
        assertThat(erases(author = null, signal = 1, verified = true)).isTrue()
    }

    @Test
    fun `un de mes appareils efface, quel que soit celui qui a ecrit`() {
        assertThat(erases(fromOwnAccount = true, author = 1, signal = 2)).isTrue()
        assertThat(erases(fromOwnAccount = true, author = null, signal = 2)).isTrue()
    }
}
