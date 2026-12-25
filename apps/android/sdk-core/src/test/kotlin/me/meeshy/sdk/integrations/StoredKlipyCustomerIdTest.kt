package me.meeshy.sdk.integrations

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import java.util.UUID
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class StoredKlipyCustomerIdTest {
    private val context: Context = ApplicationProvider.getApplicationContext()

    @Test
    fun `l'identifiant est stable sur l'appareil, tire au hasard et sans rien du compte`() {
        val first = StoredKlipyCustomerId(context).stable()
        assertThat(UUID.fromString(first).version()).isEqualTo(4)
        assertThat(StoredKlipyCustomerId(context).stable()).isEqualTo(first)

        context.getSharedPreferences("klipy", Context.MODE_PRIVATE).edit().clear().commit()
        assertThat(StoredKlipyCustomerId(context).stable()).isNotEqualTo(first)
    }
}
