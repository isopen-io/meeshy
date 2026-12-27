package me.meeshy.app.chat.space

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import me.meeshy.app.chat.share.ShareCopies
import me.meeshy.core.kernel.scenes.SceneSection
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.KernelLinkMark
import me.meeshy.sdk.model.composer.InboundMediaPolicy
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.model.mediahub.ConversationMediaKind

/** Où finit une sélection de l'espace Meeshy en plein écran (#24442, planche K4), dans l'ordre d'iOS `MeeshySpaceExit`. */
internal enum class MeeshySpaceExit { SEND, PUBLISH, KEEP, SAVE }

/** Ce que le Kernel garde d'une sélection : les médias d'une conversation, ou le lien d'une publication (#26059). */
internal sealed interface MeeshySpaceKeep {
    data class Files(val pieces: List<MeeshySpacePiece>) : MeeshySpaceKeep

    data class Link(val mark: KernelLinkMark) : MeeshySpaceKeep
}

/**
 * La publication d'une scène choisie. [isMine] : la passerelle a dit qu'elle n'est pas la copie de la story d'un autre ; sans
 * cette réponse, elle est traitée comme une copie. [mark] : son lien, `null` quand il n'y a rien à garder.
 */
internal data class MeeshySpaceScene(val mark: KernelLinkMark?, val isMine: Boolean) {
    companion object {
        /** La publication qui montre [mediaId] parmi [sections] ; `null` : elle n'est plus à l'écran. */
        fun of(mediaId: String, sections: List<SceneSection>): MeeshySpaceScene? = sections.firstNotNullOfOrNull { section ->
            section.items.firstOrNull { it.id == mediaId }?.let { media ->
                MeeshySpaceScene(section.mark(), isMine = media.origin.copiesEphemeralSource == false)
            }
        }
    }
}

/** Un média choisi : le fichier touché, sa copie prête, et sa publication quand c'est une scène. */
internal class MeeshySpacePiece(val file: ShareableFile, val item: MediaUploadItem, val scene: MeeshySpaceScene?) {
    val key: String get() = file.sourceKey
    val isScene: Boolean get() = file.isPublished

    /** L'album du téléphone ne reçoit que des photos et des vidéos ; le reste choisit sa destination. */
    val fitsGallery: Boolean get() = file.kind == ConversationMediaKind.VISUAL

    /** Enregistrer et publier la story d'un autre attend une décision (#26527) : sa copie ne fait que partir ou se garder en lien. */
    val isReusable: Boolean get() = !isScene || scene?.isMine == true

    /** Le studio lit les octets à nouveau, mais ne s'offre que pour ce qu'il sait prendre. */
    val isPublishable: Boolean get() = isReusable && InboundMediaPolicy.admitsMime(item.mimeType)
}

/**
 * **La sélection de l'espace Meeshy en plein écran** (#24442, iOS `MeeshySpaceTaking`) : numérotée dans l'ordre des touchers,
 * elle dit lesquelles des quatre destinations peuvent l'emporter ; une destination qui ne peut pas agir est absente. Elle
 * possède les copies choisies et les efface une fois quittées, sauf celles qu'une autre main lit encore ([MeeshySpaceCopies]).
 */
@Stable
internal class MeeshySpaceTaking(discard: (MediaUploadItem) -> Unit = MediaIntake::release) {
    var pieces by mutableStateOf<List<MeeshySpacePiece>>(emptyList())
        private set
    var isChoosing by mutableStateOf(false)
        private set

    /** Avance à chaque « Annuler » : une copie demandée avant n'appartient plus à la sélection. */
    var round = 0
        private set
    private var isClosed = false
    private val held = MeeshySpaceCopies(discard)
    private var exporting: MeeshySpacePiece? = null

    /** Ce que la feuille d'envoi emprunte le temps d'être montrée et d'envoyer. */
    val copies: ShareCopies get() = held

    fun rank(key: String): Int? = pieces.indexOfFirst { it.key == key }.takeIf { it >= 0 }?.plus(1)

    fun choose() {
        isChoosing = true
    }

    /** Une copie arrivée, demandée au [asked]. Un média déjà choisi, une sélection annulée ou un écran fermé ne la gardent pas. */
    fun take(piece: MeeshySpacePiece, asked: Int = round) {
        if (isClosed || asked != round || rank(piece.key) != null) return held.leave(piece.item)
        pieces = pieces + piece
        isChoosing = true
    }

    fun remove(key: String) {
        val (gone, kept) = pieces.partition { it.key == key }
        pieces = kept
        gone.forEach { held.leave(it.item) }
    }

    fun cancel() {
        val gone = pieces
        round++
        pieces = emptyList()
        isChoosing = false
        gone.forEach { held.leave(it.item) }
    }

    fun close() {
        isClosed = true
        cancel()
        dropExport()
    }

    /** Le Kernel ou l'album lit [piece] : sa copie reste jusqu'à [giveBack], même retirée de la sélection. */
    fun lend(piece: MeeshySpacePiece) = held.lend(piece.item)

    fun giveBack(piece: MeeshySpacePiece) = held.giveBack(piece.item)

    /** Le sélecteur s'ouvre pour [piece] : elle est retenue jusqu'à son retour, la sélection pouvant changer d'ici là. */
    fun startExport(piece: MeeshySpacePiece) {
        dropExport()
        lend(piece)
        exporting = piece
    }

    /** Le sélecteur est revenu : la pièce retenue, à rendre ([giveBack]) ; `null` quand le processus l'a oubliée. */
    fun exported(): MeeshySpacePiece? = exporting.also { exporting = null }

    fun dropExport() {
        exported()?.let(::giveBack)
    }

    /** Le studio ne reçoit qu'UN média ; plusieurs s'enregistrent d'affilée si l'album les prend tous. */
    fun exits(offersKernel: Boolean, keepsLinks: Boolean, hasGallery: Boolean): List<MeeshySpaceExit> {
        if (pieces.isEmpty()) return emptyList()
        return MeeshySpaceExit.entries.filter { exit ->
            when (exit) {
                MeeshySpaceExit.SEND -> true
                MeeshySpaceExit.PUBLISH -> pieces.singleOrNull()?.isPublishable == true
                MeeshySpaceExit.KEEP -> offersKernel && when (keep) {
                    is MeeshySpaceKeep.Files -> true
                    is MeeshySpaceKeep.Link -> keepsLinks
                    null -> false
                }
                MeeshySpaceExit.SAVE -> pieces.all { it.isReusable } && (pieces.size == 1 || (hasGallery && pieces.all { it.fitsGallery }))
            }
        }
    }

    /** Des médias de conversation seuls, ou les scènes d'UNE publication ; `null` pour un mélange ou pour deux publications. */
    val keep: MeeshySpaceKeep?
        get() {
            if (pieces.isEmpty()) return null
            if (pieces.none { it.isScene }) return MeeshySpaceKeep.Files(pieces)
            val mark = pieces.map { it.scene?.mark }.distinctBy { it?.id }.singleOrNull() ?: return null
            return MeeshySpaceKeep.Link(mark)
        }
}

/** Les copies choisies : chacune s'efface une seule fois, quand plus personne ne la lit. Une lecture finit sur n'importe quel fil. */
private class MeeshySpaceCopies(private val discard: (MediaUploadItem) -> Unit) : ShareCopies {
    private val lent = mutableMapOf<MediaUploadItem, Int>()
    private val leaving = mutableSetOf<MediaUploadItem>()

    @Synchronized
    override fun lend(item: MediaUploadItem) {
        lent[item] = (lent[item] ?: 0) + 1
    }

    override fun giveBack(item: MediaUploadItem) {
        val isOver = synchronized(this) {
            val left = (lent[item] ?: return) - 1
            if (left > 0) lent[item] = left else lent -= item
            left <= 0 && leaving.remove(item)
        }
        if (isOver) discard(item)
    }

    fun leave(item: MediaUploadItem) {
        val isFree = synchronized(this) {
            if (item in lent) leaving += item
            item !in lent
        }
        if (isFree) discard(item)
    }
}
