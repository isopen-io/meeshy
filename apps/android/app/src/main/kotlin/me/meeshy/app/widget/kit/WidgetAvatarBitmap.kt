package me.meeshy.app.widget.kit

import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.view.View
import androidx.compose.ui.graphics.toArgb
import me.meeshy.sdk.model.avatar.AvatarBadgeLayout
import me.meeshy.ui.component.meeshyPresenceDotColor
import me.meeshy.ui.theme.hexColor

/**
 * Avatar rond à initiales rendu en bitmap (Glance ne dessine pas de formes) —
 * miroir de `InitialsAvatar` (MeeshyWidgets.swift) : disque d'accent, initiales
 * blanches ~40 % du diamètre, et point de présence (jamais pour hors ligne ni
 * présence inconnue).
 *
 * Le point suit la loi des ornements (#22623) : le diamètre et le liseré qu'elle donne à une empreinte de `sizeDp`,
 * en bas côté FIN (miré en RTL). Un bitmap ne peint rien hors de ses bords : l'ancre à 45° de la loi est ramenée
 * dans l'image ([me.meeshy.sdk.model.avatar.AvatarBadgeFrame.containedIn]).
 */
internal object WidgetAvatarBitmap {
    private const val CACHE_CAPACITY = 24
    private const val TEXT_RATIO = 0.4f

    private val cache = WidgetAvatarCache<Bitmap>(CACHE_CAPACITY)

    fun render(context: Context, name: String, accentHex: String, sizeDp: Int, presence: String?): Bitmap {
        val night = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val rtl = context.resources.configuration.layoutDirection == View.LAYOUT_DIRECTION_RTL
        val key = WidgetAvatarKey.of(name, accentHex, sizeDp, presence)
            .let { if (night) it.copy(accentHex = it.accentHex + "N") else it }
            .let { if (rtl) it.copy(accentHex = it.accentHex + "R") else it }
        return cache.getOrPut(key) { draw(context, key, accentHex, sizeDp, night, rtl) }
    }

    private fun draw(context: Context, key: WidgetAvatarKey, accentHex: String, sizeDp: Int, night: Boolean, rtl: Boolean): Bitmap {
        val density = context.resources.displayMetrics.density
        val px = (sizeDp * density).toInt().coerceAtLeast(1)
        val bitmap = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val radius = px / 2f
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.color = hexColor(accentHex).toArgb()
        canvas.drawCircle(radius, radius, radius, paint)
        paint.color = android.graphics.Color.WHITE
        paint.typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        paint.textSize = px * TEXT_RATIO
        paint.textAlign = Paint.Align.CENTER
        val baseline = radius - (paint.descent() + paint.ascent()) / 2f
        canvas.drawText(key.initials, radius, baseline, paint)
        drawPresenceDot(canvas, key.presence, sizeDp, density, night, rtl)
        return bitmap
    }

    private fun drawPresenceDot(canvas: Canvas, presence: String, sizeDp: Int, density: Float, night: Boolean, rtl: Boolean) {
        val dot = meeshyPresenceDotColor(WidgetPresence.parse(presence)?.state) ?: return
        val layout = AvatarBadgeLayout(sizeDp.toFloat())
        val frame = layout.presence().containedIn(layout.nominal)
        val centerX = if (rtl) layout.nominal - frame.centerX else frame.centerX
        val cx = centerX * density
        val cy = frame.centerY * density
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.color = WidgetTheme.dotBorder(night).toArgb()
        canvas.drawCircle(cx, cy, frame.width * density / 2f, paint)
        paint.color = dot.toArgb()
        canvas.drawCircle(cx, cy, layout.presenceDiameter() * density / 2f, paint)
    }
}
