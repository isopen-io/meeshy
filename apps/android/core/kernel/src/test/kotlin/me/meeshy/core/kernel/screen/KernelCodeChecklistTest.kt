package me.meeshy.core.kernel.screen

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.time.LocalDate
import org.junit.Test

/** La règle d'un code neuf (#23915), miroir de `KernelSetupFlowTests` d'iOS : les mêmes codes passent, les mêmes tombent. */
class KernelCodeChecklistTest {

    private val today = LocalDate.of(2026, 12, 25)
    private val person = listOf("alice", "Alice", "Martin")

    private fun check(code: String, kind: KernelCodeKind = KernelCodeKind.ALPHANUMERIC, words: List<String> = person) =
        KernelCodeChecklist.evaluate(code, kind, words, today)

    @Test
    fun `marie1, abcdef et azertyui sont refuses a la creation`() {
        for (code in listOf("marie1", "abcdef", "azertyui")) {
            assertWithMessage(code).that(check(code).passes).isFalse()
        }
    }

    @Test
    fun `un code alphanumerique respecte les quatre regles`() {
        val solid = check("k7m2p9xa")

        assertThat(solid.passes).isTrue()
        assertThat(solid.firstBrokenRule).isNull()
    }

    @Test
    fun `chaque refus dit la premiere regle qui manque`() {
        assertThat(check("k7m2").firstBrokenRule).isEqualTo(KernelCodeRequirement.LENGTH)
        assertThat(check("kfmvprxa").firstBrokenRule).isEqualTo(KernelCodeRequirement.MIX)
        assertThat(check("azerty12").firstBrokenRule).isEqualTo(KernelCodeRequirement.SEQUENCE)
        assertThat(check("martin2024").firstBrokenRule).isEqualTo(KernelCodeRequirement.PERSONAL)
    }

    @Test
    fun `les suites des claviers azerty, qwerty et qwertz sont refusees, dans les deux sens et en majuscules`() {
        for (code in listOf("AZERTY12", "qwerty99", "qwertz77", "poiuyt55", "abcdefg1", "aaaaaaaa")) {
            assertWithMessage(code).that(check(code).notASequence).isFalse()
        }
    }

    @Test
    fun `une date et le nom de la personne sont refuses, un mot de deux lettres ne l'est pas`() {
        assertThat(check("14031998", KernelCodeKind.DIGITS).notPersonal).isFalse()
        assertThat(check("xxALICE77").notPersonal).isFalse()
        assertThat(check("k7lim2p9", words = listOf("li")).notPersonal).isTrue()
    }

    @Test
    fun `un code a chiffres suit la meme loi, sans exiger de lettres`() {
        assertThat(check("849273", KernelCodeKind.DIGITS).passes).isTrue()
        assertThat(check("123456", KernelCodeKind.DIGITS).firstBrokenRule).isEqualTo(KernelCodeRequirement.SEQUENCE)
        assertThat(check("111111", KernelCodeKind.DIGITS).firstBrokenRule).isEqualTo(KernelCodeRequirement.SEQUENCE)
        assertThat(check("84927", KernelCodeKind.DIGITS).firstBrokenRule).isEqualTo(KernelCodeRequirement.LENGTH)
        assertThat(check("140398", KernelCodeKind.DIGITS).firstBrokenRule).isEqualTo(KernelCodeRequirement.PERSONAL)
    }

    @Test
    fun `la solidite monte avec le code, celle des chiffres plafonne a moyen`() {
        assertThat(check("").strength).isAtMost(1)
        assertThat(check("k7m2p9xa").strength).isEqualTo(3)
        assertThat(check("k7m2p9xa4qzr").strength).isEqualTo(4)
        assertThat(check("849273", KernelCodeKind.DIGITS).strength).isEqualTo(2)
        assertThat(check("123456", KernelCodeKind.DIGITS).strength).isEqualTo(1)
        assertThat(check("84", KernelCodeKind.DIGITS).strength).isEqualTo(0)
    }

    @Test
    fun `les exemples montres passent la regle qu'ils illustrent`() {
        for (kind in KernelCodeKind.entries) assertWithMessage(kind.name).that(check(kind.sample, kind).passes).isTrue()
        assertThat(KernelCodeKind.ALPHANUMERIC.sampleStrength).isGreaterThan(KernelCodeKind.DIGITS.sampleStrength)
    }
}
