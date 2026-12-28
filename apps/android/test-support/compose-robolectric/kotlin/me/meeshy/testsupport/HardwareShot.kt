package me.meeshy.testsupport

import android.graphics.Bitmap
import android.graphics.HardwareRenderer
import android.graphics.PixelFormat
import android.graphics.RenderNode
import android.media.ImageReader
import android.view.View

/**
 * L'image d'une vue comme l'appareil la compose : par `RenderNode` et `HardwareRenderer`. Le rendu logiciel refuse les
 * calques du verre et ignore leurs effets, donc un témoin de pixels écrit dessus ne prouve rien. Demande le graphisme natif
 * de Robolectric ; à appeler sur le fil principal.
 */
fun hardwareShot(view: View): Bitmap {
    val node = RenderNode("shot").apply { setPosition(0, 0, view.width, view.height) }
    view.draw(node.beginRecording())
    node.endRecording()
    return ImageReader.newInstance(view.width, view.height, PixelFormat.RGBA_8888, 1).use { reader ->
        val renderer = HardwareRenderer()
        renderer.setSurface(reader.surface)
        val early = reader.acquireNextImage()
        renderer.setContentRoot(node)
        renderer.createRenderRequest().setWaitForPresent(true).syncAndDraw()
        val image = early ?: reader.acquireNextImage()
        val plane = image.planes.first()
        val bitmap = Bitmap.createBitmap(plane.rowStride / plane.pixelStride, view.height, Bitmap.Config.ARGB_8888)
        bitmap.copyPixelsFromBuffer(plane.buffer.rewind())
        image.close()
        renderer.destroy()
        bitmap
    }
}
