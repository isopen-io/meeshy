package me.meeshy.ui.component.kit

import androidx.compose.runtime.Immutable
import kotlin.math.roundToInt

/**
 * **Les lois du dock** (K17), pures et testées sans écran : ce qui est monté (loi 13), « clavier OU panneau, jamais les
 * deux », la hauteur du clavier retenue pour que le panneau prenne exactement sa place, la réserve publiée à l'hôte.
 * Miroir de `MeeshyKeyboardDockRule` (iOS), mêmes vecteurs de parité. Les longueurs sont en dp.
 */
public object MeeshyKeyboardDockRule {

    // region Loi 13

    @Immutable
    public data class Resolution(
        val input: MeeshyKeyboardDockInput,
        val showsBar: Boolean,
        val showsKeyboard: Boolean,
        val showsPanel: Boolean,
        val showsBand: Boolean,
        val bandGap: Float,
        val receivesTouches: Boolean,
        val attachesToField: Boolean,
    )

    /**
     * Inactif : ni barre, ni bande, ni panneau, aucun toucher, rien d'accroché au champ. Actif : jamais le clavier ET un
     * panneau ; un panneau dont l'outil a disparu, n'ouvre rien ou est désactivé rend le clavier ; ni bande ni écart sans
     * `above`.
     */
    public fun resolve(
        isActive: Boolean,
        input: MeeshyKeyboardDockInput,
        items: List<MeeshyKeyboardDockItem>,
        hasAbove: Boolean,
    ): Resolution {
        if (!isActive) {
            return Resolution(
                input = MeeshyKeyboardDockInput.Keyboard, showsBar = false, showsKeyboard = false, showsPanel = false,
                showsBand = false, bandGap = 0f, receivesTouches = false, attachesToField = false,
            )
        }
        val elected = electedInput(input, items)
        val isPanel = elected != MeeshyKeyboardDockInput.Keyboard
        return Resolution(
            input = elected, showsBar = true, showsKeyboard = !isPanel, showsPanel = isPanel, showsBand = hasAbove,
            bandGap = if (hasAbove) MeeshyKeyboardDockRecipe.aboveGap else 0f, receivesTouches = true, attachesToField = true,
        )
    }

    private fun electedInput(input: MeeshyKeyboardDockInput, items: List<MeeshyKeyboardDockItem>): MeeshyKeyboardDockInput {
        val id = input.panelId ?: return MeeshyKeyboardDockInput.Keyboard
        val item = items.firstOrNull { it.id == id } ?: return MeeshyKeyboardDockInput.Keyboard
        return if (item.opensPanel && item.isEnabled) input else MeeshyKeyboardDockInput.Keyboard
    }

    public fun visibleItems(items: List<MeeshyKeyboardDockItem>): List<MeeshyKeyboardDockItem> =
        items.take(MeeshyKeyboardDockRecipe.MAX_ITEMS)

    // endregion

    // region Les gestes

    /**
     * Toucher un outil à panneau l'ouvre, passe d'un outil à l'autre, ou referme le panneau de cet outil. Une action simple,
     * ou un outil désactivé, ne change pas l'entrée.
     */
    public fun tapped(item: MeeshyKeyboardDockItem, input: MeeshyKeyboardDockInput): MeeshyKeyboardDockInput {
        if (!item.opensPanel || !item.isEnabled) return input
        return if (input == MeeshyKeyboardDockInput.Panel(item.id)) MeeshyKeyboardDockInput.Keyboard else MeeshyKeyboardDockInput.Panel(item.id)
    }

    /** Toucher le champ, ou le clavier qui remonte de lui-même, rend le clavier. */
    @Suppress("UNUSED_PARAMETER")
    public fun fieldTouched(input: MeeshyKeyboardDockInput): MeeshyKeyboardDockInput = MeeshyKeyboardDockInput.Keyboard

    /** Échap et retour : un panneau ouvert rend le clavier ; sinon la touche va à l'hôte (`null`). */
    public fun escaped(input: MeeshyKeyboardDockInput): MeeshyKeyboardDockInput? =
        if (input == MeeshyKeyboardDockInput.Keyboard) null else MeeshyKeyboardDockInput.Keyboard

    /** Le rangement du clavier par le système ne se dit que clavier levé : jamais à l'ouverture d'un panneau. */
    public fun reportsDismissal(input: MeeshyKeyboardDockInput): Boolean = input == MeeshyKeyboardDockInput.Keyboard

    /**
     * Un toucher d'outil : l'hôte entend l'outil actif UNE fois ; l'entrée élue ne part que pour un outil à panneau. Un
     * outil désactivé n'entend rien.
     */
    public fun activate(
        item: MeeshyKeyboardDockItem,
        input: MeeshyKeyboardDockInput,
        onItem: (String) -> Unit,
        onInputChange: (MeeshyKeyboardDockInput) -> Unit,
    ) {
        if (!item.isEnabled) return
        onItem(item.id)
        if (!item.opensPanel) return
        onInputChange(tapped(item, input))
    }

    // endregion

    // region Accessibilité

    /** L'ouverture d'un panneau annonce son nom ; le retour au clavier ne dit rien. */
    public fun announcement(input: MeeshyKeyboardDockInput, items: List<MeeshyKeyboardDockItem>): String? {
        val id = input.panelId ?: return null
        return items.firstOrNull { it.id == id }?.label
    }

    /** Un outil à panneau est annoncé développé ou réduit ; une action simple ne l'est pas. */
    public fun activation(item: MeeshyKeyboardDockItem, openItem: String?): MeeshyGlassButtonActivation =
        if (item.opensPanel) MeeshyGlassButtonActivation.Expanded(item.id == openItem) else MeeshyGlassButtonActivation.None

    // endregion

    // region Le clavier

    /**
     * **La hauteur du clavier, sans la barre**, retenue pour que le panneau prenne exactement sa place. Seul un clavier
     * d'au moins 160 se retient, jamais le panneau lui-même ([input] n'est plus le clavier).
     */
    public fun retainedKeyboardHeight(
        previous: Float,
        overlap: Float,
        accessoryHeight: Float,
        input: MeeshyKeyboardDockInput,
    ): Float {
        if (input != MeeshyKeyboardDockInput.Keyboard) return previous
        val keyboard = overlap - accessoryHeight
        return if (keyboard >= MeeshyKeyboardDockRecipe.MINIMUM_KEYBOARD_HEIGHT) keyboard else previous
    }

    /**
     * La hauteur retenue, lue sur le clavier du système : seulement une fois POSÉ ([ime] a rejoint [target]), jamais en
     * route, pour que le panneau ne prenne pas la hauteur d'un clavier à mi-course.
     */
    public fun retainedWhenSettled(previous: Float, ime: Float, target: Float, input: MeeshyKeyboardDockInput): Float =
        if (ime == target) retainedKeyboardHeight(previous, ime, 0f, input) else previous

    /** Le repli quand aucun clavier n'a été mesuré : 291, borné à 45 % de la fenêtre. */
    public fun fallbackHeight(windowHeight: Float?): Float {
        if (windowHeight == null || !(windowHeight > 0f)) return MeeshyKeyboardDockRecipe.FALLBACK_KEYBOARD_HEIGHT
        return minOf(MeeshyKeyboardDockRecipe.FALLBACK_KEYBOARD_HEIGHT, MeeshyKeyboardDockRecipe.FALLBACK_SHARE * windowHeight)
    }

    public fun panelHeight(retained: Float, windowHeight: Float?): Float =
        if (retained >= MeeshyKeyboardDockRecipe.MINIMUM_KEYBOARD_HEIGHT) retained else fallbackHeight(windowHeight)

    /** La réserve que l'hôte lit : le recouvrement et l'écart de scène ; 0 quand rien ne recouvre. */
    public fun reserve(overlap: Float): Float = if (overlap > 0f) overlap + MeeshyKeyboardDockRecipe.sceneGap else 0f

    public fun place(overlap: Float, retained: Float, durationMs: Int, isFloating: Boolean = false): MeeshyKeyboardDockPlace =
        MeeshyKeyboardDockPlace(reserve = reserve(overlap), keyboard = retained, durationMs = durationMs, isFloating = isFloating)

    /** La durée du mouvement annoncée par le système, 250 ms à défaut. */
    public fun durationMs(seconds: Double?): Int {
        if (seconds == null || !(seconds > 0.0)) return MeeshyKeyboardDockRecipe.FALLBACK_KEYBOARD_DURATION_MILLIS
        return (seconds * 1000).roundToInt()
    }

    // endregion

    // region La place, sur Android

    /**
     * **Ce que le dock laisse au clavier sous la barre**, image par image. Le panneau prend la hauteur du clavier retenue.
     * Le clavier est ce que le système en montre ; mais en revenant d'un panneau il garde la hauteur retenue tant qu'il
     * remonte ([heldByPanel]) : la barre ne saute pas à la bascule.
     */
    public fun keyboardSpace(
        input: MeeshyKeyboardDockInput,
        ime: Float,
        retained: Float,
        heldByPanel: Boolean,
        windowHeight: Float?,
    ): Float = when {
        input != MeeshyKeyboardDockInput.Keyboard -> panelHeight(retained, windowHeight)
        heldByPanel -> maxOf(ime, retained)
        else -> ime
    }

    /**
     * La tenue de la hauteur d'un panneau qu'on quitte : acquise dès qu'un panneau est ouvert, rendue quand le clavier a
     * fini de remonter.
     */
    public fun holdsAfterPanel(held: Boolean, input: MeeshyKeyboardDockInput, ime: Float, target: Float): Boolean = when {
        input != MeeshyKeyboardDockInput.Keyboard -> true
        held && target > 0f && ime >= target -> false
        else -> held
    }

    /**
     * Le recouvrement du dock, de son bord haut au bas de l'hôte : le bas de la barre ([dockBottom]) et le bloc (bande et
     * barre). Sans clavier logiciel (clavier matériel, clavier rangé pendant que l'hôte écrit encore), la barre reste posée
     * au bas de l'hôte et le recouvrement la couvre : la scène finit au-dessus d'elle, comme l'accessoire d'iOS sur un
     * clavier matériel. 0 seulement quand rien n'est mesuré.
     */
    public fun overlap(space: Float, blockHeight: Float, safeBottom: Float = 0f): Float =
        if (blockHeight > 0f) dockBottom(space, safeBottom) + blockHeight else 0f

    /** Le bas de la barre, à partir du bas de l'hôte : sur le clavier ou le panneau, ou posée au bas sans clavier. */
    public fun dockBottom(space: Float, safeBottom: Float): Float =
        if (space > 0f) space + MeeshyKeyboardDockRecipe.keyboardGap else MeeshyKeyboardDockRecipe.bottomWithoutKeyboard(safeBottom)

    // endregion
}

/**
 * **L'ajustement de « OK »** (K17) : la capsule grandit sur une ligne avec son titre, puis passe en coche quand la rangée
 * ne tient plus. Son nom reste dit. Même arithmétique que le rendu. Miroir de `MeeshyKeyboardBarFit` (iOS).
 */
public object MeeshyKeyboardBarFit {

    public enum class Display {
        Title,
        Check,
    }

    public fun confirmWidth(titleWidth: Float): Float =
        maxOf(MeeshyKeyboardDockRecipe.confirmHeight, titleWidth + 2 * MeeshyKeyboardDockRecipe.confirmMargin)

    public fun requiredWidth(itemCount: Int, titleWidth: Float): Float {
        val count = maxOf(0, minOf(itemCount, MeeshyKeyboardDockRecipe.MAX_ITEMS))
        return 2 * MeeshyKeyboardDockRecipe.barPadding + count * MeeshyKeyboardDockRecipe.toolDiameter + confirmWidth(titleWidth)
    }

    public fun display(availableWidth: Float, itemCount: Int, titleWidth: Float): Display =
        if (requiredWidth(itemCount, titleWidth) <= availableWidth) Display.Title else Display.Check
}
