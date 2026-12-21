package me.meeshy.sdk.model.composer

import me.meeshy.sdk.model.EphemeralChoice
import me.meeshy.sdk.model.EphemeralDuration
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.MessageEffectOption
import me.meeshy.sdk.model.MessageEffectSection
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.MessageEffectsEditor

/**
 * **La baguette : un menu d'effets à sous-menus** — miroir d'iOS `ComposerWandMenu` (planche du 2026-12-17, § E).
 *
 * Racine : Protection (Éphémère, Flou, Vue unique) se coche sur place ; Apparition › et En continu › ouvrent un
 * sous-menu avec un retour ; Tout effacer paraît dès qu'un effet est coché. La loi rend les rangées et, pour chaque
 * toucher, les gestes que l'hôte sait déjà faire ([Intent]) : la sélection reste celle de l'hôte, rien n'est dupliqué.
 */
public object ComposerWandMenu {
    /** Cocher Éphémère arme cette durée ; sa barre d'options la change (E3). */
    public val DEFAULT_EPHEMERAL: EphemeralChoice = EphemeralChoice.Duration(EphemeralDuration.FIFTEEN_SECONDS)

    public val PROTECTIONS: List<MessageEffectOption> = MessageEffectOption.inSection(MessageEffectSection.BEHAVIOR)
    public val APPEARANCES: List<MessageEffectOption> = MessageEffectOption.inSection(MessageEffectSection.ENTRY)
    public val CONTINUOUS: List<MessageEffectOption> = MessageEffectOption.inSection(MessageEffectSection.PERMANENT)

    /** Ce qu'une combinaison peut porter : les protections et les effets, jamais un réglage de la frappe. */
    public const val ARMABLE: Long =
        MessageEffectFlags.LIFECYCLE_MASK or MessageEffectFlags.APPEARANCE_MASK or MessageEffectFlags.PERSISTENT_MASK

    private const val EPHEMERAL_BITS: Long = MessageEffectFlags.EPHEMERAL or MessageEffectFlags.EPHEMERAL_AFTER_READ

    /** Ce que l'hôte offre : un effet qu'il ne sait pas envoyer n'est pas dans le menu (loi 8). */
    public data class Offer(
        val ephemeral: Boolean = true,
        val blur: Boolean = true,
        val viewOnce: Boolean = true,
        val appearance: Boolean = true,
        val continuous: Boolean = true,
    ) {
        public fun offers(option: MessageEffectOption): Boolean = when (option) {
            MessageEffectOption.EPHEMERAL -> ephemeral
            MessageEffectOption.BLURRED -> blur
            MessageEffectOption.VIEW_ONCE -> viewOnce
            else -> if (option.section == MessageEffectSection.ENTRY) appearance else continuous
        }

        public val offersAnything: Boolean get() = ephemeral || blur || viewOnce || appearance || continuous
    }

    public enum class Page { ROOT, APPEARANCE, CONTINUOUS }

    public sealed interface Row {
        public data class Header(val page: Page) : Row
        public data class Toggle(val option: MessageEffectOption, val checked: Boolean) : Row
        public data class Submenu(val page: Page, val armed: Int) : Row
        public data object Back : Row
        public data object ClearAll : Row
    }

    /** Ce que l'hôte fait d'un toucher : basculer un bit, armer ou désarmer l'éphémère, effacer ses effets. */
    public sealed interface Intent {
        public data class Toggle(val flag: Long) : Intent
        public data class Ephemeral(val choice: EphemeralChoice?) : Intent
        public data object ClearPanel : Intent
    }

    public fun isArmed(effects: MessageEffects, option: MessageEffectOption): Boolean = effects.has(option.flag)

    /** Le compte que la baguette affiche (E5) : l'éphémère compte pour un, quelle que soit sa forme. */
    public fun count(effects: MessageEffects): Int {
        val others = effects.flags and ARMABLE and EPHEMERAL_BITS.inv()
        return others.countOneBits() + if (effects.has(MessageEffectFlags.EPHEMERAL)) 1 else 0
    }

    public fun rows(page: Page, effects: MessageEffects, offer: Offer): List<Row> = when (page) {
        Page.ROOT -> rootRows(effects, offer)
        Page.APPEARANCE -> listOf(Row.Back) + toggles(APPEARANCES, effects, offer)
        Page.CONTINUOUS -> listOf(Row.Back) + toggles(CONTINUOUS, effects, offer)
    }

    private fun rootRows(effects: MessageEffects, offer: Offer): List<Row> {
        val protections = toggles(PROTECTIONS, effects, offer)
        val submenus = listOf(Page.APPEARANCE to APPEARANCES, Page.CONTINUOUS to CONTINUOUS).mapNotNull { (page, options) ->
            val offered = options.filter(offer::offers)
            if (offered.isEmpty()) null else Row.Submenu(page, armed = offered.count { isArmed(effects, it) })
        }
        val header = if (protections.isEmpty()) emptyList() else listOf(Row.Header(Page.ROOT))
        val clear = if (count(effects) == 0) emptyList() else listOf(Row.ClearAll)
        return header + protections + submenus + clear
    }

    private fun toggles(options: List<MessageEffectOption>, effects: MessageEffects, offer: Offer): List<Row> =
        options.filter(offer::offers).map { Row.Toggle(it, checked = isArmed(effects, it)) }

    /** Seul un effet à options a une barre d'options : l'éphémère, sa durée, tant que le menu est ouvert (E3). */
    public fun showsOptionsBar(menuOpen: Boolean, effects: MessageEffects): Boolean =
        menuOpen && effects.has(MessageEffectFlags.EPHEMERAL)

    /** La page qui suit un toucher ; `null` ferme le menu. */
    public fun nextPage(row: Row, page: Page): Page? = when (row) {
        is Row.Submenu -> row.page
        Row.Back -> Page.ROOT
        Row.ClearAll -> null
        is Row.Header, is Row.Toggle -> page
    }

    /** Les gestes d'un toucher. Flou et vue unique s'excluent, comme les bascules de la barre (`veilToggles`). */
    public fun intents(row: Row, effects: MessageEffects): List<Intent> = when (row) {
        is Row.Toggle -> toggling(row.option, effects)
        Row.ClearAll -> clearing(effects)
        is Row.Header, is Row.Submenu, Row.Back -> emptyList()
    }

    private fun toggling(option: MessageEffectOption, effects: MessageEffects): List<Intent> = when (option) {
        MessageEffectOption.EPHEMERAL ->
            listOf(Intent.Ephemeral(if (isArmed(effects, option)) null else DEFAULT_EPHEMERAL))
        MessageEffectOption.BLURRED ->
            ComposerToolbarLaw.veilToggles(effects.flags, ComposerProtection.BLURRED).map(Intent::Toggle)
        MessageEffectOption.VIEW_ONCE ->
            ComposerToolbarLaw.veilToggles(effects.flags, ComposerProtection.VIEW_ONCE).map(Intent::Toggle)
        else -> listOf(Intent.Toggle(option.flag))
    }

    private fun clearing(effects: MessageEffects): List<Intent> = listOfNotNull(
        Intent.Toggle(MessageEffectFlags.BLURRED).takeIf { effects.has(MessageEffectFlags.BLURRED) },
        Intent.Toggle(MessageEffectFlags.VIEW_ONCE).takeIf { effects.has(MessageEffectFlags.VIEW_ONCE) },
        Intent.Ephemeral(null).takeIf { effects.has(MessageEffectFlags.EPHEMERAL) },
        Intent.ClearPanel.takeIf { MessageEffectsEditor.hasPanelEffect(effects) },
    )
}
