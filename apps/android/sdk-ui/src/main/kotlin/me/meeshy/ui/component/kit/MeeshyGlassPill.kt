package me.meeshy.ui.component.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ProvidedValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyMediaChromeColors

/**
 * **La pilule de verre du bas** (K10) : UN bloc de verre qui porte une rangée d'emplacements, grandit vers le haut quand
 * on lui confie un [above], et se retire par son bord quand l'hôte le demande. Atome opaque, par pureté du SDK :
 * l'appelant fournit les boutons, l'action principale et le dessus ; la pilule ne connaît ni composer, ni appel, ni
 * singleton nommé Meeshy.
 *
 * - [buttons] : la rangée, du début à la fin ; elle reçoit la taille que la loi d'ajustement a retenue (48, 44, 40, puis
 *   40 qui défile) et la remet à ses boutons K02. Chaque enfant émis est un bouton de la rangée.
 * - [primary] : l'action principale, toujours en dernier, jamais dans le défilement.
 * - [above] : ce qui vit au-dessus de la rangée DANS le même verre (K11). Absent, la pilule est celle du repos : serrée,
 *   `regular` ; présent, elle passe au plafond [expandedMaxWidth] et le verre en `dense`.
 * - [presence] : montrée, resserrée autour de son dessus ([MeeshyGlassPillPresence.WithoutRow]), ou rangée par son bord.
 *   Un toucher reçu pendant le retrait appelle [onRevive], sans prendre le toucher.
 * - [layout] : serrée sur son contenu ([MeeshyGlassPillLayout.Hug]) ou répartie sous un plafond ([MeeshyGlassPillLayout.Spread]).
 *
 * Elle ne porte aucun geste, ne joue aucune haptique, n'observe aucun magasin et ne lit pas le ton de l'hôte : seule la
 * surface de K01 le lit. Le verre est demandé UNE fois, pour la pilule et tout ce qu'elle porte ; les boutons posés dedans
 * sont emboîtés par K01 (jamais de verre sur du verre). Sans bouton, sans action principale ni dessus, elle ne rend rien :
 * jamais une bande vide ; une rangée qui se mesure vide (aucun élément émis) ne porte ni nom, ni débord, ni toucher.
 *
 * Le verre suit la taille de son contenu par un morphisme de 250 ms (200 ms, sans ressort, sous « réduire les animations »),
 * ancré en bas, le contenu rogné à sa forme ; la première mesure ne joue rien. La pilule déborde de 8 dp, invisibles : un
 * toucher à moins de 8 de son bord reste à elle et ne traverse pas vers la scène (#8735). Pendant iOS : `MeeshyGlassPill`.
 */
@Composable
public fun MeeshyGlassPill(
    label: String,
    modifier: Modifier = Modifier,
    presence: MeeshyGlassPillPresence = MeeshyGlassPillPresence.Shown,
    layout: MeeshyGlassPillLayout = MeeshyGlassPillLayout.Hug,
    tone: MeeshyGlassTone? = null,
    showsDivider: Boolean = false,
    expandedMaxWidth: Dp = MeeshyGlassPillRecipe.EXPANDED_MAX_WIDTH.dp,
    onRevive: (() -> Unit)? = null,
    primary: (@Composable () -> Unit)? = null,
    above: (@Composable () -> Unit)? = null,
    buttons: (@Composable (MeeshyGlassButtonSize) -> Unit)? = null,
) {
    require(label.isNotEmpty()) { "MeeshyGlassPill : le nom du groupe est obligatoire et non vide" }
    if (buttons == null && primary == null && above == null) return
    val hasAbove = above != null
    val showsRow = presence.showsRow && (buttons != null || primary != null)
    val overflow = MeeshyGlassPillRecipe.OVERFLOW.dp
    val rowIsEmpty = remember { mutableStateOf(false) }
    val reportsRowEmpty = remember<(Boolean) -> Unit> { { empty -> if (rowIsEmpty.value != empty) rowIsEmpty.value = empty } }
    val carries = MeeshyGlassPillRecipe.carriesGlass(
        hasButtons = buttons != null,
        hasPrimary = primary != null,
        hasAbove = hasAbove,
        showsRow = presence.showsRow,
        rowMeasuresEmpty = rowIsEmpty.value,
    )

    MeeshyGlassPillStow(presence = presence, onRevive = onRevive, modifier = modifier) {
        Box(
            if (carries) {
                Modifier
                    .semantics {
                        contentDescription = label
                        isTraversalGroup = true
                    }
                    .pointerInput(Unit) { }
                    .padding(overflow)
            } else {
                Modifier.clearAndSetSemantics { }
            },
        ) {
            CompositionLocalProvider(*tonePosed(tone)) {
                MeeshyGlass(
                    shape = PillShape,
                    density = if (hasAbove) MeeshyGlassDensity.Dense else MeeshyGlassDensity.Regular,
                ) {
                    MeeshyGlassPillBody(
                        layout = layout,
                        hasAbove = hasAbove,
                        expandedMaxWidth = expandedMaxWidth,
                        showsDivider = showsDivider && hasAbove && showsRow,
                        showsRow = showsRow,
                        primary = primary,
                        above = above,
                        buttons = buttons,
                        onRowMeasuresEmpty = reportsRowEmpty,
                    )
                }
            }
        }
    }
}

/**
 * Le ton de l'hôte, quand il en donne un. Le même appel de `CompositionLocalProvider` pour les deux cas, donc la structure
 * du contenu ne change jamais : poser un ton ne détruit ni la rangée, ni son élection, ni le morphisme.
 */
private fun tonePosed(tone: MeeshyGlassTone?): Array<ProvidedValue<*>> =
    if (tone == null) emptyArray() else arrayOf<ProvidedValue<*>>(LocalMeeshyGlassTone provides tone)

private val PillShape = RoundedCornerShape(MeeshyGlassPillRecipe.RADIUS.dp)

/**
 * Le contenu du verre : le dessus, le filet, la rangée. Sa taille suit son contenu par un morphisme ancré en bas ; le
 * verre est le parent et se rogne sur lui. La largeur est celle de la loi ([MeeshyGlassPillRecipe.width]) : avec un dessus
 * au plafond de 560, répartie à son plafond, serrée au contenu — toujours sous la place que l'hôte offre.
 */
@Composable
private fun MeeshyGlassPillBody(
    layout: MeeshyGlassPillLayout,
    hasAbove: Boolean,
    expandedMaxWidth: Dp,
    showsDivider: Boolean,
    showsRow: Boolean,
    primary: (@Composable () -> Unit)?,
    above: (@Composable () -> Unit)?,
    buttons: (@Composable (MeeshyGlassButtonSize) -> Unit)?,
    onRowMeasuresEmpty: (Boolean) -> Unit,
) {
    val reduceMotion = LocalReduceMotion.current
    val capped = when {
        hasAbove -> Modifier.widthIn(max = expandedMaxWidth).fillMaxWidth()
        layout is MeeshyGlassPillLayout.Spread -> Modifier.widthIn(max = layout.maxWidth).fillMaxWidth()
        else -> Modifier
    }
    MeeshyGlassPillMorphing(millis = MeeshyGlassPillRecipe.sizeMillis(reduceMotion), rowShown = showsRow) {
        Column(modifier = capped) {
            above?.invoke()
            if (showsDivider) PillDivider()
            if (showsRow) {
                MeeshyGlassPillRow(
                    buttons = buttons,
                    primary = primary,
                    spreads = layout.isSpread,
                    onMeasuresEmpty = onRowMeasuresEmpty,
                    modifier = if (hasAbove || layout.isSpread) Modifier.fillMaxWidth() else Modifier,
                )
            }
        }
    }
}

/** Le filet entre le dessus et la rangée : blanc à 14 %, retiré de 16 de chaque côté, sans information. */
@Composable
private fun PillDivider() {
    Box(
        Modifier
            .padding(horizontal = MeeshyGlassPillRecipe.dividerInset.dp)
            .fillMaxWidth()
            .height(MeeshyGlassPillRecipe.DIVIDER_HEIGHT.dp)
            .background(MeeshyMediaChromeColors.OnMedia.copy(alpha = MeeshyGlassPillRecipe.DIVIDER_OPACITY))
            .clearAndSetSemantics { },
    )
}
