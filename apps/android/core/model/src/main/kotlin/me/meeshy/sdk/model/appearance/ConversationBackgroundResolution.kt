package me.meeshy.sdk.model.appearance

/**
 * Quel fond peindre ? (#10631, spec §§ 5.4, 8.2, 13) — l'orchestration « quel fond, quand », PURE et sans Compose :
 * un fond ne se résout jamais en erreur, ce qui ne se lit pas retombe sur Signature, sans spinner. Miroir de
 * `ConversationBackgroundResolution` (iOS).
 */
sealed interface ConversationBackgroundResolution {
    data object Signature : ConversationBackgroundResolution
    data class Designed(val design: AppearanceDesign) : ConversationBackgroundResolution
    data class Solid(val hex: String) : ConversationBackgroundResolution

    /** Un fond de FICHIER : la pièce à charger, son voile, son flou. */
    sealed interface Media : ConversationBackgroundResolution {
        val attachmentId: String
        val veil: Double
        val blur: Int
    }

    data class Photo(override val attachmentId: String, override val veil: Double, override val blur: Int) : Media

    /** #26356 — muette et en boucle, une image fixe quand rien ne doit bouger. */
    data class Video(override val attachmentId: String, override val veil: Double, override val blur: Int) : Media

    /**
     * Le fond tel que l'aperçu de la feuille le montre PENDANT le glissement du voile et du flou, avant tout
     * enregistrement (#24154). Les brouillons obéissent aux bornes du fichier enregistré ; un fond sans voile
     * ni flou se montre tel quel.
     */
    fun previewing(veilDraft: Double, blurDraft: Float): ConversationBackgroundResolution {
        val veil = veilDraft.coerceIn(0.0, ConversationBackground.PHOTO_VEIL_MAX)
        val blur = Math.round(blurDraft).coerceIn(0, ConversationBackground.PHOTO_BLUR_MAX)
        return when (this) {
            is Photo -> copy(veil = veil, blur = blur)
            is Video -> copy(veil = veil, blur = blur)
            else -> this
        }
    }

    companion object {
        /** « Réduire la transparence » force un voile d'au moins 0,6 : le texte des bulles reste lisible sur la photo. */
        const val REDUCED_TRANSPARENCY_VEIL_FLOOR: Double = 0.6

        /**
         * Le fond à peindre : le choix du lecteur, sinon [shared], le fond posé pour tous (#26356), sinon
         * [typeSignature], le fond signature du TYPE de la conversation (`AppearanceCatalog.conversationDefaultWallpaper`,
         * #24350), qui remplace aussi un modèle inconnu ou une couleur hors gamme. Sans lui (type pas encore lu, catalogue
         * qui ne le déclare pas), Signature.
         */
        fun resolve(
            appearance: ConversationAppearance?,
            isDark: Boolean,
            catalog: AppearanceCatalog,
            typeSignature: AppearanceDesign? = null,
            shared: ConversationBackground? = null,
        ): ConversationBackgroundResolution {
            val signature = signatureOf(typeSignature)
            val personal = appearance?.background ?: ConversationBackground.Signature
            return when (val background = ConversationBackground.elect(personal, shared)) {
                ConversationBackground.Signature -> signature
                is ConversationBackground.Design -> when (val found = catalog.wallpaper(background.pack, background.design)) {
                    is WallpaperDesign.Designed -> Designed(found.design)
                    WallpaperDesign.Signature -> signature
                }
                is ConversationBackground.Solid ->
                    catalog.gamut.surface(background.color, AppearanceScheme.of(isDark))?.let(::Solid) ?: signature
                is ConversationBackground.Photo -> Photo(background.attachmentId, background.veil, background.blur)
                is ConversationBackground.Video -> Video(background.attachmentId, background.veil, background.blur)
            }
        }

        /** Ce qui se peint quand le choix ne se peint pas (un fichier disparu compris) : le fond du type, sinon Signature. */
        fun signatureOf(typeSignature: AppearanceDesign?): ConversationBackgroundResolution =
            typeSignature?.let(::Designed) ?: Signature

        /** Quand la couche Lottie d'un fond joue : le réglage « Animer » de la conversation, sauf en économie d'énergie. */
        fun animatesLottieLayer(appearance: ConversationAppearance?, lowPower: Boolean): Boolean =
            (appearance?.animate ?: true) && !lowPower

        fun effectiveVeil(veil: Double, reduceTransparency: Boolean): Double =
            if (reduceTransparency) maxOf(veil, REDUCED_TRANSPARENCY_VEIL_FLOOR) else veil

        /** L'accent personnel choisi, dans la teinte du schéma ; `null` pour « Automatique » ou une clé hors gamme. */
        fun personalAccentHex(appearance: ConversationAppearance?, isDark: Boolean, catalog: AppearanceCatalog): String? =
            appearance?.accent?.let { catalog.gamut.accent(it, AppearanceScheme.of(isDark)) }

        /** L'accent qui colore la conversation : le personnel s'il est choisi, sinon l'accent CALCULÉ. */
        fun effectiveAccentHex(appearance: ConversationAppearance?, computedHex: String, isDark: Boolean, catalog: AppearanceCatalog): String =
            personalAccentHex(appearance, isDark, catalog) ?: computedHex
    }
}

/**
 * Les packs de fonds que le sélecteur propose (#10708) : seulement ce que le lecteur POSSÈDE et a INSTALLÉ
 * (`/packs/wallpaper/installed`) ; les dessins `builtin` sont embarqués, le serveur ne dit que QUELS packs sont
 * installés. `installed == null` (pas encore lue, ou panne) : les packs installés d'office.
 */
object WallpaperPackOptions {

    fun packs(installed: List<InstalledPackSummary>?, catalog: AppearanceCatalog): List<AppearanceDesignPack> {
        if (installed == null) return catalog.wallpaperPacks.filter { it.installedByDefault }
        val usable = installed.filter { it.installed && it.isOwned }.mapTo(HashSet()) { it.slug }
        return catalog.wallpaperPacks.filter { it.slug in usable }
    }

    /** Un 404 = « ce serveur ne connaît pas le domaine » ⇒ aucun pack ; toute autre panne ne conclut RIEN (`null`). */
    fun installedFromFailure(httpStatus: Int?): List<InstalledPackSummary>? = if (httpStatus == 404) emptyList() else null
}
