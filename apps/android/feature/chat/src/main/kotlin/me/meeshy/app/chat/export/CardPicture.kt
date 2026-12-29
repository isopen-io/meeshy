package me.meeshy.app.chat.export

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.media.MediaMetadataRetriever
import android.net.Uri
import androidx.core.graphics.drawable.toBitmap
import coil.imageLoader
import coil.memory.MemoryCache
import coil.request.ImageRequest
import coil.request.SuccessResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import me.meeshy.sdk.model.SizedImage
import me.meeshy.sdk.model.imagine.CardBox
import me.meeshy.sdk.model.imagine.CardPixels
import me.meeshy.sdk.model.sharpestFirst
import me.meeshy.ui.component.media.sized

/** La peinture d'une tuile de média : l'image sous son cadrage, ou l'attente ; le triangle d'une vidéo ; « +n » des visuels cachés. */
internal object CardPicturePainter {

    fun paint(canvas: Canvas, op: CardOp.Picture, bitmap: Bitmap?, palette: CardPalette, fonts: CardRenderer.Fonts, playing: Boolean = false) {
        val frame = RectF(op.x.toFloat(), op.y.toFloat(), (op.x + op.width).toFloat(), (op.y + op.height).toFloat())
        canvas.save()
        canvas.clipPath(CardRenderer.roundedPath(frame, op.radius, op.corners))
        canvas.drawRect(frame, Paint().apply { color = palette.replyPanel.toArgb() })
        bitmap?.let { canvas.drawBitmap(it, null, box(op, it), Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)) }
        if (op.overflow > 0) paintOverflow(canvas, frame, op.overflow, fonts)
        canvas.restore()
        if (op.media.kind == CardMediaKind.VIDEO && op.overflow == 0 && !playing) paintPlay(canvas, frame)
    }

    /** Où se peint TOUTE l'image pour que son cadrage remplisse la tuile sans la déformer ; ce qui dépasse est rogné. */
    private fun box(op: CardOp.Picture, bitmap: Bitmap): RectF {
        val box = op.framing.boxFor(CardPixels(bitmap.width.toDouble(), bitmap.height.toDouble()), CardBox(op.x, op.y, op.width, op.height))
        return RectF(box.x.toFloat(), box.y.toFloat(), (box.x + box.width).toFloat(), (box.y + box.height).toFloat())
    }

    private fun paintPlay(canvas: Canvas, frame: RectF) {
        val size = minOf(frame.width(), frame.height()) * PLAY_SHARE
        val cx = frame.centerX()
        val cy = frame.centerY()
        canvas.drawCircle(cx, cy, size / 2, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = SCRIM })
        val side = size * 0.42f
        val triangle = Path().apply {
            moveTo(cx - side * 0.38f, cy - side / 2)
            lineTo(cx + side * 0.62f, cy)
            lineTo(cx - side * 0.38f, cy + side / 2)
            close()
        }
        canvas.drawPath(triangle, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = WHITE })
    }

    private fun paintOverflow(canvas: Canvas, frame: RectF, hidden: Int, fonts: CardRenderer.Fonts) {
        canvas.drawRect(frame, Paint().apply { color = SCRIM })
        val paint = Paint(fonts.paint(CardFont(CardFace.system(800), minOf(frame.height() * 0.3f, 96f).toDouble()))).apply {
            color = WHITE
            textAlign = Paint.Align.CENTER
        }
        canvas.drawText("+$hidden", frame.centerX(), frame.centerY() - (paint.descent() + paint.ascent()) / 2, paint)
    }

    private const val PLAY_SHARE = 0.28f
    private const val SCRIM = 0x8C000000.toInt()
    private const val WHITE = -0x1
}

/**
 * Les images d'une carte : la photo, l'image d'attente d'une vidéo, sinon sa première image lue sur le fichier. Ce que
 * l'application tient déjà en mémoire se rend sans réseau ([inMemory]) ; le reste arrive image par image ([each]). Une image
 * absente laisse sa tuile en attente — la carte ne se refuse pas pour autant.
 */
internal object CardPictureLoader {

    suspend fun inMemory(context: Context, media: List<CardMedia>): Map<String, Bitmap> = withContext(Dispatchers.Default) {
        media.mapNotNull { item ->
            val still = stillOf(item) ?: return@mapNotNull null
            held(context, listOf(still.url, still.original))?.let { item.id to it }
        }.toMap()
    }

    suspend fun one(context: Context, item: CardMedia): Bitmap? = picture(context, item)

    /** Chaque image dès qu'elle est là, sans attendre ses voisines ; rend la main quand toutes ont répondu. */
    suspend fun each(context: Context, media: List<CardMedia>, onPicture: (String, Bitmap) -> Unit) = coroutineScope {
        media.forEach { item -> launch { picture(context, item)?.let { onPicture(item.id, it) } } }
    }

    private fun stillOf(item: CardMedia): SizedImage? = when (item.kind) {
        CardMediaKind.IMAGE -> item.sized ?: SizedImage(item.url)
        CardMediaKind.VIDEO -> item.posterUrl?.let { SizedImage(it) }
    }

    /** Une photo qui n'arrive pas se peint par la plus nette de ses formes que le fil tient en mémoire. */
    private suspend fun picture(context: Context, item: CardMedia): Bitmap? {
        val still = stillOf(item)
        return still?.let { fetch(context, it) ?: held(context, it.variants.sharpestFirst()) }
            ?: if (item.kind == CardMediaKind.VIDEO) firstFrame(context, item.url) else null
    }

    /** La première de [addresses] que la mémoire tient. Un bitmap matériel ne se dessine pas sur un canevas logiciel : il se copie. */
    private fun held(context: Context, addresses: List<String>): Bitmap? {
        val memory = context.imageLoader.memoryCache ?: return null
        val bitmap = addresses.firstNotNullOfOrNull { memory[MemoryCache.Key(it)]?.bitmap } ?: return null
        return if (bitmap.config == Bitmap.Config.HARDWARE) bitmap.copy(Bitmap.Config.ARGB_8888, false) else bitmap
    }

    private suspend fun fetch(context: Context, image: SizedImage): Bitmap? = runCatching {
        val request = ImageRequest.Builder(context).sized(image).size(CardMedia.MAX_SIDE_PX).allowHardware(false).build()
        (context.imageLoader.execute(request) as? SuccessResult)?.drawable?.toBitmap()
    }.getOrNull()

    private suspend fun firstFrame(context: Context, url: String): Bitmap? = withContext(Dispatchers.IO) {
        val retriever = MediaMetadataRetriever()
        try {
            runCatching {
                if (url.startsWith("http")) retriever.setDataSource(url, emptyMap()) else retriever.setDataSource(context, Uri.parse(url))
                retriever.getFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)?.let(::bounded)
            }.getOrNull()
        } finally {
            runCatching { retriever.release() }
        }
    }

    /** Une image de film plus grande que la carte ne peint rien de plus : elle se réduit à [CardMedia.MAX_SIDE_PX]. */
    private fun bounded(frame: Bitmap): Bitmap {
        val side = maxOf(frame.width, frame.height)
        if (side <= CardMedia.MAX_SIDE_PX) return frame
        val ratio = CardMedia.MAX_SIDE_PX.toFloat() / side
        return Bitmap.createScaledBitmap(frame, (frame.width * ratio).toInt().coerceAtLeast(1), (frame.height * ratio).toInt().coerceAtLeast(1), true)
            .also { if (it !== frame) frame.recycle() }
    }
}
