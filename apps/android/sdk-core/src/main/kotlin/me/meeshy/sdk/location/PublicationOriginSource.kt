package me.meeshy.sdk.location

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Address
import android.location.Geocoder
import android.os.Build
import android.os.SystemClock
import androidx.core.content.ContextCompat
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import java.util.Locale
import javax.inject.Inject
import javax.inject.Singleton
import kotlin.coroutines.resume
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.core.common.IoDispatcher
import me.meeshy.sdk.model.location.PostOriginPolicy
import me.meeshy.sdk.model.location.PostOriginPosition
import me.meeshy.sdk.privacy.PrivacyPreferencesStore
import timber.log.Timber

/**
 * La VILLE d'où part une publication (`originPosition`), ou `null` pour publier sans. Ne lève jamais et ne dure jamais
 * plus de [PostOriginPolicy.BUDGET_MILLIS] : la position ne retarde pas la publication.
 */
fun interface PublicationOriginSource {
    suspend fun current(): PostOriginPosition?
}

/**
 * L'origine à joindre à une requête : `null` quand la requête en porte déjà une ([carried], une publication rejouée garde
 * celle de son premier envoi), sans source, ou quand la source échoue — jamais une exception qui bloquerait la publication.
 */
suspend fun PublicationOriginSource?.originFor(carried: PostOriginPosition?): PostOriginPosition? {
    if (this == null || carried != null) return null
    return runCatching { current() }.getOrElse { if (it is CancellationException) throw it else null }
}

/**
 * L'origine lue sur l'appareil : seulement quand `ACCESS_COARSE_LOCATION` ou `ACCESS_FINE_LOCATION` est DÉJÀ accordée
 * (aucune demande ici) et que « Joindre ma ville à mes publications » n'est pas coupé. Le relevé réutilise
 * [awaitFreshLocationFix] (dernière position connue acceptée), le géocodage inverse (`android.location.Geocoder`) se fait
 * hors du fil principal, au mieux, dans ce qui reste du délai : sans lui, le point arrondi part seul. Arrondie à la grille
 * CITY avant de sortir de cette classe, la position précise ne quitte jamais l'appareil. Une origine résolue sert pendant
 * [PostOriginPolicy.REUSE_MILLIS] (les diapositives d'une même story).
 */
@Singleton
class DevicePublicationOriginSource @Inject constructor(
    @ApplicationContext private val context: Context,
    private val privacy: PrivacyPreferencesStore,
    @IoDispatcher io: CoroutineDispatcher,
) : PublicationOriginSource {

    private val geocoding = CoroutineScope(SupervisorJob() + io)

    @Volatile
    private var recent: Pair<Long, PostOriginPosition>? = null

    override suspend fun current(): PostOriginPosition? {
        if (!PostOriginPolicy.attaches(privacy.preferences.value, permissionGranted())) return null
        val now = SystemClock.elapsedRealtime()
        recent?.let { (at, origin) -> if (now - at in 0..PostOriginPolicy.REUSE_MILLIS) return origin }
        val origin = runCatching { resolve(now) }.getOrElse {
            if (it is CancellationException) throw it
            Timber.d(it, "publication origin: unavailable")
            null
        } ?: return null
        recent = SystemClock.elapsedRealtime() to origin
        return origin
    }

    private suspend fun resolve(startedAt: Long): PostOriginPosition? {
        val fix = withTimeoutOrNull(PostOriginPolicy.FIX_BUDGET_MILLIS) {
            context.awaitFreshLocationFix(timeoutMs = PostOriginPolicy.FIX_BUDGET_MILLIS)
        } ?: return null
        val left = PostOriginPolicy.BUDGET_MILLIS - (SystemClock.elapsedRealtime() - startedAt)
        val address = if (left > 0) reverse(fix.latitude, fix.longitude, left) else null
        return PostOriginPosition.of(
            latitude = fix.latitude,
            longitude = fix.longitude,
            city = address?.let { it.locality ?: it.subAdminArea ?: it.adminArea },
            countryCode = address?.countryCode,
        )
    }

    /** Le géocodage inverse, borné : l'appel bloquant d'avant Android 13 tourne à part, l'attente seule est bornée. */
    @Suppress("DEPRECATION")
    private suspend fun reverse(latitude: Double, longitude: Double, budgetMs: Long): Address? {
        if (!Geocoder.isPresent()) return null
        val geocoder = Geocoder(context, Locale.getDefault())
        return withTimeoutOrNull(budgetMs) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                suspendCancellableCoroutine { cont ->
                    geocoder.getFromLocation(latitude, longitude, 1, object : Geocoder.GeocodeListener {
                        override fun onGeocode(addresses: MutableList<Address>) {
                            if (cont.isActive) cont.resume(addresses.firstOrNull())
                        }

                        override fun onError(errorMessage: String?) {
                            if (cont.isActive) cont.resume(null)
                        }
                    })
                }
            } else {
                geocoding.async { runCatching { geocoder.getFromLocation(latitude, longitude, 1)?.firstOrNull() }.getOrNull() }.await()
            }
        }
    }

    private fun permissionGranted(): Boolean =
        granted(Manifest.permission.ACCESS_COARSE_LOCATION) || granted(Manifest.permission.ACCESS_FINE_LOCATION)

    private fun granted(permission: String): Boolean =
        ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
}

@Module
@InstallIn(SingletonComponent::class)
internal interface PublicationOriginModule {
    @Binds
    fun bindSource(source: DevicePublicationOriginSource): PublicationOriginSource
}
