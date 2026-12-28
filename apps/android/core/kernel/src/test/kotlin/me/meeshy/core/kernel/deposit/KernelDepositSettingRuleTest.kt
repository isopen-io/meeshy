package me.meeshy.core.kernel.deposit

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.deposit.KernelDepositMode.ALLOWED
import me.meeshy.core.kernel.deposit.KernelDepositMode.CODE_REQUIRED
import org.junit.Test

/** La règle du réglage à l'ouverture (#25158, § 7) : le plus strict gagne, et seul un sceau relâche. */
class KernelDepositSettingRuleTest {
    private val vault = KernelDepositVault("0123456789abcdef01234567", 3)
    private val masterKey = ByteArray(32) { 7 }
    private val otherKey = ByteArray(32) { 8 }

    private fun seal(version: Int, mode: KernelDepositMode, vault: KernelDepositVault = this.vault, key: ByteArray = masterKey) =
        KernelDepositSetting(vault, version, mode).seal(key)

    private fun remembered(version: Int, mode: KernelDepositMode, key: ByteArray = masterKey, vault: KernelDepositVault = this.vault) =
        KernelDepositMemory(seal(version, mode, vault, key), requiresCode = mode == CODE_REQUIRED, version = version)

    private fun atOpening(memory: KernelDepositMemory, seal: String?, requiresCode: Boolean = false, vault: KernelDepositVault = this.vault) =
        KernelDepositSettingRule.atOpening(memory, KernelDepositServedSetting(requiresCode, seal), vault, masterKey)

    @Test
    fun `un coffre dont le reglage n'a jamais ete touche permet l'ajout sans code`() {
        val verdict = atOpening(KernelDepositMemory(), seal = null)
        assertThat(verdict.memory).isEqualTo(KernelDepositMemory())
        assertThat(verdict.mayPin).isTrue()
    }

    @Test
    fun `sans memoire, un sceau de ce coffre se retient et decide`() {
        val strict = seal(4, CODE_REQUIRED)
        assertThat(atOpening(KernelDepositMemory(), strict, requiresCode = true).memory).isEqualTo(KernelDepositMemory(strict, requiresCode = true, version = 4))
        val open = seal(5, ALLOWED)
        assertThat(atOpening(KernelDepositMemory(), open).memory).isEqualTo(KernelDepositMemory(open, requiresCode = false, version = 5))
    }

    @Test
    fun `sans memoire, un sceau illisible ou d'une autre epoque exige le code`() {
        listOf("illisible", seal(4, ALLOWED, key = otherKey), seal(4, ALLOWED, vault = vault.copy(epoch = 2))).forEach {
            assertThat(atOpening(KernelDepositMemory(), it).memory.requiresCode).isTrue()
        }
    }

    @Test
    fun `une version plus haute se prend, plus basse ou absente exige le code et la memoire reste`() {
        val memory = remembered(4, CODE_REQUIRED)
        val newer = seal(6, ALLOWED)
        assertThat(atOpening(memory, newer).memory).isEqualTo(KernelDepositMemory(newer, requiresCode = false, version = 6))
        assertThat(atOpening(memory, seal(3, ALLOWED)).memory).isEqualTo(memory)
        assertThat(atOpening(memory, null).memory).isEqualTo(memory)
        val allowed = remembered(4, ALLOWED)
        assertThat(atOpening(allowed, null).memory).isEqualTo(allowed.copy(requiresCode = true))
        assertThat(atOpening(allowed, seal(3, ALLOWED)).memory).isEqualTo(allowed.copy(requiresCode = true))
    }

    @Test
    fun `a version egale, le plus strict des deux sceaux gagne`() {
        assertThat(atOpening(remembered(4, CODE_REQUIRED), seal(4, ALLOWED)).memory.requiresCode).isTrue()
        assertThat(atOpening(remembered(4, ALLOWED), seal(4, CODE_REQUIRED)).memory.requiresCode).isTrue()
    }

    @Test
    fun `une memoire durcie sans sceau se relache au meme sceau, pas sur une valeur servie`() {
        val hardened = remembered(4, ALLOWED).copy(requiresCode = true)
        assertThat(atOpening(hardened, hardened.seal).memory.requiresCode).isFalse()
        assertThat(atOpening(KernelDepositMemory(requiresCode = true), null).memory.requiresCode).isTrue()
    }

    @Test
    fun `le meme coffre sous une autre epoque exige le code et rien ne s'epingle`() {
        val memory = remembered(4, ALLOWED)
        val renamed = vault.copy(epoch = 4)
        val verdict = atOpening(memory, seal(9, ALLOWED, vault = renamed), vault = renamed)
        assertThat(verdict.mayPin).isFalse()
        assertThat(verdict.memory).isEqualTo(memory.copy(requiresCode = true))
    }

    @Test
    fun `un coffre recree a une autre cle maitresse, sa memoire s'oublie et le defaut revient`() {
        val verdict = atOpening(remembered(4, CODE_REQUIRED, key = otherKey), seal = null)
        assertThat(verdict.memory).isEqualTo(KernelDepositMemory())
        assertThat(verdict.mayPin).isTrue()
    }

    @Test
    fun `un accord qui dit code exige durcit, quoi que dise son sceau`() {
        assertThat(atOpening(KernelDepositMemory(), seal(4, ALLOWED), requiresCode = true).memory.requiresCode).isTrue()
        assertThat(atOpening(KernelDepositMemory(), null, requiresCode = true).memory.requiresCode).isTrue()
    }
}
