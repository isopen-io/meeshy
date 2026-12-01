package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size

/** Squelette K18 : les lois pures arrivent avec leur témoin. */
@Immutable
public data class MeeshyObjectMenuPlacement(
    public val frame: Rect,
    public val edge: MeeshyObjectMenuEdge,
    public val origin: Offset,
    public val scrolls: Boolean,
) {
    public companion object {
        @Suppress("LongParameterList", "UNUSED_PARAMETER")
        public fun resolve(
            control: Rect,
            menu: Size,
            container: Size,
            surface: Rect? = null,
            insets: MeeshyObjectMenuInsets = MeeshyObjectMenuInsets.Zero,
            preferredEdge: MeeshyObjectMenuEdge = MeeshyObjectMenuEdge.Above,
            alignment: MeeshyObjectMenuAlignment = MeeshyObjectMenuAlignment.End,
            isRightToLeft: Boolean = false,
        ): MeeshyObjectMenuPlacement =
            MeeshyObjectMenuPlacement(Rect(Offset.Zero, menu), preferredEdge, Offset.Zero, scrolls = false)
    }
}

/** Les marges de la zone sûre, en dp. */
@Immutable
public data class MeeshyObjectMenuInsets(
    public val top: Float,
    public val left: Float,
    public val bottom: Float,
    public val right: Float,
) {
    public companion object {
        public val Zero: MeeshyObjectMenuInsets = MeeshyObjectMenuInsets(0f, 0f, 0f, 0f)
    }
}

/** L'ordre des lignes. */
public object MeeshyObjectMenuOrder {
    public fun resolve(items: List<MeeshyObjectMenuItem>): List<MeeshyObjectMenuItem> = items
}
