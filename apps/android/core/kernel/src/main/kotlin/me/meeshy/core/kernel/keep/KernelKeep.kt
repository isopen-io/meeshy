package me.meeshy.core.kernel.keep

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.kept.KernelKeptSource
import me.meeshy.core.kernel.screen.KernelEntryAvailability
import me.meeshy.core.kernel.screen.KernelServed
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.sdk.model.KeepProvenance
import me.meeshy.sdk.model.KernelLinkMark
import me.meeshy.sdk.model.MimeTypeResolver

/**
 * D'où vient ce qu'on garde (G4, G6) — DÉCLARÉ par le site appelant, jamais déduit (miroir de `KernelKeepSource`, iOS).
 * [wire] part scellé dans le manifeste ; la feuille G6 en tire sa note de pied (où reste l'original).
 */
public enum class KernelKeepSource(public val wire: String) {
    CONVERSATION("conversation"),
    PUBLICATION("publication"),
    GALLERY("camera-roll"),
    FILES("files"),
}

/**
 * Ce qu'un hôte demande de garder dans le Kernel : l'adresse d'un média qu'il montre EN CLAIR, et ce qu'il en sait.
 * Aucun octet : la garde les lit en mémoire AVANT d'ouvrir la feuille — bornés par le Kernel et par le tas de l'appareil —,
 * les tient pendant la saisie du code et les oublie si la feuille se ferme sans garder. Une pièce scellée n'a pas
 * d'adresse, donc pas de requête.
 */
public class KernelKeepRequest(
    public val url: String,
    public val source: KernelKeepSource,
    public val name: String? = null,
    public val mimeType: String? = null,
    public val width: Int? = null,
    public val height: Int? = null,
    public val durationMs: Long? = null,
    /** Appelé une fois la garde finie de lire, succès comme refus : l'hôte efface le fichier de travail qu'il lui a remis (#22821). */
    public val release: () -> Unit = {},
    /** De qui vient le média, et de quand (#24654) : dit sous son nom avant de garder, jamais scellé avec lui. */
    public val provenance: KeepProvenance? = null,
    /**
     * Demandé une fois le média lu, juste avant de garder (#22821) : la permission montrée au geste peut venir d'un cache.
     * `false` : retirée, rien n'est gardé. Une lecture qui échoue LÈVE : rien ne part, et la garde se réessaie. `null` : ce média n'en dépend pas.
     */
    public val isStillPermitted: (suspend () -> Boolean)? = null,
    piece: String? = null,
) {
    /**
     * Ce qui dit qu'un second geste vise la MÊME pièce (#25158) : ce que l'hôte en sait — la pièce jointe, l'identifiant
     * MediaStore —, sinon son adresse sans requête, qu'une signature change à chaque fois. `null` : rien ne l'identifie.
     */
    public val piece: String? = (piece ?: url.substringBefore('?').substringBefore('#')).trim().takeIf { it.isNotEmpty() }

    /** Le même média, dont l'hôte dit la provenance. */
    public fun from(provenance: KeepProvenance?): KernelKeepRequest =
        KernelKeepRequest(url, source, name, mimeType, width, height, durationMs, release, provenance, isStillPermitted, piece)

    /** Le même média, gardé seulement si l'hôte le permet encore une fois ses octets lus. */
    public fun permittedWhile(isPermitted: suspend () -> Boolean): KernelKeepRequest =
        KernelKeepRequest(url, source, name, mimeType, width, height, durationMs, release, provenance, isPermitted, piece)

    /** Ni l'adresse ni le nom ne partent dans un journal : ils disent ce que l'utilisateur met à l'abri. */
    override fun toString(): String = "KernelKeepRequest(${source.wire}, $mimeType)"
}

/**
 * La pièce d'un message, gardée sans lui (#26551) : l'hôte l'a déclarée venue d'une conversation, et le message entier ne peut
 * pas être gardé, ou l'on n'a choisi que cette pièce. La feuille le dit avant le code.
 */
public val KernelIncoming.isPieceOnly: Boolean get() = origin == KernelKeepSource.CONVERSATION.wire

/**
 * Un texte ou un lien reçu d'une autre app (#26192, miroir de `KernelIncomingName.text` d'iOS) : il se range en document
 * texte, sous sa première ligne — sans protocole, sans caractère qu'un nom de fichier refuse. `null` : rien de lisible, la
 * garde donne alors son nom de document.
 */
public object KernelSharedText {
    public const val MIME: String = "text/plain"
    private const val MAX_NAME = 48
    private val PROTOCOL = Regex("^https?://(www\\.)?", RegexOption.IGNORE_CASE)
    private val UNSAFE = Regex("[\\p{Cntrl}\\p{Cf}/\\\\:*?\"<>|\\s]+")

    public fun name(text: String): String? {
        val line = text.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() } ?: return null
        val clean = line.replace(PROTOCOL, "").replace(UNSAFE, " ").trim(' ', '.')
        val end = minOf(clean.codePointCount(0, clean.length), MAX_NAME)
        val short = clean.substring(0, clean.offsetByCodePoints(0, end)).trim(' ', '.')
        return short.takeIf { it.isNotEmpty() }?.let { "$it.txt" }
    }
}

/**
 * Une adresse que la garde sait lire : HTTPS ou HTTP sur le réseau ([isFetchable]), ou un média que l'appareil partage par
 * son adresse `content:` ([isOnDevice]) — jamais un chemin (`file:`). Un hôte qui tient son adresse du SERVEUR n'accepte que
 * la première : la seconde est réservée à ceux qui l'ont obtenue de l'appareil lui-même.
 */
public object KernelKeepAddress {
    public fun isFetchable(url: String): Boolean = scheme(url).let { it == "https" || it == "http" }

    public fun isOnDevice(url: String): Boolean = scheme(url) == "content"

    /**
     * L'adresse d'une pièce chiffrée de bout en bout ouverte sur cet appareil (#24618) : le fournisseur privé de Meeshy, qui
     * déchiffre à la demande. Elle ne vaut que remise par un hôte qui SAIT la pièce ouverte ici.
     */
    public fun isOpenedPiece(url: String): Boolean =
        isOnDevice(url) && url.trim().substringAfter("://").substringBefore('/').endsWith(OPENED_PIECES_AUTHORITY)

    /** Le protocole d'une adresse qui désigne quelque chose ; vide sinon. */
    private fun scheme(url: String): String {
        val parts = url.trim().split("://", limit = 2)
        return if (parts.size == 2 && parts[1].isNotEmpty()) parts[0].lowercase() else ""
    }

    private const val OPENED_PIECES_AUTHORITY = ".e2ee-pieces"
}

/**
 * Le port « Ajouter au Kernel » qu'un écran consomme sans rien savoir du coffre (miroir du `MediaSaveCoordinator.keepInKernel`
 * d'iOS). [isAvailable] porte la seule condition que l'hôte ajoute à la loi d'« Enregistrer » ; [keep] ouvre la feuille G6.
 * Un hôte muet reçoit [Absent] : le verbe n'existe pas, jamais grisé.
 */
public interface KernelKeeping {
    public val isAvailable: StateFlow<Boolean>

    /**
     * Une garde lit ses médias, de l'appui à la feuille (relecture de #24445) : l'application le MONTRE — sans quoi
     * l'utilisateur croirait que rien ne s'est passé et retaperait. Un second appui pendant ce temps n'en lance pas d'autre.
     */
    public val isPreparing: StateFlow<Boolean>

    public fun keep(requests: List<KernelKeepRequest>)

    /**
     * Un geste dont le média se PRÉPARE encore (le rendu d'une scène, #22821) : ce qu'il rend ne se garde que chez le compte
     * qui l'a demandé ; un autre compte arrivé entre-temps rend le fichier de travail à son hôte, sans un mot.
     */
    public fun gesture(): (List<KernelKeepRequest>) -> Unit = { keep(it) }

    /** Cette passerelle sert-elle le dossier gardé (#26059) ? Inconnu ou non : ni un lien, ni un message entier ne se garde. */
    public val servesKept: StateFlow<Boolean> get() = NOT_SERVED

    /** Garde le lien d'une publication ou d'une communauté, jamais une copie. */
    public fun keep(mark: KernelLinkMark) {}

    /** Garde un message ENTIER (#26055) : ses fichiers se lisent tous en mémoire, ou rien n'est gardé. */
    public fun keep(source: KernelKeptSource) {}

    /** Relit la porte quand elle n'a rien su (hors ligne au premier essai) ; un verdict connu ne se relit pas. */
    public fun refresh() {}

    public companion object {
        public val Absent: KernelKeeping = object : KernelKeeping {
            override val isAvailable: StateFlow<Boolean> = MutableStateFlow(false).asStateFlow()
            override val isPreparing: StateFlow<Boolean> = MutableStateFlow(false).asStateFlow()
            override fun keep(requests: List<KernelKeepRequest>) = Unit
        }
    }
}

private val NOT_SERVED: StateFlow<Boolean> = MutableStateFlow(false).asStateFlow()

/** Quand « Ajouter au Kernel » existe : un compte INSCRIT (un invité n'a pas de Kernel), un client OPAQUE, un `/me/kernel` servi. */
public object KernelKeepOffer {
    public fun isAvailable(served: KernelServed, hasClient: Boolean, isRegistered: Boolean): Boolean =
        isRegistered && KernelEntryAvailability.isShown(served, hasClient)
}

/** Le type que les OCTETS déclarent par leur signature, quand ni la requête ni l'adresse n'en portent (miroir d'iOS). */
public object KernelMimeSniffer {
    /** Les octets de tête que la signature lit : un média n'est jamais relu au-delà pour dire son type. */
    public const val HEAD: Int = 16

    public fun mimeType(bytes: ByteArray, kindHint: String? = null): String? {
        val head = bytes.copyOfRange(0, minOf(bytes.size, HEAD))
        fun has(signature: IntArray, at: Int = 0): Boolean =
            head.size >= at + signature.size && signature.indices.all { head[at + it].toInt() and 0xFF == signature[it] }
        fun hasText(text: String, at: Int = 0): Boolean = has(text.encodeToByteArray().map { it.toInt() and 0xFF }.toIntArray(), at)
        return when {
            has(intArrayOf(0xFF, 0xD8, 0xFF)) -> "image/jpeg"
            has(intArrayOf(0x89, 0x50, 0x4E, 0x47)) -> "image/png"
            hasText("GIF8") -> "image/gif"
            hasText("RIFF") && hasText("WEBP", 8) -> "image/webp"
            hasText("RIFF") && hasText("WAVE", 8) -> "audio/wav"
            hasText("%PDF") -> "application/pdf"
            hasText("OggS") -> "audio/ogg"
            hasText("ID3") || has(intArrayOf(0xFF, 0xFB)) -> "audio/mpeg"
            has(intArrayOf(0x1A, 0x45, 0xDF, 0xA3)) -> "video/webm"
            hasText("ftyp", 4) -> isoMediaType(if (head.size >= 12) head.copyOfRange(8, 12).decodeToString() else "", kindHint)
            else -> null
        }
    }

    /** La famille ISO couvre vidéo, son et HEIF : la marque tranche, la nature annoncée départage une marque générique. */
    private fun isoMediaType(brand: String, kindHint: String?): String = when (brand) {
        "heic", "heix", "heim", "heis", "mif1", "msf1" -> "image/heic"
        "avif", "avis" -> "image/avif"
        "M4A ", "M4B " -> "audio/mp4"
        "qt  " -> "video/quicktime"
        else -> if (kindHint?.startsWith("audio/") == true) "audio/mp4" else "video/mp4"
    }
}

/**
 * Pourquoi une garde n'a pas pu partir AVANT le Kernel : le fichier trop lourd POUR LE KERNEL, trop lourd pour la mémoire
 * libre de L'APPAREIL à cet instant ([DEVICE_MEMORY] — le Kernel l'accepterait, ce téléphone ne le tient pas maintenant),
 * illisible (absent, refusé par le serveur), ou INJOIGNABLE — le réseau coupé, qui se réessaie, jamais dit
 * « introuvable » d'un média qu'on a sous les yeux.
 */
public enum class KernelKeepRefusal { TOO_LARGE, DEVICE_MEMORY, UNREADABLE, UNREACHABLE }

/**
 * Ce qui se range, fabriqué depuis les octets lus et la requête : le type déclaré, sinon celui de l'extension, sinon celui
 * que les octets disent — jamais `application/octet-stream` pour un média reconnu. La catégorie s'en DÉDUIT (décision 17 :
 * aucune question). Sans nom connu, « <genre> <date>.<ext> », comme une pièce rangée depuis l'appareil.
 */
public object KernelKeepIncoming {

    /** Ce que la garde lit en mémoire au plus : au-delà, le fichier est dit trop volumineux, rien n'est écrit sur le disque. */
    public const val MAX_IN_MEMORY: Long = 100L * 1024 * 1024

    public fun refusal(size: Long?): KernelKeepRefusal? = when {
        size == null -> null
        size > minOf(MAX_IN_MEMORY, KernelCrypto.MAX_PLAIN_SIZE) -> KernelKeepRefusal.TOO_LARGE
        else -> null
    }

    public fun mimeType(bytes: ByteArray, request: KernelKeepRequest): String {
        telling(request.mimeType)?.let { return it }
        val fromName = listOfNotNull(request.name, pathOf(request.url)).map { MimeTypeResolver.mimeTypeForFilename(it) }
            .firstOrNull { it != OCTET_STREAM }
        return fromName ?: KernelMimeSniffer.mimeType(bytes, request.mimeType) ?: fallback(request.mimeType) ?: OCTET_STREAM
    }

    /** Ce que la nature annoncée dit quand les octets se taisent (une image ⇒ JPEG), comme iOS — jamais pour un fichier. */
    private fun fallback(kindHint: String?): String? = when (kindHint?.substringBefore('/')?.trim()?.lowercase()) {
        "image" -> "image/jpeg"
        "video" -> "video/mp4"
        "audio" -> "audio/mp4"
        else -> null
    }

    /**
     * [untitled] : le mot du genre dans la langue de l'utilisateur (« Image », « Vidéo »…) ; [stamp] : l'instant, déjà
     * formaté par l'hôte. La vignette est celle que l'hôte a su tirer des octets, ou rien. [taken] : les noms déjà pris par
     * le lot, qu'aucun élément ne répète (#26139).
     */
    public fun of(
        bytes: ByteArray,
        request: KernelKeepRequest,
        stamp: String,
        untitled: (KernelCategory) -> String,
        thumbnail: ByteArray? = null,
        taken: Set<String> = emptySet(),
    ): KernelIncoming = of(KernelPlainSource.of(bytes), request, stamp, untitled, thumbnail, taken)

    /** Depuis un média déjà lu par blocs : seule sa tête est relue pour en dire le type, rien n'est recopié. */
    public fun of(
        source: KernelPlainSource,
        request: KernelKeepRequest,
        stamp: String,
        untitled: (KernelCategory) -> String,
        thumbnail: ByteArray? = null,
        taken: Set<String> = emptySet(),
    ): KernelIncoming {
        val mime = mimeType(source.read(0, minOf(source.size, KernelMimeSniffer.HEAD.toLong()).toInt()), request)
        val category = KernelCategory.inferred(mime)
        val name = request.name?.trim()?.takeIf { it.isNotEmpty() } ?: untitledName(untitled(category), stamp, mime)
        return KernelIncoming(
            source = source,
            name = free(name, taken),
            mimeType = mime,
            category = category,
            width = request.width,
            height = request.height,
            durationMs = request.durationMs,
            thumbnail = thumbnail,
            origin = request.source.wire,
            cameFrom = request.provenance,
            piece = request.piece,
            permission = request.isStillPermitted,
        )
    }

    private fun untitledName(word: String, stamp: String, mime: String): String =
        MimeTypeResolver.preferredExtensionForMime(mime)?.let { "$word $stamp.$it" } ?: "$word $stamp"

    /** Le même nom, numéroté avant son extension s'il est pris. Une extension porte une lettre : des secondes n'en sont pas une. */
    private fun free(name: String, taken: Set<String>): String {
        if (name !in taken) return name
        val extension = name.substringAfterLast('.', "").takeIf { it.any(Char::isLetter) }?.let { ".$it" }.orEmpty()
        val base = name.removeSuffix(extension)
        return generateSequence(2) { it + 1 }.map { "$base ($it)$extension" }.first { it !in taken }
    }

    private fun telling(mime: String?): String? = mime?.trim()?.takeIf { it.isNotEmpty() && '*' !in it && !it.equals(OCTET_STREAM, ignoreCase = true) }

    private fun pathOf(url: String): String? =
        url.substringBefore('?').substringBefore('#').substringAfterLast('/').takeIf { '.' in it }

    private const val OCTET_STREAM = "application/octet-stream"
}

/**
 * **Ce que la feuille G6 montre** (miroir de `KernelKeepStage`, iOS) : le Kernel à ouvrir (ou son assistant), le code
 * d'une catégorie qui a le sien (N9), ou la garde. « Garder » n'arrive qu'une fois l'assistant fini, puis la première
 * catégorie illisible de ce qui reste à garder demande SON code — jamais un « Réessayer » qui rebute à l'infini.
 */
public sealed interface KernelKeepStage {
    public data object Vault : KernelKeepStage
    public data class CategoryCode(val category: KernelCategory) : KernelKeepStage
    public data object Keep : KernelKeepStage

    public companion object {
        public fun resolve(
            isOpen: Boolean,
            settingUp: Boolean,
            pending: List<KernelCategory>,
            readable: (KernelCategory) -> Boolean,
        ): KernelKeepStage {
            if (!isOpen || settingUp) return Vault
            return pending.firstOrNull { !readable(it) }?.let(::CategoryCode) ?: Keep
        }

        /** La garde part quand tout est lisible, et une seule fois : un nouveau rendu ne la double pas. */
        public fun handsOff(stage: KernelKeepStage, alreadyHandedOff: Boolean): Boolean = stage == Keep && !alreadyHandedOff
    }
}

/**
 * La garde d'un lot, dans l'ordre : elle s'arrête au premier échec et rend combien sont gardés en tout. Un élément
 * CONFIRMÉ déposé relâche sa clé et ses octets (#24445, #24643) : la garde est seule à le tenir, et une reprise ne prend
 * que ceux qui restent — sous les MÊMES instances, donc les mêmes identifiants client et les mêmes clés.
 */
public object KernelKeepRun {
    public suspend fun resume(items: List<KernelIncoming>, from: Int, add: suspend (KernelIncoming) -> Boolean): Int {
        var kept = from.coerceIn(0, items.size)
        while (kept < items.size) {
            val item = items[kept]
            if (!add(item)) break
            item.release()
            kept++
        }
        return kept
    }

    /** Ce qui ne sera pas gardé — la feuille fermée avant le code, une garde coupée par la sortie du compte — oublie ses clés et ses octets. */
    public fun discard(items: List<KernelIncoming>) {
        items.forEach { it.release() }
    }
}
