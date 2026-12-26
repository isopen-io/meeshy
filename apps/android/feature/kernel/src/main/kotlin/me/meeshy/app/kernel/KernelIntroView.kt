package me.meeshy.app.kernel

import androidx.annotation.StringRes
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filterNotNull
import me.meeshy.core.kernel.KernelAttemptPolicy
import me.meeshy.core.kernel.screen.KernelIntroPage
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.feature.kernel.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kernel.kernelServesKept
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.kit.MeeshyMedallion
import me.meeshy.ui.component.kit.MeeshyMedallionShape
import me.meeshy.ui.component.kit.MeeshyMedallionSize
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshySpec
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val COMPACT_HEIGHT = 300.dp
private val ROOMY_HEIGHT = 480.dp

/** N0 — la présentation en quatre pages qu'on balaie, miroir de `KernelIntroView` d'iOS : une scène, un titre, une phrase. */
@Composable
internal fun KernelIntroView(
    page: KernelIntroPage,
    alertsByMail: Boolean,
    onSelect: (KernelIntroPage) -> Unit,
    @StringRes finalLabel: Int = R.string.kernel_setup_createMine,
    onContinue: () -> Unit,
) {
    val reduce = LocalReduceMotion.current
    val pager = rememberPagerState(initialPage = page.ordinal) { KernelIntroPage.entries.size }
    var turns by remember { mutableIntStateOf(0) }
    val select by rememberUpdatedState(onSelect)
    LaunchedEffect(page) {
        if (pager.currentPage == page.ordinal) return@LaunchedEffect
        turns += 1
        try {
            if (reduce) pager.scrollToPage(page.ordinal) else pager.animateScrollToPage(page.ordinal)
        } finally {
            turns -= 1
        }
    }
    // Seul le doigt choisit une page : une page traversée pendant qu'on la tourne au bouton ne revient pas à l'assistant.
    LaunchedEffect(pager) {
        snapshotFlow { if (turns == 0) pager.settledPage else null }.filterNotNull().drop(1).collect { select(KernelIntroPage.entries[it]) }
    }
    Column(modifier = Modifier.fillMaxSize().padding(bottom = MeeshySpacing.md), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
        HorizontalPager(state = pager, modifier = Modifier.weight(1f).fillMaxWidth()) { index ->
            val shown = KernelIntroPage.entries[index]
            IntroPage(shown, isCurrent = shown == page, alertsByMail = alertsByMail)
        }
        IntroDots(page)
        MeeshyButton(
            title = stringResource(if (page.next == null) finalLabel else R.string.kernel_setup_continue),
            onClick = onContinue,
            width = MeeshyButtonWidth.Fill,
            modifier = Modifier.padding(horizontal = MeeshySpacing.lg),
        )
    }
}

/** « Revoir la présentation » (#23872, iOS `KernelIntroReplaySheet`) : la dernière page la referme, rien ne se crée. */
@Composable
internal fun KernelIntroReplay(onDone: () -> Unit) {
    var page by remember { mutableStateOf(KernelIntroPage.PURPOSE) }
    val alertsByMail = kernelSetupOwner().alertAddress != null
    KernelIntroView(page, alertsByMail, onSelect = { page = it }, finalLabel = R.string.kernel_intro_done) {
        page.next?.let { page = it } ?: onDone()
    }
}

@Composable
private fun IntroDots(page: KernelIntroPage) {
    val spoken = stringResource(R.string.kernel_intro_page, page.ordinal + 1, KernelIntroPage.entries.size)
    val reduce = LocalReduceMotion.current
    Row(
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus, Alignment.CenterHorizontally),
        modifier = Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = spoken },
    ) {
        KernelIntroPage.entries.forEach { item ->
            val width by animateDpAsState(if (item == page) 26.dp else 8.dp, meeshySpec(reduce, MeeshyMotion.springFast()), label = "kernel-intro-dot")
            Box(Modifier.size(width, 8.dp).background(MeeshyPalette.Indigo500.copy(alpha = if (item == page) 1f else 0.28f), CircleShape))
        }
    }
}

@Composable
private fun IntroPage(page: KernelIntroPage, isCurrent: Boolean, alertsByMail: Boolean) {
    BoxWithConstraints(contentAlignment = Alignment.TopCenter, modifier = Modifier.fillMaxSize()) {
        val height = maxHeight
        val largeText = isLargeKernelText()
        val scene: @Composable (Modifier) -> Unit = { KernelIntroScene(page, isCurrent, alertsByMail, it) }
        if (height < COMPACT_HEIGHT && !largeText) {
            CompactPage(page, alertsByMail, height, scene)
        } else {
            TallPage(page, alertsByMail, height, largeText, scene)
        }
    }
}

@Composable
private fun CompactPage(page: KernelIntroPage, alertsByMail: Boolean, height: Dp, scene: @Composable (Modifier) -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
        modifier = Modifier.verticalScroll(rememberScrollState()).heightIn(min = height).padding(horizontal = MeeshySpacing.lg),
    ) {
        scene(Modifier.size(148.dp, 116.dp))
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
            Text(
                text = introTitle(page),
                fontSize = MeeshyFontSize.headline,
                fontWeight = FontWeight.Bold,
                color = MeeshyTheme.tokens.textPrimary,
                modifier = Modifier.semantics { heading() },
            )
            Text(text = introBody(page, alertsByMail), fontSize = MeeshyFontSize.subhead, color = MeeshyTheme.tokens.textSecondary)
        }
    }
}

@Composable
private fun TallPage(page: KernelIntroPage, alertsByMail: Boolean, height: Dp, largeText: Boolean, scene: @Composable (Modifier) -> Unit) {
    val showsKinds = page == KernelIntroPage.ADDING && height >= ROOMY_HEIGHT
    val servesKept = kernelServesKept()
    val sceneShare = if (!showsKinds) 0.52f else if (servesKept) 0.34f else 0.44f
    val sceneHeight = if (largeText) 170.dp else (height * sceneShare).coerceIn(130.dp, 380.dp)
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md, Alignment.CenterVertically),
        modifier = Modifier
            .widthIn(max = KERNEL_READING_WIDTH)
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .heightIn(min = height)
            .padding(horizontal = MeeshySpacing.xxl),
    ) {
        scene(Modifier.fillMaxWidth().height(sceneHeight))
        Text(
            text = introTitle(page),
            fontSize = MeeshyFontSize.display,
            lineHeight = MeeshyFontSize.display * 1.2f,
            fontWeight = FontWeight.Bold,
            color = MeeshyTheme.tokens.textPrimary,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() },
        )
        Text(text = introBody(page, alertsByMail), fontSize = MeeshyFontSize.headline, color = MeeshyTheme.tokens.textSecondary, textAlign = TextAlign.Center)
        if (showsKinds) IntroKinds(servesKept)
    }
}

/** Ce qui se range dans le Kernel, chaque sorte avec son icône et sa couleur ; ce que le serveur ne garde pas encore ne s'annonce pas (#26060). */
@Composable
private fun IntroKinds(servesKept: Boolean) {
    Column(modifier = Modifier.padding(top = MeeshySpacing.xs), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
        if (servesKept) {
            IntroKindRow(
                listOf(
                    IntroKind(R.string.kernel_kept_folder, MeeshyIcons.ChatBubble, MeeshyPalette.TileSaffron),
                    IntroKind(R.string.kernel_bookmark_folder, MeeshyIcons.Article, MeeshyPalette.TileCoral),
                    IntroKind(R.string.route_title_communities, MeeshyIcons.GroupsFilled, MeeshyPalette.TileTeal),
                ),
            )
        }
        IntroKindRow(KernelCategory.entries.map { IntroKind(categoryTitleRes(it), categoryIcon(it), categoryTint(it)) })
    }
}

private class IntroKind(@StringRes val title: Int, val icon: ImageVector, val tint: Color)

@Composable
private fun IntroKindRow(kinds: List<IntroKind>) {
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
        kinds.forEach { kind ->
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus),
                modifier = Modifier.weight(1f),
            ) {
                MeeshyMedallion(
                    icon = kind.icon,
                    tint = kind.tint,
                    shape = MeeshyMedallionShape.Squircle,
                    size = MeeshyMedallionSize.S44,
                )
                Text(
                    text = stringResource(kind.title),
                    fontSize = MeeshyFontSize.subhead,
                    fontWeight = FontWeight.Medium,
                    color = MeeshyTheme.tokens.textSecondary,
                    textAlign = TextAlign.Center,
                )
            }
        }
    }
}

@Composable
private fun introTitle(page: KernelIntroPage): String = stringResource(
    when (page) {
        KernelIntroPage.PURPOSE -> R.string.kernel_setup_welcome_title
        KernelIntroPage.ADDING -> R.string.kernel_intro_adding_title
        KernelIntroPage.PRIVACY -> R.string.kernel_intro_privacy_title
        KernelIntroPage.DEFENSE -> R.string.kernel_intro_defense_title
    },
)

@Composable
private fun introBody(page: KernelIntroPage, alertsByMail: Boolean): String = when (page) {
    KernelIntroPage.PURPOSE -> stringResource(R.string.kernel_setup_welcome_body)
    KernelIntroPage.ADDING -> kernelAddingBody()
    KernelIntroPage.PRIVACY -> stringResource(R.string.kernel_intro_privacy_body)
    KernelIntroPage.DEFENSE -> stringResource(
        if (alertsByMail) R.string.kernel_intro_defense_body_mail else R.string.kernel_intro_defense_body,
        KernelAttemptPolicy.DESTROY_AT,
    )
}

/** Le geste qui range : un message aussi, dès que ce serveur en garde (iOS `KernelIntroCopy.body(.adding)`). */
@Composable
internal fun kernelAddingBody(): String = stringResource(
    if (kernelServesKept()) R.string.kernel_intro_adding_body_messages else R.string.kernel_intro_adding_body,
    stringResource(R.string.kernel_keep_action),
)
