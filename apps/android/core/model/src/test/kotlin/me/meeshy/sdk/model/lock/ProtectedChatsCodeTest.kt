package me.meeshy.sdk.model.lock

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ProtectedChatsCodeTest {

    @Test
    fun `les deux saisies doivent dire le meme code`() {
        assertThat(ProtectedChatsCodeDraft("nuage bleu", "nuage bleu").isReady).isTrue()
        assertThat(ProtectedChatsCodeDraft("4821", "4821").isReady).isTrue()
        assertThat(ProtectedChatsCodeDraft("nuage bleu", "nuage").isReady).isFalse()
        assertThat(ProtectedChatsCodeDraft("nuage bleu", "nuage gris").isReady).isFalse()
        assertThat(ProtectedChatsCodeDraft("abc", "abc").isReady).isFalse()
        assertThat(ProtectedChatsCodeDraft().isReady).isFalse()
    }

    @Test
    fun `l'ecart se dit a la premiere lettre fausse et jamais pendant que la seconde saisie avance juste`() {
        assertThat(ProtectedChatsCodeDraft("nuage", "").diverges).isFalse()
        assertThat(ProtectedChatsCodeDraft("nuage", "nua").diverges).isFalse()
        assertThat(ProtectedChatsCodeDraft("nuage", "nui").diverges).isTrue()
        assertThat(ProtectedChatsCodeDraft("nuage", "nuages").diverges).isTrue()
    }

    @Test
    fun `le code se reconnait malgre la majuscule et l'espace du clavier, et rien d'autre`() {
        val credential = ProtectedChatsCode.credentialFor("Nuage bleu")!!

        assertThat(ProtectedChatsCode.matches("nuage bleu", credential)).isTrue()
        assertThat(ProtectedChatsCode.matches(" Nuage bleu ", credential)).isTrue()
        assertThat(ProtectedChatsCode.matches("nuage", credential)).isFalse()
        assertThat(ProtectedChatsCode.matches("nuage bleu ciel", credential)).isFalse()
        assertThat(ProtectedChatsCode.matches("", credential)).isFalse()
    }

    @Test
    fun `trop court il est refuse, et quatre emojis comptent pour quatre`() {
        assertThat(ProtectedChatsCode.credentialFor(" ab ")).isNull()
        assertThat(ProtectedChatsCode.isLongEnough("🌙🌙")).isFalse()
        assertThat(ProtectedChatsCode.isLongEnough("🌙🌙🌙🌙")).isTrue()
    }

    @Test
    fun `ce qui est garde ne contient jamais le code et change a chaque fois`() {
        val first = ProtectedChatsCode.credentialFor("nuage")!!.encoded
        val second = ProtectedChatsCode.credentialFor("nuage")!!.encoded

        assertThat(first).doesNotContain("nuage")
        assertThat(first).isNotEqualTo(second)
        assertThat(ProtectedChatsCode.credentialFor("nuage").toString()).doesNotContain(first)
        assertThat(ProtectedChatsCodeDraft("nuage", "nuage").toString()).doesNotContain("nuage")
    }

    @Test
    fun `garde puis relu il reconnait le meme code`() {
        val kept = ProtectedChatsCredential.decode(ProtectedChatsCode.credentialFor("nuage")!!.encoded)!!

        assertThat(ProtectedChatsCode.matches("nuage", kept)).isTrue()
        assertThat(ProtectedChatsCode.matches("soleil", kept)).isFalse()
    }

    @Test
    fun `une valeur abimee ne se relit pas`() {
        val good = ProtectedChatsCode.credentialFor("nuage")!!.encoded
        val broken = listOf("", "nuage", "v2" + good.drop(2), good.dropLast(8), good.replace("2000", "0"), good.replace("2000", "x"), "v1\$2000\$é\$é")

        assertThat(broken.mapNotNull(ProtectedChatsCredential::decode)).isEmpty()
    }
}
