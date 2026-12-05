package me.meeshy.sdk.model.friend

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class InviteAddressRulesTest {

    // MARK: - e-mail

    @Test
    fun `a blank address is empty, not invalid`() {
        assertThat(InviteAddressRules.email("")).isEqualTo(EmailAddressVerdict.EMPTY)
        assertThat(InviteAddressRules.email("   ")).isEqualTo(EmailAddressVerdict.EMPTY)
    }

    @Test
    fun `a well-formed address is valid once trimmed`() {
        assertThat(InviteAddressRules.email("  ami@exemple.fr  ")).isEqualTo(EmailAddressVerdict.VALID)
        assertThat(InviteAddressRules.email("a.b+c@sous.domaine.co")).isEqualTo(EmailAddressVerdict.VALID)
    }

    @Test
    fun `an address without a local part, an at sign or a dotted domain is incomplete`() {
        listOf("ami", "ami@", "@exemple.fr", "ami@exemple", "ami@exemple.", "ami@.fr", "ami@exemple..fr")
            .forEach { assertThat(InviteAddressRules.email(it)).isEqualTo(EmailAddressVerdict.INCOMPLETE) }
    }

    @Test
    fun `an address with an inner space or two at signs is incomplete`() {
        assertThat(InviteAddressRules.email("a mi@exemple.fr")).isEqualTo(EmailAddressVerdict.INCOMPLETE)
        assertThat(InviteAddressRules.email("ami@ex@emple.fr")).isEqualTo(EmailAddressVerdict.INCOMPLETE)
    }

    @Test
    fun `the account's own address is refused whatever its case`() {
        assertThat(InviteAddressRules.email(" Moi@Exemple.fr ", ownEmail = "moi@exemple.fr"))
            .isEqualTo(EmailAddressVerdict.OWN_ADDRESS)
    }

    @Test
    fun `an unknown own address refuses nothing`() {
        assertThat(InviteAddressRules.email("moi@exemple.fr", ownEmail = null)).isEqualTo(EmailAddressVerdict.VALID)
        assertThat(InviteAddressRules.email("moi@exemple.fr", ownEmail = " ")).isEqualTo(EmailAddressVerdict.VALID)
    }

    @Test
    fun `the email help stays hidden while typing before the at sign`() {
        assertThat(InviteAddressRules.showsEmailHelp("ami", ownEmail = null, focusLeft = false)).isFalse()
    }

    @Test
    fun `the email help shows once an at sign is typed or the field is left`() {
        assertThat(InviteAddressRules.showsEmailHelp("ami@", ownEmail = null, focusLeft = false)).isTrue()
        assertThat(InviteAddressRules.showsEmailHelp("ami", ownEmail = null, focusLeft = true)).isTrue()
    }

    @Test
    fun `the email help never shows for an empty or valid address`() {
        assertThat(InviteAddressRules.showsEmailHelp("", ownEmail = null, focusLeft = true)).isFalse()
        assertThat(InviteAddressRules.showsEmailHelp("ami@exemple.fr", ownEmail = null, focusLeft = true)).isFalse()
    }

    @Test
    fun `the email help shows for the account's own address`() {
        assertThat(InviteAddressRules.showsEmailHelp("moi@exemple.fr", ownEmail = "moi@exemple.fr", focusLeft = false)).isTrue()
    }

    // MARK: - téléphone

    @Test
    fun `a blank number is empty`() {
        assertThat(InviteAddressRules.phone("  ")).isEqualTo(PhoneNumberVerdict.EMPTY)
    }

    @Test
    fun `a number with six digits and usual separators is valid`() {
        assertThat(InviteAddressRules.phone(" +33 (6) 12-34-56-78 ")).isEqualTo(PhoneNumberVerdict.VALID)
        assertThat(InviteAddressRules.phone("123456")).isEqualTo(PhoneNumberVerdict.VALID)
    }

    @Test
    fun `a number under six digits is incomplete`() {
        assertThat(InviteAddressRules.phone("+33 12 3")).isEqualTo(PhoneNumberVerdict.INCOMPLETE)
        assertThat(InviteAddressRules.phone("12345")).isEqualTo(PhoneNumberVerdict.INCOMPLETE)
    }

    @Test
    fun `a number with letters or other symbols is incomplete`() {
        assertThat(InviteAddressRules.phone("06 12 34 56 7a")).isEqualTo(PhoneNumberVerdict.INCOMPLETE)
        assertThat(InviteAddressRules.phone("06.12.34.56.78")).isEqualTo(PhoneNumberVerdict.INCOMPLETE)
    }

    @Test
    fun `the phone help waits for the field to be left unless a forbidden character is typed`() {
        assertThat(InviteAddressRules.showsPhoneHelp("0612", focusLeft = false)).isFalse()
        assertThat(InviteAddressRules.showsPhoneHelp("0612", focusLeft = true)).isTrue()
        assertThat(InviteAddressRules.showsPhoneHelp("06a", focusLeft = false)).isTrue()
    }

    @Test
    fun `the phone help never shows for an empty or valid number`() {
        assertThat(InviteAddressRules.showsPhoneHelp("", focusLeft = true)).isFalse()
        assertThat(InviteAddressRules.showsPhoneHelp("0612345678", focusLeft = true)).isFalse()
    }
}
