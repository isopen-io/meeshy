package me.meeshy.ui.component.kernel

import androidx.compose.runtime.Composable
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.Stable
import androidx.compose.runtime.staticCompositionLocalOf

/**
 * La permission de garder le rendu d'une publication à MOI (#22821), telle que son menu ⋯ la montre : une coche, et le geste
 * qui la change. L'hôte de l'application l'écrit, revient en arrière sur un refus et le dit.
 */
public interface KeepingPermissionHost {
    @Composable
    public fun isAllowed(postId: String, served: Boolean): Boolean

    public fun set(postId: String, allowed: Boolean)
}

/** `null` hors de l'application (aperçus, tests) : la coche n'existe pas. */
public val LocalKeepingPermission: ProvidableCompositionLocal<KeepingPermissionHost?> = staticCompositionLocalOf { null }

@Stable
public class KeepingPermissionControl internal constructor(public val isAllowed: Boolean, private val change: (Boolean) -> Unit) {
    public fun toggle() {
        change(!isAllowed)
    }
}

/** La coche de [postId], ou `null` quand elle ne s'offre pas ([offered]) ou que l'hôte ne sait pas l'écrire. */
@Composable
public fun rememberKeepingPermission(postId: String, served: Boolean, offered: Boolean): KeepingPermissionControl? {
    val host = LocalKeepingPermission.current
    if (host == null || !offered) return null
    return KeepingPermissionControl(host.isAllowed(postId, served)) { host.set(postId, it) }
}
