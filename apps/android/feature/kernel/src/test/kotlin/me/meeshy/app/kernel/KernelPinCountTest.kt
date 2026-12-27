package me.meeshy.app.kernel

import android.content.res.Configuration
import com.google.common.truth.Truth.assertWithMessage
import java.util.Locale
import me.meeshy.feature.kernel.R
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** #26149 — TalkBack dit le nombre de chiffres saisis dans la grammaire de chaque langue, l'arabe et ses six formes compris. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class KernelPinCountTest {

    private fun spoken(language: String): List<String> {
        val app = RuntimeEnvironment.getApplication()
        val localized = app.createConfigurationContext(Configuration(app.resources.configuration).apply { setLocale(Locale.forLanguageTag(language)) })
        return (0..2).map { localized.resources.getQuantityString(R.plurals.kernel_pin_count, it, it) }
    }

    @Test
    fun `zero, one and two digits are said right in the seven languages`() {
        val expected = mapOf(
            "fr" to listOf("0 chiffre saisi", "1 chiffre saisi", "2 chiffres saisis"),
            "en" to listOf("0 digits entered", "1 digit entered", "2 digits entered"),
            "de" to listOf("0 Ziffern eingegeben", "1 Ziffer eingegeben", "2 Ziffern eingegeben"),
            "es" to listOf("0 dígitos introducidos", "1 dígito introducido", "2 dígitos introducidos"),
            "it" to listOf("0 cifre inserite", "1 cifra inserita", "2 cifre inserite"),
            "pt" to listOf("0 dígito digitado", "1 dígito digitado", "2 dígitos digitados"),
            "ar" to listOf("لم يُدخَل أي رقم", "أُدخل رقم واحد", "أُدخل رقمان"),
        )
        expected.forEach { (language, words) -> assertWithMessage(language).that(spoken(language)).isEqualTo(words) }
    }
}
