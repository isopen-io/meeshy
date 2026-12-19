package me.meeshy.sdk.model.appearance

import kotlin.math.ceil

/*
 * Le plan d'une tuile de motif et la clé qui la cache (#10631, spec §§ 8.2, 13) — MIROIR de
 * `AppearanceTileCache.key` et du rendu de `AppearanceTileRenderer`. Une tuile est rendue UNE fois en bitmap
 * puis répétée ; le cache est borné (32 entrées) : un défilement parmi les modèles ne les garde pas tous.
 */
object AppearanceTilePlan {

    const val CACHE_CAPACITY = 32

    /** Une couche tournée découvre ses coins : agrandie de la diagonale (×1,5), puis rognée. */
    const val ROTATION_SPREAD = 1.5

    /** Les côtés de la tuile en pixels : l'unité de tuile × l'échelle du modèle × la densité d'écran. */
    fun pixelSize(tile: AppearanceDesignTile, density: Double): Pair<Int, Int> =
        ceil(tile.width * tile.scale * density).toInt().coerceAtLeast(1) to
            ceil(tile.height * tile.scale * density).toInt().coerceAtLeast(1)

    fun spread(tile: AppearanceDesignTile): Double = if (tile.rotation == 0.0) 1.0 else ROTATION_SPREAD

    /**
     * La densité au plus de laquelle une tuile se rend en bitmap (#24363) : ×2. Ces dessins tiennent sous 12 % d'opacité,
     * si bien qu'un écran ×3 ou ×4 ne les voit pas plus nets ; la tuile ×2 agrandie au dessin coûte 2,25 à 4 fois moins de
     * mémoire. La clé du cache se calcule sur CETTE densité : deux écrans plafonnés partagent la même tuile.
     */
    const val MAX_RENDER_DENSITY = 2.0

    fun renderDensity(density: Double): Double = density.coerceAtMost(MAX_RENDER_DENSITY)

    /** Le facteur par lequel la tuile rendue s'agrandit au dessin pour couvrir sa taille d'écran ; 1 sous le plafond. */
    fun drawScale(density: Double): Double {
        val rendered = renderDensity(density)
        return if (rendered > 0.0) density / rendered else 1.0
    }

    /**
     * La profondeur au défilement (#24363, miroir de `thread-scene.css` § « LA PROFONDEUR DU FOND ») : une tuile DROITE
     * dérive sous le fil au quart de sa vitesse. Une tuile tournée, une scène, un dégradé, un uni, une photo restent fixes.
     */
    const val DRIFT_RATIO = 0.25

    fun drifts(tile: AppearanceDesignTile): Boolean = tile.rotation == 0.0

    /** La période de la boucle, en dp : la hauteur de la tuile à son échelle. La tuile se répète, la reprise ne se voit pas. */
    fun driftPeriod(tile: AppearanceDesignTile): Double = tile.height * tile.scale

    /**
     * La translation verticale de la couche, en px, pour une distance défilée [scrollPx] (positive quand le contenu
     * MONTE à l'écran) : `-((scroll × 0,25) mod période)`, toujours dans `]-période, 0]`. La couche déborde donc d'une
     * période vers le bas, et aucun bord ne se découvre, dans un sens comme dans l'autre.
     */
    fun driftOffset(scrollPx: Double, periodPx: Double): Double {
        if (!(periodPx > 0.0) || !scrollPx.isFinite()) return 0.0
        val wrapped = (scrollPx * DRIFT_RATIO).mod(periodPx)
        return if (wrapped == 0.0) 0.0 else -wrapped
    }

    /** Le modèle (clé + empreinte de son contenu, qu'un pack peut changer sous la même clé), le schéma, l'accent effectif, la densité. */
    fun key(design: AppearanceDesign, scheme: AppearanceScheme, accentHex: String, density: Double): String =
        "${design.key}#${design.hashCode()}|${if (scheme == AppearanceScheme.DARK) "dark" else "light"}|" +
            "${PaintRoleResolver.normalizedAccent(accentHex)}|$density"
}

/** Un cache LRU borné : la plus ancienne entrée tombe au-delà de [capacity]. Non thread-safe — l'appelant synchronise. */
class BoundedLruCache<K : Any, V : Any>(val capacity: Int) {
    private val entries = object : LinkedHashMap<K, V>(capacity, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<K, V>): Boolean = size > capacity
    }

    init {
        require(capacity > 0) { "capacité nulle" }
    }

    val size: Int get() = entries.size

    operator fun get(key: K): V? = entries[key]

    fun getOrPut(key: K, render: () -> V?): V? {
        entries[key]?.let { return it }
        val rendered = render() ?: return null
        entries[key] = rendered
        return rendered
    }

    fun clear() = entries.clear()
}
