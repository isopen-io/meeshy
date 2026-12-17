package me.meeshy.app.contacts.circles

import android.app.Application
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.ResolveInfo
import android.net.Uri
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.location.GeoPoint
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * « Itinéraire » depuis la distance de la fiche (#24046) : toute application de navigation installée se propose (le
 * sélecteur du système) ; sans aucune, la page web prend le relais, en silence.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PersonDirectionsTest {
    private val application: Application = RuntimeEnvironment.getApplication()
    private val directions = PersonDirections.to(GeoPoint(48.853, 2.369))

    private fun installNavigationApp() {
        val maps = ApplicationInfo().apply {
            packageName = MAPS_PACKAGE
            enabled = true
        }
        val info = ResolveInfo().apply {
            activityInfo = ActivityInfo().apply {
                packageName = MAPS_PACKAGE
                name = "$MAPS_PACKAGE.NavigateActivity"
                exported = true
                enabled = true
                applicationInfo = maps
            }
        }
        val packages = shadowOf(application.packageManager)
        packages.installPackage(
            PackageInfo().apply {
                packageName = MAPS_PACKAGE
                applicationInfo = maps
            },
        )
        @Suppress("DEPRECATION")
        packages.addResolveInfoForIntent(Intent(Intent.ACTION_VIEW, Uri.parse(directions.geoUri)), info)
    }

    @Test
    fun `l itineraire vise la position servie, pour les applications et pour le web`() {
        assertThat(directions.geoUri).isEqualTo("geo:48.853,2.369?q=48.853,2.369")
        assertThat(directions.webUrl).isEqualTo("https://www.google.com/maps/dir/?api=1&destination=48.853,2.369")
    }

    @Test
    fun `avec une application de navigation, le selecteur du systeme propose l itineraire`() {
        installNavigationApp()

        openDirections(application, directions, chooserTitle = "Itinéraire")

        val started = shadowOf(application).nextStartedActivity
        assertThat(started.action).isEqualTo(Intent.ACTION_CHOOSER)
        assertThat(started.getStringExtra(Intent.EXTRA_TITLE)).isEqualTo("Itinéraire")
        @Suppress("DEPRECATION")
        val target = started.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
        assertThat(target?.action).isEqualTo(Intent.ACTION_VIEW)
        assertThat(target?.data).isEqualTo(Uri.parse(directions.geoUri))
    }

    @Test
    fun `sans application de navigation, la page web prend le relais en silence`() {
        openDirections(application, directions, chooserTitle = "Itinéraire")

        val started = shadowOf(application).nextStartedActivity
        assertThat(started.action).isEqualTo(Intent.ACTION_VIEW)
        assertThat(started.data).isEqualTo(Uri.parse(directions.webUrl))
    }

    private companion object {
        const val MAPS_PACKAGE = "example.maps"
    }
}
