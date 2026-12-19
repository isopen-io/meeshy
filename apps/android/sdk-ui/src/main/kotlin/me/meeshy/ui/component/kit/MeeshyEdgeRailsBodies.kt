package me.meeshy.ui.component.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyPalette

/** Ce que l'hôte remplit : un emplacement `custom` reçoit son identité et la présentation du rail qui le porte. */
internal typealias EdgeRailCustom = @Composable (id: String, presentation: MeeshyEdgeRailsPresentation) -> Unit

/** Les impacts du site unique (`MeeshyHaptics`) : léger au toucher, moyen à l'appui long, jamais ceux du disque. */
@Composable
internal fun rememberEdgeRailPlayer(): (MeeshyEdgeRailsHaptic) -> Unit {
    val haptics = rememberMeeshyHaptics()
    return remember(haptics) {
        { haptic ->
            when (haptic) {
                MeeshyEdgeRailsHaptic.Light -> haptics.light()
                MeeshyEdgeRailsHaptic.Medium -> haptics.medium()
            }
        }
    }
}

/**
 * Le groupe de parcours d'un rail, nommé par `name` ; rendu muet (ni lu, ni focalisable, nom compris) quand l'hôte l'a rangé ou
 * grisé.
 */
internal fun Modifier.railGroup(name: String, isSilent: Boolean): Modifier =
    if (isSilent) {
        clearAndSetSemantics { }.focusProperties { canFocus = false }
    } else {
        semantics {
            contentDescription = name
            isTraversalGroup = true
        }
    }

/**
 * Un emplacement `custom` d'un rail inerte (grisé, ou rangé en libellé) : son contenu appartient à l'hôte (Coller, une rangée à
 * menu) et porterait ses propres gestes ; le rail les coupe, comme `allowsHitTesting(false)` d'iOS coupe tout le rail. Le
 * toucher est consommé avant d'atteindre l'emplacement (aucune action, aucun menu), et l'emplacement n'est ni lu ni focalisé.
 */
internal fun Modifier.inertSlot(isInert: Boolean): Modifier =
    if (!isInert) {
        this
    } else {
        this
            .clearAndSetSemantics { }
            .focusProperties { canFocus = false }
            .pointerInput(Unit) {
                awaitPointerEventScope {
                    while (true) {
                        awaitPointerEvent(PointerEventPass.Initial).changes.forEach { it.consume() }
                    }
                }
            }
    }

// region Le rail court

/**
 * La capsule de verre d'un rail court : ses disques de 44 dp se posent dans UN verre (celui de K01, les disques dedans n'en
 * dessinent pas de second) ; trop haute (paysage, écran court), elle défile et ses bords cachés s'effacent, le fondu étant un
 * masque sur ce qui défile, jamais sur le verre. Aussi courte que ses boutons : elle ne s'étire jamais.
 */
@Composable
internal fun EdgeRailCompactBody(
    spec: MeeshyEdgeRailSpec,
    tone: MeeshyGlassTone?,
    servesTouch: Boolean,
    onAction: (String) -> Unit,
    onLongPress: ((String) -> Unit)?,
    custom: EdgeRailCustom?,
    modifier: Modifier = Modifier,
    isSilent: Boolean = false,
) {
    val scroll = rememberScrollState()
    val cells = remember(spec) { spec.cells }
    MeeshyGlass(
        modifier = modifier.railGroup(spec.name, isSilent),
        shape = CircleShape,
        tone = tone ?: LocalMeeshyGlassTone.current,
    ) {
        Column(
            modifier = Modifier
                .fadingVerticalEdges(scroll)
                .verticalScroll(scroll)
                .padding(MeeshyEdgeRailsRecipe.COMPACT_PADDING.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MeeshyEdgeRailsRecipe.compactSpacing.dp),
        ) {
            cells.forEach { cell ->
                key(cell.id) {
                    EdgeRailCompactCell(
                        entry = cell.entry, tone = tone, servesTouch = servesTouch,
                        onAction = onAction, onLongPress = onLongPress, custom = custom,
                    )
                }
            }
        }
    }
}

@Composable
private fun EdgeRailCompactCell(
    entry: MeeshyEdgeRailEntry,
    tone: MeeshyGlassTone?,
    servesTouch: Boolean,
    onAction: (String) -> Unit,
    onLongPress: ((String) -> Unit)?,
    custom: EdgeRailCustom?,
) {
    when (entry) {
        is MeeshyEdgeRailEntry.Item -> EdgeRailDisc(
            item = entry.item, tone = tone, isSoft = false, servesTouch = servesTouch,
            onAction = onAction, onLongPress = onLongPress,
        )
        MeeshyEdgeRailEntry.Divider -> Box(
            Modifier
                .width((MeeshyEdgeRailsRecipe.discSide - 2 * MeeshyEdgeRailsRecipe.dividerInset).dp)
                .height(MeeshyEdgeRailsRecipe.DIVIDER_HEIGHT.dp)
                .background(MeeshyMediaChromeColors.OnMedia.copy(alpha = MeeshyEdgeRailsRecipe.COMPACT_DIVIDER_OPACITY))
                .clearAndSetSemantics { },
        )
        is MeeshyEdgeRailEntry.Custom -> Box(
            Modifier.size(MeeshyEdgeRailsRecipe.discSide.dp).inertSlot(isInert = !servesTouch),
            contentAlignment = Alignment.Center,
        ) { custom?.invoke(entry.id, MeeshyEdgeRailsPresentation.Compact) }
    }
}

/**
 * Un disque de K02 pour une rangée (doux, dans le pied d'un rail libellé) : son nom, sa valeur, son état et son appui long
 * viennent de la rangée ; l'impact est celui du site unique (léger au toucher, moyen à l'appui long), jamais celui du
 * disque. [servesTouch] faux : le disque est dessiné mais inerte, ni lu ni focalisable, et laisse passer le toucher.
 */
@Composable
internal fun EdgeRailDisc(
    item: MeeshyEdgeRailItem,
    tone: MeeshyGlassTone?,
    isSoft: Boolean,
    servesTouch: Boolean,
    onAction: (String) -> Unit,
    onLongPress: ((String) -> Unit)?,
) {
    val kind = if (isSoft && !item.isLit) MeeshyGlassButtonKind.Soft else item.discKind
    val play = rememberEdgeRailPlayer()
    val id = item.id
    val isEnabled = item.isEnabled
    val dimmed = if (item.isDimmed) Modifier.alpha(MeeshyEdgeRailsRecipe.ITEM_DIMMED_OPACITY) else Modifier
    val dot: (@Composable BoxScope.() -> Unit)? = if (item.showsDot) {
        {
            Box(
                Modifier
                    .padding(MeeshyEdgeRailsRecipe.CARRIED_DOT_INSET.dp)
                    .size(MeeshyEdgeRailsRecipe.CARRIED_DOT_SIDE.dp)
                    .background(MeeshyPalette.Indigo500, CircleShape),
            )
        }
    } else {
        null
    }
    val glyph: @Composable (Dp) -> Unit = { size -> EdgeRailGlyphContent(item.glyph, size) }
    if (servesTouch) {
        MeeshyGlassButton(
            label = item.label,
            onClick = { MeeshyEdgeRailsTrigger.tap(isEnabled, play) { onAction(id) } },
            modifier = dimmed,
            hint = item.hint,
            value = item.value,
            kind = kind,
            activation = item.effectiveActivation,
            tone = tone,
            enabled = isEnabled,
            haptic = MeeshyGlassButtonHaptic.None,
            onLongPress = if (item.longPressLabel != null && onLongPress != null) {
                { MeeshyEdgeRailsTrigger.longPress(isEnabled, play) { onLongPress(id) } }
            } else {
                null
            },
            longPressLabel = item.longPressLabel,
            badge = dot,
            glyph = glyph,
        )
    } else {
        MeeshyGlassButtonFace(
            modifier = dimmed.clearAndSetSemantics { },
            kind = kind,
            tone = tone,
            enabled = isEnabled,
            badge = dot,
            glyph = glyph,
        )
    }
}

// endregion

// region Le rail libellé

/**
 * Le rail libellé : un en-tête, des rangées glyphe + mot, un pied épinglé. Court et centré, il défile s'il déborde ; le pied
 * ne défile jamais. Un verre pour tout le rail ; les rangées n'en dessinent pas.
 */
@Composable
internal fun EdgeRailLabeledBody(
    spec: MeeshyEdgeRailSpec,
    width: MeeshyEdgeRailWidth,
    tone: MeeshyGlassTone?,
    servesTouch: Boolean,
    onAction: (String) -> Unit,
    onLongPress: ((String) -> Unit)?,
    custom: EdgeRailCustom?,
    modifier: Modifier = Modifier,
    isSilent: Boolean = false,
) {
    val scroll = rememberScrollState()
    val cells = remember(spec) { spec.cells }
    MeeshyGlass(
        modifier = modifier
            .width(width.dp.dp)
            .railGroup(spec.name, isSilent),
        shape = RoundedCornerShape(MeeshyEdgeRailsRecipe.LABELED_RADIUS.dp),
        tone = tone ?: LocalMeeshyGlassTone.current,
    ) {
        Column(
            modifier = Modifier.padding(MeeshyEdgeRailsRecipe.padding(width).dp),
            verticalArrangement = Arrangement.spacedBy(MeeshyEdgeRailsRecipe.rowSpacing.dp),
        ) {
            spec.header?.let { EdgeRailHeader(it) }
            Column(
                modifier = Modifier
                    .weight(1f, fill = false)
                    .fadingVerticalEdges(scroll)
                    .verticalScroll(scroll),
                verticalArrangement = Arrangement.spacedBy(MeeshyEdgeRailsRecipe.rowSpacing.dp),
            ) {
                cells.forEach { cell ->
                    key(cell.id) {
                        EdgeRailLabeledCell(
                            entry = cell.entry, width = width, tone = tone, servesTouch = servesTouch,
                            onAction = onAction, onLongPress = onLongPress, custom = custom,
                        )
                    }
                }
            }
            if (spec.hasFoot) EdgeRailFoot(spec.foot, tone, servesTouch, onAction, onLongPress)
        }
    }
}

/**
 * L'en-tête : les capitales sont un STYLE, jamais le texte lu. Le lecteur d'écran dit l'en-tête dans sa casse (« Sélection »,
 * un titre), comme `textCase(.uppercase)` d'iOS ; seul le dessin passe en capitales.
 */
@Composable
private fun EdgeRailHeader(header: String) {
    Box(
        Modifier.clearAndSetSemantics {
            contentDescription = header
            heading()
        },
    ) {
        Text(
            text = header.uppercase(),
            color = MeeshyMediaChromeColors.OnMedia.copy(alpha = MeeshyEdgeRailsRecipe.HEADER_OPACITY),
            fontSize = MeeshyEdgeRailsRecipe.headerSize.sp,
            fontWeight = FontWeight.ExtraBold,
            letterSpacing = (MeeshyEdgeRailsRecipe.headerSize * MeeshyEdgeRailsRecipe.HEADER_TRACKING_EM).sp,
            modifier = Modifier.padding(
                top = MeeshyEdgeRailsRecipe.headerTop.dp,
                start = MeeshyEdgeRailsRecipe.headerLeading.dp,
                bottom = MeeshyEdgeRailsRecipe.headerBottom.dp,
            ),
        )
    }
}

@Composable
private fun EdgeRailLabeledCell(
    entry: MeeshyEdgeRailEntry,
    width: MeeshyEdgeRailWidth,
    tone: MeeshyGlassTone?,
    servesTouch: Boolean,
    onAction: (String) -> Unit,
    onLongPress: ((String) -> Unit)?,
    custom: EdgeRailCustom?,
) {
    when (entry) {
        is MeeshyEdgeRailEntry.Item -> EdgeRailLabeledRow(
            item = entry.item, width = width, servesTouch = servesTouch, onAction = onAction, onLongPress = onLongPress,
        )
        MeeshyEdgeRailEntry.Divider -> EdgeRailHairline(MeeshyEdgeRailsRecipe.LABELED_DIVIDER_OPACITY)
        is MeeshyEdgeRailEntry.Custom -> Box(
            Modifier
                .fillMaxWidth()
                .heightIn(min = MeeshyEdgeRailsRecipe.rowHeight.dp)
                .inertSlot(isInert = !servesTouch),
            contentAlignment = Alignment.CenterStart,
        ) { custom?.invoke(entry.id, MeeshyEdgeRailsPresentation.Labeled(width)) }
    }
}

/** Le pied épinglé : un filet, puis ses boutons doux écartés de 6. Il ne défile jamais. */
@Composable
private fun EdgeRailFoot(
    foot: List<MeeshyEdgeRailItem>,
    tone: MeeshyGlassTone?,
    servesTouch: Boolean,
    onAction: (String) -> Unit,
    onLongPress: ((String) -> Unit)?,
) {
    Column(
        modifier = Modifier.padding(top = (MeeshyEdgeRailsRecipe.footMargin - MeeshyEdgeRailsRecipe.rowSpacing).dp),
        verticalArrangement = Arrangement.spacedBy(MeeshyEdgeRailsRecipe.footInset.dp),
    ) {
        EdgeRailHairline(MeeshyEdgeRailsRecipe.LABELED_DIVIDER_OPACITY)
        Row(horizontalArrangement = Arrangement.spacedBy(MeeshyEdgeRailsRecipe.footSpacing.dp)) {
            foot.forEach { item ->
                key(item.id) {
                    EdgeRailDisc(
                        item = item, tone = tone, isSoft = true, servesTouch = servesTouch,
                        onAction = onAction, onLongPress = onLongPress,
                    )
                }
            }
        }
    }
}

/** Le filet d'un rail libellé : entre deux rangées et au-dessus du pied, retiré de 8 de chaque côté. */
@Composable
private fun EdgeRailHairline(opacity: Float) {
    Box(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = MeeshyEdgeRailsRecipe.footInset.dp)
            .height(MeeshyEdgeRailsRecipe.DIVIDER_HEIGHT.dp)
            .background(MeeshyMediaChromeColors.OnMedia.copy(alpha = opacity))
            .clearAndSetSemantics { },
    )
}

// endregion
