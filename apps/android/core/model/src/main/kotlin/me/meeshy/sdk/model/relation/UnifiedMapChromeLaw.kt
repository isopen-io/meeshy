package me.meeshy.sdk.model.relation

/**
 * Ce que la carte sert à l'instant, hors du geste (iso `UnifiedMapSituation`, iOS) : le repos, la fiche d'une personne, ma
 * fiche, une zone ouverte, une recherche de lieu.
 */
public enum class UnifiedMapSituation {
    REST,
    PERSON_CARD,
    SELF_CARD,
    ZONE,
    SEARCH,
    ;

    public companion object {
        /** La recherche l'emporte, puis la fiche d'une personne, la zone, ma fiche : le plus récent des gestes tient le bas. */
        public fun resolve(showsCards: Boolean, showsSelfCard: Boolean, zoneIsOpen: Boolean, isSearching: Boolean = false): UnifiedMapSituation = when {
            isSearching -> SEARCH
            showsCards -> PERSON_CARD
            zoneIsOpen -> ZONE
            showsSelfCard -> SELF_CARD
            else -> REST
        }
    }
}

/** Une pièce du chrome posé sur la carte. */
public enum class UnifiedMapChromePart {
    PLACE_TITLE,
    CLOSE_BUTTON,
    NOTICES,
    VIEWERS_CAPSULE,
    KIND_CHIPS,
    RAIL,
    MODE_BUTTON,
    STYLE_BUTTON,
    LOCATE_BUTTON,
    STAFF_BUTTON,
    SELF_HANDLE,
}

/** Ce qu'une pièce devient : montrée, estompée (elle garde sa place, ne prend plus le doigt et se tait), ou absente. */
public enum class UnifiedMapChromePresence {
    SHOWN,
    FADED,
    ABSENT,
    ;

    public val opacity: Float get() = if (this == SHOWN) 1f else 0f
    public val takesTouches: Boolean get() = this == SHOWN
    public val isMounted: Boolean get() = this != ABSENT
}

/**
 * QUEL CHROME SE MONTRE (#24074), iso `UnifiedMapChrome` (iOS) : à chaque instant, seulement ce qui sert.
 *
 * - Le titre de lieu, la sortie et les bannières d'état sont toujours là.
 * - Pendant que le DOIGT déplace la carte, tout le reste s'estompe SANS quitter sa place ; à l'arrêt il revient.
 * - Une fiche retire ce qu'elle rend inutile : la fiche d'une personne retire le rail (la rangée de fiches fait défiler les
 *   mêmes personnes), les puces de type et le mode d'affichage ; ma fiche retire « qui me voit », qu'elle dit déjà, et sa
 *   poignée ; une zone retire le rail et le mode d'affichage.
 */
public object UnifiedMapChromeLaw {
    public const val FADE_OUT_MS: Int = 120
    public const val FADE_IN_MS: Int = 220

    /** Le fondu d'un titre de lieu qui change. */
    public const val TITLE_FADE_MS: Int = 200

    public val ALWAYS_SHOWN: Set<UnifiedMapChromePart> =
        setOf(UnifiedMapChromePart.PLACE_TITLE, UnifiedMapChromePart.CLOSE_BUTTON, UnifiedMapChromePart.NOTICES)

    public fun absent(situation: UnifiedMapSituation): Set<UnifiedMapChromePart> = when (situation) {
        UnifiedMapSituation.REST -> emptySet()
        UnifiedMapSituation.PERSON_CARD ->
            setOf(UnifiedMapChromePart.RAIL, UnifiedMapChromePart.KIND_CHIPS, UnifiedMapChromePart.MODE_BUTTON, UnifiedMapChromePart.SELF_HANDLE)
        UnifiedMapSituation.SELF_CARD -> setOf(UnifiedMapChromePart.VIEWERS_CAPSULE, UnifiedMapChromePart.SELF_HANDLE)
        UnifiedMapSituation.ZONE -> setOf(UnifiedMapChromePart.RAIL, UnifiedMapChromePart.MODE_BUTTON, UnifiedMapChromePart.SELF_HANDLE)
        UnifiedMapSituation.SEARCH -> UnifiedMapChromePart.entries.toSet() - ALWAYS_SHOWN
    }

    public fun presence(part: UnifiedMapChromePart, situation: UnifiedMapSituation, isMoving: Boolean): UnifiedMapChromePresence = when {
        part in ALWAYS_SHOWN -> UnifiedMapChromePresence.SHOWN
        part in absent(situation) -> UnifiedMapChromePresence.ABSENT
        isMoving -> UnifiedMapChromePresence.FADED
        else -> UnifiedMapChromePresence.SHOWN
    }

    public fun fadeMillis(to: UnifiedMapChromePresence): Int = if (to == UnifiedMapChromePresence.SHOWN) FADE_IN_MS else FADE_OUT_MS
}

/** LA DENSITÉ DE LA CARTE (#24074), iso `UnifiedMapDensity` (iOS) : le DESSIN rapetisse, la cible reste à 48 dp. */
public object UnifiedMapDensity {
    /** Les boutons ronds du chrome : 36 dp dessinés (44 avant), glyphe de 18. */
    public const val CHROME_BUTTON_DP: Int = 36

    /** Le disque d'une action de fiche : 36 dp (56 à 64 avant), son mot en 11 sp dessous. */
    public const val ACTION_DISC_DP: Int = 36
    public const val ACTION_LABEL_SP: Int = 11
    public const val ACTION_LABEL_GAP_DP: Int = 4

    /** La hauteur d'une action de fiche : 56 dp (88 avant). */
    public const val ACTION_MIN_HEIGHT_DP: Int = 56

    /** L'avatar d'une fiche : 40 dp (48 avant). */
    public const val CARD_AVATAR_DP: Int = 40

    /** Une rangée de personne (qui me voit, les personnes d'une zone) : 52 dp de haut autour d'un avatar de 36. */
    public const val PERSON_ROW_HEIGHT_DP: Int = 52
    public const val ROW_AVATAR_DP: Int = 36

    /** L'espace entre les blocs d'une fiche : 8 dp (12 avant) ; sa marge : 12 dp (16 avant). */
    public const val CARD_SPACING_DP: Int = 8
    public const val CARD_PADDING_DP: Int = 12

    /** La pastille d'une fiche (déplacement, temps restant) : 22 dp (28 avant). */
    public const val CARD_BADGE_DP: Int = 22

    /** La cible tactile, inchangée : 48 dp sur Android (44 pt sur iOS). */
    public const val TARGET_DP: Int = 48
}
