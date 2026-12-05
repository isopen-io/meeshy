package me.meeshy.sdk.model.chrome

/**
 * Une liste qui suit sa FIN (un fil d'aperçu) : elle se pose sur le dernier élément au premier remplissage, et y
 * GLISSE quand un élément arrive dans une liste déjà remplie — sauf sous « réduire les animations », où elle se pose.
 */
public object ListTailFollow {

    public fun follows(count: Int): Boolean = count > 0

    public fun glides(previousCount: Int, count: Int, reduce: Boolean): Boolean =
        !reduce && previousCount > 0 && count > previousCount
}
