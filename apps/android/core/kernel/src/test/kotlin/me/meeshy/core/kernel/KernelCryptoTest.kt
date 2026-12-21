package me.meeshy.core.kernel

import com.google.common.truth.Truth.assertThat
import org.junit.Assert.assertThrows
import org.junit.Test

class KernelCryptoTest {
    private val exportKey = ByteArray(64) { it.toByte() }

    @Test
    fun `la cle maitresse ne s'ouvre que sous la KEK du coffre`() {
        val mk = KernelCrypto.randomKey()
        val kek = KernelCrypto.kek(exportKey, "VAULT")
        val wrapped = KernelCrypto.wrapMasterKey(mk, kek)

        assertThat(KernelCrypto.unwrapMasterKey(wrapped, kek)).isEqualTo(mk)
        val error = assertThrows(KernelCryptoException::class.java) {
            KernelCrypto.unwrapMasterKey(wrapped, KernelCrypto.kek(exportKey, "IMAGE"))
        }
        assertThat(error.failure).isEqualTo(KernelCryptoException.Failure.AUTHENTICATION)
    }

    @Test
    fun `une cle de categorie ne se rejoue pas sous une autre categorie`() {
        val mk = KernelCrypto.randomKey()
        val ck = KernelCrypto.randomKey()
        val wrapped = KernelCrypto.wrapCategoryKey(ck, mk, "IMAGE")

        assertThat(KernelCrypto.unwrapCategoryKey(wrapped, mk, "IMAGE")).isEqualTo(ck)
        assertThrows(KernelCryptoException::class.java) { KernelCrypto.unwrapCategoryKey(wrapped, mk, "VIDEO") }
    }

    @Test
    fun `une DEK ne passe pas d'un element a l'autre`() {
        val ck = KernelCrypto.randomKey()
        val dek = KernelCrypto.randomKey()
        val wrapped = KernelCrypto.wrapItemKey(dek, ck, "item-1")

        assertThat(KernelCrypto.unwrapItemKey(wrapped, ck, "item-1")).isEqualTo(dek)
        assertThrows(KernelCryptoException::class.java) { KernelCrypto.unwrapItemKey(wrapped, ck, "item-2") }
    }

    @Test
    fun `une categorie a code propre exige la cle maitresse ET son code`() {
        val catExport = ByteArray(64) { 9 }
        val key = KernelCrypto.ownCategoryWrappingKey(KernelCrypto.randomKey(), catExport, "DOCUMENT")
        val otherMk = KernelCrypto.ownCategoryWrappingKey(KernelCrypto.randomKey(), catExport, "DOCUMENT")

        assertThat(key).isNotEqualTo(otherMk)
    }

    @Test
    fun `un contenu fait l'aller-retour a travers segments et parts`() {
        val dek = KernelCrypto.randomKey()
        val plain = ByteArray(KernelCrypto.SEGMENT_SIZE * 8 + 123) { (it * 31).toByte() }
        val parts = KernelCrypto.sealParts(plain, dek)

        assertThat(parts).hasSize(KernelCrypto.partCount(plain.size.toLong()))
        assertThat(parts).hasSize(2)
        assertThat(parts.sumOf { it.size.toLong() }).isEqualTo(KernelCrypto.cipherSize(plain.size.toLong()))
        assertThat(KernelCrypto.openParts(parts, dek)).isEqualTo(plain)
    }

    @Test
    fun `une troncature et un reordonnancement sont refuses`() {
        val dek = KernelCrypto.randomKey()
        val sealed = KernelCrypto.sealParts(ByteArray(KernelCrypto.SEGMENT_SIZE * 2 + 10) { 7 }, dek)[0]
        val size = KernelCrypto.SEALED_SEGMENT_SIZE
        val first = sealed.copyOfRange(0, size)
        val second = sealed.copyOfRange(size, 2 * size)
        val rest = sealed.copyOfRange(2 * size, sealed.size)

        assertThrows(KernelCryptoException::class.java) { KernelCrypto.openParts(listOf(first), dek) }
        assertThrows(KernelCryptoException::class.java) { KernelCrypto.openParts(listOf(second + first + rest), dek) }
    }

    @Test
    fun `un contenu vide est un seul segment scelle`() {
        val dek = KernelCrypto.randomKey()
        val parts = KernelCrypto.sealParts(ByteArray(0), dek)

        assertThat(parts).hasSize(1)
        assertThat(parts[0].size).isEqualTo(KernelCrypto.SEAL_OVERHEAD)
        assertThat(KernelCrypto.openParts(parts, dek)).isEmpty()
    }

    @Test
    fun `une part scellee seule s'ouvre comme sealParts`() {
        val dek = KernelCrypto.randomKey()
        val plain = ByteArray(KernelCrypto.SEGMENT_SIZE * KernelCrypto.SEGMENTS_PER_PART + 5) { (it * 7).toByte() }
        val count = KernelCrypto.partCount(plain.size.toLong())
        val parts = (0 until count).map { KernelCrypto.sealPart(KernelPlainSource.of(plain), it, dek) }

        assertThat(count).isEqualTo(2)
        assertThat(parts.map { it.size }).containsExactly(
            KernelCrypto.SEGMENTS_PER_PART * KernelCrypto.SEALED_SEGMENT_SIZE,
            5 + KernelCrypto.SEAL_OVERHEAD,
        ).inOrder()
        assertThat(KernelCrypto.openParts(parts, dek)).isEqualTo(plain)
    }

    @Test
    fun `une part hors limites est refusee`() {
        val dek = KernelCrypto.randomKey()
        val source = KernelPlainSource.of(byteArrayOf(1))

        assertThrows(KernelCryptoException::class.java) { KernelCrypto.sealPart(source, 1, dek) }
        assertThrows(KernelCryptoException::class.java) { KernelCrypto.sealPart(source, -1, dek) }
    }

    @Test
    fun `la taille maximale est ce que les parts de la passerelle contiennent`() {
        assertThat(KernelCrypto.MAX_PARTS).isEqualTo(512)
        assertThat(KernelCrypto.partCount(KernelCrypto.MAX_PLAIN_SIZE)).isEqualTo(KernelCrypto.MAX_PARTS)
        assertThat(KernelCrypto.partCount(KernelCrypto.MAX_PLAIN_SIZE + 1)).isEqualTo(KernelCrypto.MAX_PARTS + 1)
    }

    @Test
    fun `le manifeste fait l'aller-retour sans jamais montrer le nom`() {
        val dek = KernelCrypto.randomKey()
        val sealed = KernelCrypto.sealManifest(KernelManifest(name = "passeport.pdf", mimeType = "application/pdf", plainSize = 42), dek)

        assertThat(sealed).doesNotContain("passeport")
        assertThat(KernelCrypto.openManifest(sealed, dek).name).isEqualTo("passeport.pdf")
    }

    @Test
    fun `le base64url n'a ni bourrage ni caracteres du base64 standard`() {
        val data = byteArrayOf(0xfb.toByte(), 0xff.toByte(), 0xfe.toByte(), 0, 1)
        val encoded = KernelBase64Url.encode(data)

        assertThat(encoded).doesNotContain("=")
        assertThat(encoded).doesNotContain("+")
        assertThat(encoded).doesNotContain("/")
        assertThat(KernelBase64Url.decode(encoded)).isEqualTo(data)
        assertThat(KernelBase64Url.decode("a")).isNull()
        assertThat(KernelBase64Url.decode("!!!!")).isNull()
    }
}
