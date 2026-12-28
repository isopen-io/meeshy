package me.meeshy.sdk.model.settings

/** Retour haptique d'une rangée du hub Réglages : léger à la navigation, lourd à l'acte destructif. */
public enum class SettingsHubHaptic { LIGHT, HEAVY }

/**
 * Les trois strates des Réglages (iOS `SettingsStratum`, #18589) : en haut ce qui se touche souvent dans la vie de
 * Meeshy, sous UN pli ce qu'on ouvre une fois par an, en pied la session et la suppression du compte.
 */
public enum class SettingsHubStratum { LIFE, ANNEX, FOOTER }

/**
 * Blocs du hub Réglages, dans l'ordre d'iOS `SettingsLayout.blocks` (la carte profil est rendue à part, en tête).
 * [MESSAGES] est le bloc iOS `messages` (les réponses suggérées, #22911), posé dans le même lot sur les deux plateformes.
 */
public enum class SettingsHubSectionId {
    ACCOUNT,
    NOTIFICATIONS,
    AGENT,
    APPEARANCE,
    MESSAGES,
    VOICE,
    TRANSCRIPTION,
    MEDIA,
    INTERFACE_FEATURES,
    DATA,
    HELP,
    ABOUT,
    SIGN_OUT,
    DELETE_ACCOUNT,
}

/** Rangées du hub ; chacune ouvre une destination ou porte un interrupteur / un sélecteur. */
public enum class SettingsHubRowId {
    PRIVACY,
    SECURITY,
    BLOCKED_USERS,
    NOTIFICATIONS,
    AGENT,
    THEME,
    INTERFACE_LANGUAGE,
    AUTO_TRANSLATION,
    PACKS,
    SUGGESTED_REPLIES,
    VOICE_PROFILE_CREATE,
    TRANSCRIPTION_AUTO,
    TRANSCRIPTION_ENGINE,
    MEDIA_DOWNLOAD,
    INTERFACE_FEATURES,
    STORAGE,
    EXPORT_DATA,
    HELP_CENTER,
    ABOUT_MEESHY,
    TERMS,
    PRIVACY_POLICY,
    LICENSES,
    DIAGNOSTICS,
    SIGN_OUT,
    DELETE_ACCOUNT,
}

public data class SettingsHubRow(
    val id: SettingsHubRowId,
    val destructive: Boolean = false,
    val haptic: SettingsHubHaptic = SettingsHubHaptic.LIGHT,
)

public data class SettingsHubSection(
    val id: SettingsHubSectionId,
    val stratum: SettingsHubStratum,
    val rows: List<SettingsHubRow>,
)

/**
 * Catalogue pur du hub Réglages (miroir de `SettingsLayout.swift`) : l'ordre des blocs, leur strate, leurs rangées,
 * les drapeaux destructifs et l'haptique y vivent ; les écrans ne font que le projeter. Une information vit à UN
 * endroit : favoris et publications enregistrées, statistiques et progression vivent au Profil ; sons et vibrations
 * dans l'écran Notifications ; la langue régionale dans les Langues du Profil ; la version dans À propos.
 * Une section sans rangée rendable est masquée.
 */
public object SettingsHubCatalog {

    private fun nav(id: SettingsHubRowId) = SettingsHubRow(id)

    private fun destructive(id: SettingsHubRowId) =
        SettingsHubRow(id, destructive = true, haptic = SettingsHubHaptic.HEAVY)

    private fun section(id: SettingsHubSectionId, stratum: SettingsHubStratum, vararg rows: SettingsHubRow) =
        SettingsHubSection(id, stratum, rows.toList())

    private val all: List<SettingsHubSection> = listOf(
        section(
            SettingsHubSectionId.ACCOUNT, SettingsHubStratum.LIFE,
            nav(SettingsHubRowId.PRIVACY), nav(SettingsHubRowId.SECURITY), nav(SettingsHubRowId.BLOCKED_USERS),
        ),
        section(SettingsHubSectionId.NOTIFICATIONS, SettingsHubStratum.LIFE, nav(SettingsHubRowId.NOTIFICATIONS)),
        section(SettingsHubSectionId.AGENT, SettingsHubStratum.LIFE, nav(SettingsHubRowId.AGENT)),
        section(
            SettingsHubSectionId.APPEARANCE, SettingsHubStratum.LIFE,
            nav(SettingsHubRowId.THEME), nav(SettingsHubRowId.INTERFACE_LANGUAGE),
            nav(SettingsHubRowId.AUTO_TRANSLATION), nav(SettingsHubRowId.PACKS),
        ),
        section(SettingsHubSectionId.MESSAGES, SettingsHubStratum.LIFE, nav(SettingsHubRowId.SUGGESTED_REPLIES)),
        section(SettingsHubSectionId.VOICE, SettingsHubStratum.LIFE, nav(SettingsHubRowId.VOICE_PROFILE_CREATE)),
        section(
            SettingsHubSectionId.TRANSCRIPTION, SettingsHubStratum.LIFE,
            nav(SettingsHubRowId.TRANSCRIPTION_AUTO), nav(SettingsHubRowId.TRANSCRIPTION_ENGINE),
        ),
        section(SettingsHubSectionId.MEDIA, SettingsHubStratum.LIFE, nav(SettingsHubRowId.MEDIA_DOWNLOAD)),
        section(SettingsHubSectionId.INTERFACE_FEATURES, SettingsHubStratum.ANNEX, nav(SettingsHubRowId.INTERFACE_FEATURES)),
        section(
            SettingsHubSectionId.DATA, SettingsHubStratum.ANNEX,
            nav(SettingsHubRowId.STORAGE), nav(SettingsHubRowId.EXPORT_DATA),
        ),
        section(SettingsHubSectionId.HELP, SettingsHubStratum.ANNEX, nav(SettingsHubRowId.HELP_CENTER)),
        section(
            SettingsHubSectionId.ABOUT, SettingsHubStratum.ANNEX,
            nav(SettingsHubRowId.ABOUT_MEESHY), nav(SettingsHubRowId.TERMS), nav(SettingsHubRowId.PRIVACY_POLICY),
            nav(SettingsHubRowId.LICENSES), nav(SettingsHubRowId.DIAGNOSTICS),
        ),
        section(SettingsHubSectionId.SIGN_OUT, SettingsHubStratum.FOOTER, destructive(SettingsHubRowId.SIGN_OUT)),
        section(SettingsHubSectionId.DELETE_ACCOUNT, SettingsHubStratum.FOOTER, destructive(SettingsHubRowId.DELETE_ACCOUNT)),
    )

    /** Blocs dans l'ordre iOS, sans les rangées de [hidden] ; un bloc vidé disparaît. */
    public fun sections(hidden: Set<SettingsHubRowId> = emptySet()): List<SettingsHubSection> =
        all.mapNotNull { section ->
            val rows = section.rows.filterNot { it.id in hidden }
            if (rows.isEmpty()) null else section.copy(rows = rows)
        }

    /** Les blocs d'une strate, dans l'ordre de l'écran. */
    public fun sections(stratum: SettingsHubStratum, hidden: Set<SettingsHubRowId> = emptySet()): List<SettingsHubSection> =
        sections(hidden).filter { it.stratum == stratum }

    /**
     * L'état du pli après qu'un bloc a été désigné (invite de réglage) : il se déplie pour une annexe et ne se replie
     * jamais de lui-même. Sans cela, le défilement viserait un bloc qui n'est pas monté.
     */
    public fun annexUnfolded(current: Boolean, reaching: SettingsHubSectionId?): Boolean =
        current || all.any { it.id == reaching && it.stratum == SettingsHubStratum.ANNEX }
}
