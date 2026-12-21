package me.meeshy.app.contacts.circles

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import me.meeshy.sdk.model.location.GeoPoint

/**
 * OÙ MÈNE « ITINÉRAIRE » (#24046) : la position SERVIE (jamais plus fine), dite deux fois — pour les applications de
 * navigation de l'appareil (`geo:`), et pour la page web qui prend le relais quand il n'y en a aucune.
 */
internal data class PersonDirections(val geoUri: String, val webUrl: String) {
    companion object {
        fun to(point: GeoPoint): PersonDirections {
            val at = "${point.latitude},${point.longitude}"
            return PersonDirections(geoUri = "geo:$at?q=$at", webUrl = "https://www.google.com/maps/dir/?api=1&destination=$at")
        }
    }
}

/**
 * « Itinéraire » : le choix parmi les applications de navigation installées ; sans aucune, la page web, en silence. Rien
 * à ouvrir du tout : le geste ne fait rien plutôt que de planter.
 */
internal fun openDirections(context: Context, directions: PersonDirections, chooserTitle: String) {
    val navigate = Intent(Intent.ACTION_VIEW, Uri.parse(directions.geoUri))
    val intent = if (navigate.resolveActivity(context.packageManager) != null) {
        Intent.createChooser(navigate, chooserTitle)
    } else {
        Intent(Intent.ACTION_VIEW, Uri.parse(directions.webUrl))
    }
    try {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: ActivityNotFoundException) {
        return
    } catch (_: SecurityException) {
        return
    }
}
