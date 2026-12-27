package me.meeshy.core.kernel.vault

import java.util.UUID
import kotlinx.coroutines.CancellationException
import me.meeshy.core.kernel.KernelItemKey
import me.meeshy.core.kernel.KernelManifest
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.deposit.KernelProvenance
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.core.kernel.service.KernelItemRow
import me.meeshy.sdk.model.KeepProvenance

/** Un élément déchiffré pour l'affichage : son manifeste, jamais son contenu. */
public data class KernelEntry(val id: String, val row: KernelItemRow, val manifest: KernelManifest) {
    /** L'instant de dépôt, pour trier du plus récent au plus ancien. */
    val createdAtEpochMs: Long get() = KernelPhases.epochMs(row.createdAt) ?: 0L

    /** Ajouté sans code (#25158) : le détail le dit, la grille non. */
    val isDeposit: Boolean get() = row.isDeposit
}

/** Ce que dit la relecture d'une permission : seule [WITHDRAWN] est définitive, [UNREADABLE] se redemande. */
public enum class KernelKeepPermit { GRANTED, WITHDRAWN, UNREADABLE }

/**
 * Ce qu'on range dans le Kernel. Son identifiant CLIENT et sa DEK naissent avec lui, une fois : un nouvel essai
 * retrouve l'élément du premier sur la passerelle (dépôt idempotent) au lieu d'en créer un second.
 */
public class KernelIncoming(
    source: KernelPlainSource,
    public val name: String,
    public val mimeType: String,
    public val category: KernelCategory,
    public val width: Int? = null,
    public val height: Int? = null,
    public val durationMs: Long? = null,
    thumbnail: ByteArray? = null,
    public val origin: String? = null,
    /** De qui vient l'élément, et de quand : dit avant de garder (#24654). Ne part ni en clair ni scellé. */
    public val cameFrom: KeepProvenance? = null,
    /** Ce qui dit que c'est la même pièce qu'un autre geste a demandée (`KernelKeepRequest.piece`). */
    public val piece: String? = null,
    private val permission: (suspend () -> Boolean)? = null,
) {
    /** Le même média, demandé deux fois. Sans identité connue, une instance ne vaut qu'elle-même. */
    public fun isSamePieceAs(other: KernelIncoming): Boolean = this === other || (piece != null && piece == other.piece)

    /**
     * Le rendu d'une œuvre d'un autre se garde tant que son auteur le permet : relu juste avant de sceller, quand l'attente
     * d'un code a pu être longue (#22821). Une lecture qui échoue ne dit rien de l'auteur ; un média sans permission à tenir se garde.
     */
    public suspend fun permit(): KernelKeepPermit = try {
        if (permission?.invoke() != false) KernelKeepPermit.GRANTED else KernelKeepPermit.WITHDRAWN
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        KernelKeepPermit.UNREADABLE
    }

    /** Ce que l'élément porte en clair : son contenu et sa vignette. Une garde en cours tient SA référence jusqu'à sa fin. */
    internal class Plain(val source: KernelPlainSource, val thumbnail: ByteArray?) {
        private var holders = 1

        /** Retient le contenu pour une garde ; `false` s'il est déjà rendu. */
        @Synchronized
        fun retain(): Boolean = (holders > 0).also { if (it) holders++ }

        /** Le dernier à le tenir ferme un média lu par plages sur l'appareil. */
        fun letGo() {
            val last = synchronized(this) { --holders == 0 }
            if (last) runCatching { (source as? AutoCloseable)?.close() }
        }
    }

    @Volatile
    internal var plain: Plain? = Plain(source, thumbnail)
        private set

    /** Le contenu en clair ; `null` une fois l'élément relâché. */
    public val source: KernelPlainSource? get() = plain?.source
    public val thumbnail: ByteArray? get() = plain?.thumbnail

    /** La taille en clair, qui se lit encore une fois l'élément relâché. */
    public val size: Long = source.size

    /**
     * L'identifiant et la DEK naissent ENSEMBLE et ne se fournissent pas : la passerelle rend l'élément existant
     * (enveloppe d'origine) pour un identifiant déjà vu, donc un nouvel essai doit réutiliser CETTE instance — un
     * identifiant repris sous une clé neuve rendrait un élément à jamais illisible (audit #23850).
     */
    public val clientItemId: String = UUID.randomUUID().toString().uppercase()
    internal val itemKey: KernelItemKey = KernelItemKey()

    @Volatile
    internal var provenance: KernelProvenance = KernelProvenance.None

    /** Sa validation est partie sans réponse claire : la passerelle le tient peut-être. Un nouvel essai, même instance, le lève. */
    @Volatile
    public var mayBeKept: Boolean = false
        internal set

    internal fun manifest(plain: Plain, addedAtEpochMillis: Long) = KernelManifest(
        name = name, mimeType = mimeType, plainSize = size, width = width, height = height, durationMs = durationMs,
        thumbnail = plain.thumbnail, addedAtEpochMillis = addedAtEpochMillis, source = origin,
    )

    /**
     * La clé et les octets en clair quittent la mémoire une fois l'élément CONFIRMÉ déposé, par celui qui DÉTIENT l'instance (#24445) — jamais à la
     * fin d'un `add` : une reprise en a encore besoin. Une instance relâchée ne se range plus : un lot ne tient donc en
     * clair que ce qui lui reste à garder (#24643).
     */
    internal fun release() {
        itemKey.release()
        synchronized(itemKey) { plain.also { plain = null } }?.letGo()
    }

    /** Le contenu, retenu jusqu'à son [Plain.letGo] même si l'élément se relâche entre-temps ; `null` : déjà relâché. */
    internal fun hold(): Plain? = plain?.takeIf { it.retain() }

    public val isReleased: Boolean get() = itemKey.isReleased

    override fun toString(): String = "KernelIncoming($mimeType, $size o)"
}

/** Ce que l'envoi annonce à la zone d'envoi, sans confirmation : la pièce, sa progression, son contenu ou l'échec. */
public sealed interface KernelPickEvent {
    public val id: String

    public data class Started(override val id: String, val name: String, val mimeType: String, val thumbnail: ByteArray?) : KernelPickEvent {
        /** Le nom d'un fichier du Kernel ne part dans aucun journal : la passerelle elle-même ne le voit jamais. */
        override fun toString(): String = "Started(id=$id, mimeType=$mimeType)"
    }
    public data class Progressed(override val id: String, val fraction: Double) : KernelPickEvent
    public class Delivered(override val id: String, public val data: ByteArray, public val name: String, public val mimeType: String,
                           public val thumbnail: ByteArray?) : KernelPickEvent {
        override fun toString(): String = "Delivered($id, $mimeType)"
    }
    public data class Failed(override val id: String) : KernelPickEvent
}

/**
 * Récents (#23820) : TOUTES les photos et vidéos des dossiers lisibles qui héritent du code du Kernel, du plus
 * récent au plus ancien, servies par pages au défilement. Un dossier à code propre n'y montre rien.
 */
public object KernelFeed {
    public val recentKinds: List<KernelCategory> = listOf(KernelCategory.IMAGE, KernelCategory.VIDEO)
    public const val PAGE_SIZE: Int = 60

    public fun recentFolders(readable: (KernelCategory) -> Boolean, mode: (KernelCategory) -> KernelCategoryMode): List<KernelCategory> =
        recentKinds.filter { readable(it) && mode(it) == KernelCategoryMode.INHERITED }

    public fun merged(lists: List<List<KernelEntry>>): List<KernelEntry> =
        lists.flatten().sortedByDescending { it.createdAtEpochMs }

    /** La fenêtre affichée, une page plus loin : jamais au-delà du contenu. */
    public fun extended(shown: Int, total: Int): Int = minOf(maxOf(total, 0), shown + PAGE_SIZE)

    /** Un dossier à relire : jamais lu, ou son compte servi a changé. Un compte inconnu ne relance rien. */
    public fun needsListing(listed: Int?, served: Int?): Boolean = when {
        listed == null -> true
        served == null -> false
        else -> listed != served
    }
}

/**
 * La sélection multiple (#23821) : l'appui long l'ouvre en cochant, un toucher coche ou décoche, l'ordre des coches est
 * l'ordre d'envoi. [cap] : ce qu'un envoi admet au plus ; au plafond, cocher ne change rien. `null` pour gérer, sans plafond.
 */
public data class KernelSelection(val ids: List<String> = emptyList(), val isActive: Boolean = false, val cap: Int? = null) {
    public fun begin(id: String, cap: Int? = null): KernelSelection =
        KernelSelection(if (id in ids) ids else ids + id, isActive = true, cap = cap)

    public fun toggle(id: String): KernelSelection = when {
        !isActive -> this
        id in ids -> copy(ids = ids - id)
        cap != null && ids.size >= cap -> this
        else -> copy(ids = ids + id)
    }

    public fun end(): KernelSelection = KernelSelection()

    public operator fun contains(id: String): Boolean = id in ids

    /** Le rang de l'élément dans l'ordre d'envoi, à partir de 1 ; `null` s'il n'est pas coché. */
    public fun number(of: String): Int? = ids.indexOf(of).takeIf { it >= 0 }?.plus(1)

    /** Les éléments cochés encore présents, dans l'ordre des coches. */
    public fun picked(from: List<KernelEntry>): List<KernelEntry> = ids.mapNotNull { wanted -> from.firstOrNull { it.id == wanted } }
}

/** La lecture d'un élément : quelques parts EN MÊME TEMPS, et une progression qui garde le dernier dixième pour le déchiffrement. */
public object KernelReading {
    public const val WIDTH: Int = 4

    public fun fraction(received: Int, of: Int): Double {
        val total = maxOf(of, 1)
        return 0.9 * minOf(received, total).toDouble() / total
    }
}
