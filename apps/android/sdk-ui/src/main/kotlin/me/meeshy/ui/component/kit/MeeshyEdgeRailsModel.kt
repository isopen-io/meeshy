package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.vector.ImageVector

/** Le glyphe d'une rangée : une icône, ou un court texte (« Aa »). Miroir de `MeeshyEdgeRailGlyph` (iOS). */
@Immutable
public sealed interface MeeshyEdgeRailGlyph {
    public data class Icon(val vector: ImageVector) : MeeshyEdgeRailGlyph

    public data class Text(val text: String) : MeeshyEdgeRailGlyph
}

/**
 * **Une rangée d'un rail** : une valeur, donc comparable. [label] est la phrase lue par le lecteur d'écran ; [title] le mot
 * court affiché en libellé (par défaut [label], et [label] doit le contenir). Miroir de `MeeshyEdgeRailItem` (iOS).
 *
 * `@Immutable` : un hôte qui reconstruit sa liste à chaque recomposition ne recompose pas un rail dont les valeurs sont égales.
 */
@Immutable
public data class MeeshyEdgeRailItem(
    val id: String,
    val label: String,
    val glyph: MeeshyEdgeRailGlyph,
    val title: String? = null,
    val isOn: Boolean = false,
    val role: MeeshyEdgeRailRole = MeeshyEdgeRailRole.Normal,
    val activation: MeeshyGlassButtonActivation = MeeshyGlassButtonActivation.None,
    val value: String? = null,
    val hint: String? = null,
    val showsCarriedDot: Boolean = false,
    val isEnabled: Boolean = true,
    val isDimmed: Boolean = false,
    val longPressLabel: String? = null,
) {
    init {
        require(label.isNotEmpty()) { "MeeshyEdgeRailItem : le nom accessible est obligatoire et non vide" }
    }

    /** Le mot affiché en libellé : [title], à défaut [label]. */
    public val displayTitle: String get() = title ?: label

    public val labelCoversTitle: Boolean
        get() = title == null || label.contains(title, ignoreCase = true)

    /** L'état que le disque DIT : celui de K02, ou « sélectionné » quand seul [isOn] parle. */
    public val effectiveActivation: MeeshyGlassButtonActivation
        get() = when {
            activation != MeeshyGlassButtonActivation.None -> activation
            isOn -> MeeshyGlassButtonActivation.Selected(true)
            else -> MeeshyGlassButtonActivation.None
        }

    public val isLit: Boolean get() = effectiveActivation.isOn

    public val discKind: MeeshyGlassButtonKind
        get() = when {
            isLit -> MeeshyGlassButtonKind.Active
            role == MeeshyEdgeRailRole.Destructive -> MeeshyGlassButtonKind.Destructive
            else -> MeeshyGlassButtonKind.Normal
        }

    public val accessibilityName: String get() = label

    public val accessibilityValue: String? get() = value

    /** La pastille « porte déjà » : jamais sans [value] pour la dire. */
    public val showsDot: Boolean get() = showsCarriedDot && value != null
}

/** Une rangée dont le glyphe est une icône : le nom `icon` des trois plateformes (`systemImage` sur iOS, `icon` sur le web). */
public fun MeeshyEdgeRailItem(
    id: String,
    label: String,
    icon: ImageVector,
    title: String? = null,
    isOn: Boolean = false,
    role: MeeshyEdgeRailRole = MeeshyEdgeRailRole.Normal,
    activation: MeeshyGlassButtonActivation = MeeshyGlassButtonActivation.None,
    value: String? = null,
    hint: String? = null,
    showsCarriedDot: Boolean = false,
    isEnabled: Boolean = true,
    isDimmed: Boolean = false,
    longPressLabel: String? = null,
): MeeshyEdgeRailItem = MeeshyEdgeRailItem(
    id = id, label = label, glyph = MeeshyEdgeRailGlyph.Icon(icon), title = title, isOn = isOn, role = role,
    activation = activation, value = value, hint = hint, showsCarriedDot = showsCarriedDot, isEnabled = isEnabled,
    isDimmed = isDimmed, longPressLabel = longPressLabel,
)

/** Une entrée d'un rail : une rangée, un filet, ou un emplacement que l'hôte remplit (Coller, une rangée à menu). */
@Immutable
public sealed interface MeeshyEdgeRailEntry {
    public data class Item(val item: MeeshyEdgeRailItem) : MeeshyEdgeRailEntry

    public data object Divider : MeeshyEdgeRailEntry

    public data class Custom(val id: String) : MeeshyEdgeRailEntry
}

/** Une entrée et son identité stable, pour la pile. */
@Immutable
internal data class MeeshyEdgeRailCell(val id: String, val entry: MeeshyEdgeRailEntry)

/**
 * **Le contenu d'un rail** : son nom accessible, son en-tête (affiché en libellé seulement), ses entrées et son pied
 * épinglé. Miroir de `MeeshyEdgeRailSpec` (iOS).
 */
@Immutable
public data class MeeshyEdgeRailSpec(
    val name: String,
    val entries: List<MeeshyEdgeRailEntry>,
    val header: String? = null,
    val foot: List<MeeshyEdgeRailItem> = emptyList(),
) {
    init {
        require(name.isNotEmpty()) { "MeeshyEdgeRailSpec : le nom accessible du groupe est obligatoire" }
    }

    /** Les entrées sans filet en tête, en queue ni doublé. */
    public val cleanedEntries: List<MeeshyEdgeRailEntry>
        get() {
            val result = mutableListOf<MeeshyEdgeRailEntry>()
            entries.forEach { entry ->
                val redundant = entry == MeeshyEdgeRailEntry.Divider && (result.isEmpty() || result.last() == MeeshyEdgeRailEntry.Divider)
                if (!redundant) result += entry
            }
            while (result.lastOrNull() == MeeshyEdgeRailEntry.Divider) result.removeAt(result.lastIndex)
            return result
        }

    public val buttonCount: Int get() = cleanedEntries.count { it != MeeshyEdgeRailEntry.Divider }

    public val dividerCount: Int get() = cleanedEntries.count { it == MeeshyEdgeRailEntry.Divider }

    /** Un rail sans bouton n'existe pas. */
    public val isRenderable: Boolean get() = buttonCount > 0

    public val hasFoot: Boolean get() = foot.isNotEmpty()

    /** Le rail tel qu'on le dessine : nettoyé, ou rien. */
    public val normalized: MeeshyEdgeRailSpec?
        get() = if (isRenderable) copy(entries = cleanedEntries) else null

    internal val cells: List<MeeshyEdgeRailCell>
        get() = cleanedEntries.mapIndexed { index, entry ->
            when (entry) {
                is MeeshyEdgeRailEntry.Item -> MeeshyEdgeRailCell(entry.item.id, entry)
                MeeshyEdgeRailEntry.Divider -> MeeshyEdgeRailCell("divider-$index", entry)
                is MeeshyEdgeRailEntry.Custom -> MeeshyEdgeRailCell(entry.id, entry)
            }
        }

    /** L'ordre de lecture : l'en-tête, les entrées de haut en bas, le pied. */
    public val readingOrder: List<String>
        get() = listOfNotNull(header?.let { HEADER_ID }) +
            cleanedEntries.mapNotNull { entry ->
                when (entry) {
                    is MeeshyEdgeRailEntry.Item -> entry.item.id
                    is MeeshyEdgeRailEntry.Custom -> entry.id
                    MeeshyEdgeRailEntry.Divider -> null
                }
            } + foot.map { it.id }

    public companion object {
        public const val HEADER_ID: String = "header"

        /**
         * Ce que l'hôte veut VU d'un rail court : rien quand il le range ([MeeshyEdgeRailsVisibility.Hidden]) ou quand le rail
         * n'a aucun bouton ; sinon le rail nettoyé.
         */
        public fun wanted(spec: MeeshyEdgeRailSpec?, visibility: MeeshyEdgeRailsVisibility): MeeshyEdgeRailSpec? =
            if (visibility == MeeshyEdgeRailsVisibility.Hidden) null else spec?.normalized
    }
}

/**
 * **La présence d'un rail court**, en valeurs : absent, entrant (monté, encore hors de sa place), présent, sortant (il
 * repart, garde sa dernière liste et répond au toucher). Le rail se démonte quand la sortie est jouée. Chaque transition
 * rend une nouvelle valeur. Miroir de `MeeshyEdgeRailsPresence` (iOS).
 */
@Immutable
public data class MeeshyEdgeRailsPresence<Content : Any>(
    val phase: Phase = Phase.Absent,
    val content: Content? = null,
) {
    public enum class Phase {
        Absent,
        Entering,
        Present,
        Leaving,
    }

    public val isMounted: Boolean get() = phase != Phase.Absent

    public val isAway: Boolean get() = phase != Phase.Present

    public val acceptsTouch: Boolean get() = isMounted

    /** L'hôte veut ce contenu (`null` : il veut le rail rangé). */
    public fun wants(wanted: Content?): MeeshyEdgeRailsPresence<Content> {
        if (wanted == null) {
            return if (phase == Phase.Entering || phase == Phase.Present) copy(phase = Phase.Leaving) else this
        }
        val next = when (phase) {
            Phase.Absent -> Phase.Entering
            Phase.Leaving -> Phase.Present
            Phase.Entering, Phase.Present -> phase
        }
        return MeeshyEdgeRailsPresence(phase = next, content = wanted)
    }

    /** Une image plus tard : le rail entrant va à sa place. */
    public fun settled(): MeeshyEdgeRailsPresence<Content> =
        if (phase == Phase.Entering) copy(phase = Phase.Present) else this

    /** La sortie est jouée : le rail se démonte. */
    public fun exited(): MeeshyEdgeRailsPresence<Content> =
        if (phase == Phase.Leaving) MeeshyEdgeRailsPresence() else this
}

/** L'impact d'un geste : léger au toucher, moyen à l'appui long. Miroir de `MeeshyEdgeRailsHaptic` (iOS). */
public enum class MeeshyEdgeRailsHaptic {
    Light,
    Medium,
}

/**
 * Ce qui se passe à un toucher ou à un appui long : désactivé, rien ; sinon UN impact (léger au toucher, moyen à l'appui
 * long), puis l'action. Une loi pure, testée sans écran. Miroir de `MeeshyEdgeRailsTrigger` (iOS).
 */
public object MeeshyEdgeRailsTrigger {
    public fun tap(isEnabled: Boolean, play: (MeeshyEdgeRailsHaptic) -> Unit, action: () -> Unit): Boolean =
        perform(isEnabled, MeeshyEdgeRailsHaptic.Light, play, action)

    public fun longPress(isEnabled: Boolean, play: (MeeshyEdgeRailsHaptic) -> Unit, action: () -> Unit): Boolean =
        perform(isEnabled, MeeshyEdgeRailsHaptic.Medium, play, action)

    private fun perform(
        isEnabled: Boolean,
        haptic: MeeshyEdgeRailsHaptic,
        play: (MeeshyEdgeRailsHaptic) -> Unit,
        action: () -> Unit,
    ): Boolean {
        if (!isEnabled) return false
        play(haptic)
        action()
        return true
    }
}
