package me.meeshy.sdk.model.avatar

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import org.junit.Test

/**
 * LA LOI DES ORNEMENTS D'AVATAR SE GARDE SUR LA SOURCE (#22623). Tout ce qu'un avatar porte se dimensionne et se place
 * par `AvatarAdornments.resolve(nominal)` ; cette garde lit les sources de production d'`apps/android` et rougit dès
 * qu'un site reprend la main :
 *  (a1) une taille d'avatar multipliée par un littéral décimal, où que ce soit — et, dans un fichier qui POSE un avatar
 *       ou dessine un badge, toute taille (`size`, `diameter`, `side`…) multipliée de la sorte ;
 *  (a2) une taille écrite en dur (`.dp` / `.sp`) dans un fichier qui DESSINE un badge d'avatar ;
 *  (b)  la couleur de présence centrale lue ailleurs que dans l'atome et le registre des affichages libellés ;
 *  (c)  un symbole retiré par le lot (`PRESENCE_RATIO`, `widthFor`, …) qui se redéclare.
 *
 * Les hôtes sont DÉRIVÉS par motif, jamais listés : un nouveau fichier qui pose un badge entre dans la garde sans qu'on
 * l'y inscrive. Chaque exemption est une LIGNE nommée avec sa raison, et une exemption morte rougit. Chaque règle a son
 * témoin « la garde peut tomber », joué sur un échantillon fautif.
 */
class AvatarAdornmentSourceGuardTest {

    private data class Source(val name: String, val text: String) {
        val code: List<IndexedValue<String>> = BLOCK_COMMENT
            .replace(text) { comment -> "\n".repeat(comment.value.count { it == '\n' }) }
            .lines()
            .map { LINE_COMMENT.replace(it, "") }
            .withIndex()
            .toList()
        val drawsBadge: Boolean = code.any { BADGE_MARKER.containsMatchIn(it.value) }
        val posesAvatar: Boolean = drawsBadge || code.any { AVATAR_HOST.containsMatchIn(it.value) }

        fun has(line: String): Boolean = code.any { it.value.trim() == line }
    }

    private val scaleExemptions: Map<String, Map<String, String>> = mapOf(
        "AvatarContext.kt" to mapOf(
            "public val initialFont: Float get() = size * 0.38f" to
                "corps des INITIALES du visage : ce que l'avatar montre, pas ce qu'il porte",
        ),
        "MoodBadgeMotion.kt" to mapOf(
            "public fun outlineWidth(diameter: Float): Float = maxOf(1.5f, diameter * 0.07f)" to
                "halo de présence de l'humeur : un trait intérieur au badge, que la loi ne décrit pas (iso iOS)",
        ),
    )

    private val sizeLiteralExemptions: Map<String, Map<String, String>> = mapOf(
        "MeeshyAvatar.kt" to mapOf(
            "size: Dp = 48.dp," to "taille par défaut de l'écriture héritée : une EMPREINTE, l'entrée de la loi",
            "public val DOT_TOUCH_ZONE: Dp = 32.dp" to
                "plafond de la zone tactile du point, que la loi borne ensuite (`presenceTouchZone`)",
        ),
        "ProfileAvatar.kt" to mapOf(
            "public val ProfileAvatarSize: Dp = 80.dp" to "empreinte de l'avatar de fiche : l'entrée de la loi",
            "private val RingExtra = 8.dp" to "place de l'anneau de story autour du visage : une décoration, pas un badge",
            ".border(if (signs.storyRing == StoryRingState.Unread) 3.dp else 1.5.dp, ringColor, CircleShape)" to
                "trait de l'anneau de story : une décoration, pas un badge",
        ),
        "FriendAvatar.kt" to mapOf(
            "val FriendAvatarNameGap: Dp = 12.dp" to "écart entre l'avatar et le nom de la ligne d'ami : une marge de ligne",
        ),
        "AvatarCircleBadgeView.kt" to mapOf(
            "defaultWidth = 24.dp," to "grille du pictogramme vectoriel, mis à l'échelle par la loi (`circleGlyph`)",
            "defaultHeight = 24.dp," to "grille du pictogramme vectoriel, mis à l'échelle par la loi (`circleGlyph`)",
        ),
        "BatteryAsk.kt" to mapOf(
            "private val MinTouch = 48.dp" to "cible tactile du bouton « Tu as la charge ? »",
            "private val AskerAvatar = 72.dp" to "empreinte de l'avatar du demandeur : l'entrée de la loi",
            "Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {" to
                "espacement de la colonne du bouton et de son issue",
            "Snackbar(modifier = Modifier.padding(16.dp)) { Text(\"\$text · \${stringResource(R.string.battery_level, answered.battery.level)}\") }" to
                "marge du bandeau de réponse",
        ),
        "ConversationRowAvatar.kt" to mapOf(
            "internal val ROW_AVATAR_MIN_TARGET = 48.dp" to "cible tactile de l'avatar de ligne",
        ),
        "StoryRingCell.kt" to mapOf(
            "private val BADGE_TARGET = 48.dp" to "cible tactile des pastilles du rail : le disque, lui, vient de la loi",
            "private val DOT_SIZE = 4.dp" to "points de chargement sous le nom de la tuile, hors de l'avatar",
            "private val DOT_SPACING = 3.dp" to "points de chargement sous le nom de la tuile, hors de l'avatar",
        ),
        "StoryTray.kt" to mapOf(
            "modifier = Modifier.size(18.dp)," to "icônes du bandeau d'échec d'envoi, hors de l'avatar",
            "modifier = Modifier.size(26.dp)," to "le « + » central de la tuile vide « Votre story » : son visage, pas un badge",
        ),
    )

    private val presenceColourHomes: Set<String> = setOf("MeeshyAvatar.kt", "AvatarPresenceDot.kt")

    private val labelledPresenceDisplays: Map<String, String> = mapOf(
        "ProfileAvatarSigns.kt" to "décide SI la fiche porte un point ; `ProfileAvatar` le pose par la loi",
        "UserIdentityBar.kt" to "point de 6 dp devant le libellé de présence de la barre d'identité",
        "StoryAuthorIdentityCard.kt" to "point de 9 dp devant le libellé de présence de la carte d'auteur",
        "LocationMapScreen.kt" to "teinte du repère de la carte : un repère, pas un point d'avatar",
        "SharedLocationsMapSection.kt" to "teinte du repère de la carte : un repère, pas un point d'avatar",
        "WidgetAvatarBitmap.kt" to "bitmap Glance : Compose n'y entre pas, la géométrie vient d'`AvatarBadgeLayout`",
        "StoryExportBrandCardPainter.kt" to
            "peinture du canevas d'export : la géométrie vient de `StoryExportIdentityLayout`, qui lit la loi",
    )

    private val retiredEverywhere: Map<String, String> = mapOf(
        "PRESENCE_RATIO" to "AvatarBadgeLayout.presenceDiameter()",
        "HERE_RATIO" to "AvatarBadgeLayout.presenceDiameter(here = true)",
        "centerOffset" to "AvatarBadgeLayout.presence() / circle",
        "HEIGHT_RATIO" to "AvatarBadgeLayout.battery",
        "MIN_NUMBER_WIDTH_DP" to "AvatarBadgeLayout.batteryShowsLevel",
        "widthFor" to "AvatarBadgeLayout.battery",
        "storyRingOuterRadius" to "AvatarBadgeLayout.orbitGeometry",
        "PRESENCE_DOT_FRACTION" to "AvatarAdornments.resolve(side).presence",
        "PRESENCE_RING_FRACTION" to "AvatarAdornments.resolve(side).rim",
        "QUARTER_DIAGONAL" to "AvatarAdornments.resolve(side).presence.center",
        "BADGE_TARGET_BLEED" to "AvatarBadgeFrame.touchTarget()",
        "ADD_BADGE" to "AvatarBadgeLayout.mood",
        "ADD_TARGET_BLEED" to "AvatarBadgeFrame.touchTarget()",
        "PRESENCE_DOT_SIZE" to "AvatarBadgeLayout.presenceDiameter()",
        "CORNER_OUTSET" to "AvatarBadgeLayout.mood / circle",
        "MOOD_DISC_RIM" to "AvatarBadgeLayout.rim",
        "DOT_BORDER_DP" to "AvatarBadgeLayout.rim",
        "MINIMUM_AVATAR_SIZE" to "AvatarBadgeLayout.circle",
    )

    private val retiredAtHome: Map<String, Map<String, String>> = mapOf(
        "AvatarPresenceDot.kt" to mapOf("MINIMUM_DIAMETER" to "AvatarBadgeLayout.presenceDiameter()"),
        "AvatarCircleBadge.kt" to mapOf(
            "RATIO" to "AvatarBadgeLayout.circleDiameter",
            "MINIMUM_DIAMETER" to "AvatarBadgeLayout.circleDiameter",
            "MAXIMUM_DIAMETER" to "AvatarBadgeLayout.circleDiameter",
        ),
        "AvatarListeningOrbitLayout.kt" to mapOf("GAP" to "AvatarBadgeLayout.orbitGeometry"),
        "MoodBadgeMotion.kt" to mapOf("GLYPH_RATIO" to "AvatarBadgeLayout.moodGlyph"),
        "StoryEntryMetrics.kt" to mapOf("badge" to "AvatarBadgeLayout.mood"),
        "WidgetAvatarBitmap.kt" to mapOf("DOT_DP" to "AvatarBadgeLayout.presenceDiameter()"),
    )

    private fun faults(
        sources: List<Source>,
        guarded: (Source) -> Boolean,
        fault: (Source) -> Regex,
        exemptions: Map<String, Map<String, String>> = emptyMap(),
    ): List<String> = sources.filter { it.name != GENERATED_LAW && guarded(it) }.flatMap { source ->
        val pattern = fault(source)
        val exempt = exemptions[source.name].orEmpty().keys
        source.code
            .filter { pattern.containsMatchIn(it.value) && it.value.trim() !in exempt }
            .map { "${source.name}:${it.index + 1} : ${it.value.trim()}" }
    }

    private fun scaledSizes(sources: List<Source>): List<String> =
        faults(sources, { true }, { if (it.posesAvatar) SCALED_SIZE else SCALED_AVATAR_SIZE }, scaleExemptions)

    private fun hardCodedBadgeSizes(sources: List<Source>): List<String> =
        faults(sources, { it.drawsBadge }, { SIZE_LITERAL }, sizeLiteralExemptions)

    private fun presenceColourReads(sources: List<Source>): List<String> =
        faults(sources, { it.name !in presenceColourHomes && it.name !in labelledPresenceDisplays }, { PRESENCE_COLOUR_READ })

    private fun retiredDeclarations(sources: List<Source>): List<String> =
        faults(sources, { true }, { declarationOf(retiredEverywhere.keys + retiredAtHome[it.name].orEmpty().keys) })

    private fun declarationOf(names: Set<String>): Regex =
        Regex("""\b(?:val|var|fun)\s+(?:[\w.]+\.)?(?:${names.joinToString("|")})\b""")

    private fun deadExemptions(sources: List<Source>, registry: Map<String, Map<String, String>>): List<String> =
        registry.flatMap { (name, lines) ->
            val homonyms = sources.filter { it.name == name }
            lines.keys.filter { line -> homonyms.none { it.has(line) } }.map { "$name : $it" }
        }

    @Test
    fun `aucune taille d'avatar ni de badge n'est multipliee par un litteral decimal`() {
        assertWithMessage("taille multipliée par un littéral : lire AvatarBadgeLayout (la loi), ou une exemption nommée")
            .that(scaledSizes(production)).isEmpty()
    }

    @Test
    fun `aucun fichier qui dessine un badge d'avatar n'ecrit une taille en dur`() {
        assertWithMessage("taille en dur dans un fichier de badge : lire AvatarBadgeLayout (la loi), ou une exemption nommée")
            .that(hardCodedBadgeSizes(production)).isEmpty()
    }

    @Test
    fun `la couleur de presence ne se lit que dans l'atome et les affichages libelles`() {
        assertWithMessage("couleur de présence lue hors de l'atome : passer `presence` à MeeshyAvatar, ou inscrire l'affichage libellé")
            .that(presenceColourReads(production)).isEmpty()
    }

    @Test
    fun `aucun symbole retire par la loi ne se redeclare`() {
        assertWithMessage("symbole retiré de retour : sa valeur vient désormais d'AvatarBadgeLayout (la loi)")
            .that(retiredDeclarations(production)).isEmpty()
    }

    @Test
    fun `les hotes sont derives et la garde lit bien les fichiers qui posent un badge`() {
        val hosts = production.filter { it.drawsBadge }.map { it.name }

        assertThat(hosts).containsAtLeast(
            "MeeshyAvatar.kt",
            "AvatarBadgeLayer.kt",
            "FriendAvatar.kt",
            "ProfileAvatar.kt",
            "StoryRingCell.kt",
            "StoryTray.kt",
            "ConversationRowAvatar.kt",
            "BatteryAsk.kt",
            "WidgetAvatarBitmap.kt",
            "StoryExportIdentityLayout.kt",
        )
        assertThat(production.count { it.posesAvatar }).isGreaterThan(hosts.size)
    }

    @Test
    fun `aucune exemption n'est morte`() {
        val hosts = production.filter { it.drawsBadge }.map { it.name }

        assertWithMessage("exemption d'échelle sans ligne vivante").that(deadExemptions(production, scaleExemptions)).isEmpty()
        assertWithMessage("exemption de taille sans ligne vivante").that(deadExemptions(production, sizeLiteralExemptions)).isEmpty()
        assertWithMessage("exemption de taille pour un fichier qui ne dessine plus de badge")
            .that(sizeLiteralExemptions.keys.filter { it !in hosts }).isEmpty()
        assertWithMessage("affichage libellé qui ne lit plus la couleur de présence")
            .that(labelledPresenceDisplays.keys.filter { name ->
                production.none { it.name == name && it.code.any { line -> PRESENCE_COLOUR_READ.containsMatchIn(line.value) } }
            }).isEmpty()
    }

    @Test
    fun `la garde tombe sur une taille d'avatar multipliee par un litteral, dans les deux sens`() {
        val named = Source("HandMadeDot.kt", "fun dot(avatarSize: Float): Float = avatarSize * 0.26f")
        val host = Source("HandMadeMood.kt", "MeeshyAvatar(name = name, imageUrl = url, size = size)\nval badge = 0.42f * size.value")
        val dp = Source("HandMadeBattery.kt", "@Composable fun Pile(peerAvatar: Dp) { Box(Modifier.width(peerAvatar * .5f)) }")
        val drawn = Source("HandMadeHalo.kt", "fun AvatarBadgeScope.Halo(diameter: Float) = diameter * 1.25f")

        assertThat(scaledSizes(listOf(named, host, dp, drawn))).containsExactly(
            "HandMadeDot.kt:1 : fun dot(avatarSize: Float): Float = avatarSize * 0.26f",
            "HandMadeMood.kt:2 : val badge = 0.42f * size.value",
            "HandMadeBattery.kt:1 : @Composable fun Pile(peerAvatar: Dp) { Box(Modifier.width(peerAvatar * .5f)) }",
            "HandMadeHalo.kt:1 : fun AvatarBadgeScope.Halo(diameter: Float) = diameter * 1.25f",
        )
    }

    @Test
    fun `la garde laisse passer une lecture de la loi, un facteur entier et un fichier sans avatar`() {
        val law = Source("LawfulDot.kt", "fun dot(avatarSize: Float): Float = AvatarBadgeLayout(avatarSize).presenceDiameter()")
        val whole = Source("LawfulRing.kt", "fun ring(avatarSize: Float): Float = avatarSize * 2 + rim")
        val elsewhere = Source("Chart.kt", "fun bar(size: Float): Float = size * 0.5f")
        val documented = Source("LawfulDoc.kt", "/**\n * avatarSize * 0.26f, autrefois.\n */\nMeeshyAvatar(name = name, imageUrl = url) // size * 0.3f")

        assertThat(scaledSizes(listOf(law, whole, elsewhere, documented))).isEmpty()
    }

    @Test
    fun `la garde tombe sur une taille en dur dans un fichier qui pose un badge`() {
        val layer = Source("HandMadeBadge.kt", "AvatarBadgeLayer(footprint = size) {\n    Box(Modifier.size(12.dp))\n}")
        val slot = Source("HandMadeSlot.kt", "MeeshyAvatar(name = name, imageUrl = url, badges = {\n    Text(level, fontSize = 9.5.sp)\n})")
        val mood = Source("HandMadeMoodCall.kt", "MeeshyMoodBadge(emoji, diameter = 20f.dp)")

        assertThat(hardCodedBadgeSizes(listOf(layer, slot, mood))).containsExactly(
            "HandMadeBadge.kt:2 : Box(Modifier.size(12.dp))",
            "HandMadeSlot.kt:2 : Text(level, fontSize = 9.5.sp)",
            "HandMadeMoodCall.kt:1 : MeeshyMoodBadge(emoji, diameter = 20f.dp)",
        )
    }

    @Test
    fun `la garde laisse passer une taille lue dans la loi et un fichier qui ne pose aucun badge`() {
        val lawful = Source("LawfulBadge.kt", "AvatarBadgeLayer(footprint = size) {\n    Box(Modifier.size(layout.circleDiameter.dp))\n}")
        val plain = Source("PlainRow.kt", "Row(Modifier.padding(12.dp)) { MeeshyAvatar(name = name, imageUrl = url, size = 44.dp) }")

        assertThat(hardCodedBadgeSizes(listOf(lawful, plain))).isEmpty()
    }

    @Test
    fun `une exemption de taille ne couvre que sa ligne, dans son fichier`() {
        val exempted = "private val BADGE_TARGET = 48.dp"
        val home = Source("StoryRingCell.kt", "AvatarBadgeLayer(footprint = size) { }\n$exempted\nprivate val ADDED = 22.dp")
        val stranger = Source("OtherCell.kt", "AvatarBadgeLayer(footprint = size) { }\n$exempted")

        assertThat(hardCodedBadgeSizes(listOf(home, stranger))).containsExactly(
            "StoryRingCell.kt:3 : private val ADDED = 22.dp",
            "OtherCell.kt:2 : $exempted",
        )
    }

    @Test
    fun `la garde tombe sur un point de presence peint a la main`() {
        val row = Source("HandMadeRow.kt", "import me.meeshy.ui.component.meeshyPresenceDotColor\nval dot = meeshyPresenceDotColor(state) ?: return")
        val tone = Source("HandMadeTone.kt", "Box(Modifier.background(meeshyDotToneColor(AvatarDotTone.ONLINE), CircleShape))")

        assertThat(presenceColourReads(listOf(row, tone))).containsExactly(
            "HandMadeRow.kt:2 : val dot = meeshyPresenceDotColor(state) ?: return",
            "HandMadeTone.kt:1 : Box(Modifier.background(meeshyDotToneColor(AvatarDotTone.ONLINE), CircleShape))",
        )
    }

    @Test
    fun `la garde laisse l'atome et un affichage libelle lire la couleur de presence`() {
        val atom = Source("MeeshyAvatar.kt", "public fun meeshyPresenceDotColor(presence: PresenceState?): Color? = null")
        val labelled = Source("UserIdentityBar.kt", "val dot = meeshyPresenceDotColor(state) ?: return")
        val quoted = Source("PersonAvatar.kt", "/** résolue par `meeshyPresenceDotColor`. */\nval person = 1")

        assertThat(presenceColourReads(listOf(atom, labelled, quoted))).isEmpty()
    }

    @Test
    fun `la garde tombe sur un symbole retire qui se redeclare`() {
        val anywhere = Source("NewBadge.kt", "private const val PRESENCE_RATIO = 0.26f\nfun widthFor(avatarDp: Float): Float = avatarDp")
        val home = Source("MoodBadgeMotion.kt", "public const val GLYPH_RATIO: Float = 0.65f")
        val extension = Source("NewOffsets.kt", "internal fun AvatarPresenceDot.centerOffset(side: Float): Float = side")

        assertThat(retiredDeclarations(listOf(anywhere, home, extension))).containsExactly(
            "NewBadge.kt:1 : private const val PRESENCE_RATIO = 0.26f",
            "NewBadge.kt:2 : fun widthFor(avatarDp: Float): Float = avatarDp",
            "MoodBadgeMotion.kt:1 : public const val GLYPH_RATIO: Float = 0.65f",
            "NewOffsets.kt:1 : internal fun AvatarPresenceDot.centerOffset(side: Float): Float = side",
        )
    }

    @Test
    fun `la garde laisse passer un homonyme plus long, une lecture de la loi et un nom commun hors de son fichier`() {
        val longer = Source("BatteryAvatarGlyph.kt", "public const val NUMBER_HEIGHT_RATIO: Float = 0.72f")
        val reading = Source("Reader.kt", "val ratio = AvatarAdornments.Law.PRESENCE_RATIO")
        val common = Source("CommentQuotedMediaViews.kt", "private const val GLYPH_RATIO = 0.42f")

        assertThat(retiredDeclarations(listOf(longer, reading, common))).isEmpty()
    }

    @Test
    fun `une exemption sans ligne vivante est denoncee`() {
        val registry = mapOf("Gone.kt" to mapOf("private val OLD = 4.dp" to "raison"))
        val living = Source("Gone.kt", "private val NEW = 4.dp")

        assertThat(deadExemptions(listOf(living), registry)).containsExactly("Gone.kt : private val OLD = 4.dp")
        assertThat(deadExemptions(listOf(Source("Gone.kt", "private val OLD = 4.dp")), registry)).isEmpty()
    }

    private companion object {
        const val GENERATED_LAW = "AvatarAdornments.kt"

        private val SKIPPED_DIRECTORIES: Set<String> = setOf("build", ".gradle", ".git", "node_modules")

        private fun androidRoot(): File {
            var dir: File? = File("").absoluteFile
            while (dir != null) {
                if (File(dir, "scripts/check-file-budget.sh").isFile && File(dir, "settings.gradle.kts").isFile) return dir
                dir = dir.parentFile
            }
            error("apps/android introuvable depuis ${File("").absolutePath} : la garde ne lirait rien")
        }

        val production: List<Source> by lazy {
            androidRoot().walkTopDown()
                .onEnter { it.name !in SKIPPED_DIRECTORIES }
                .filter { it.isFile && it.extension == "kt" && "/src/main/" in it.invariantSeparatorsPath }
                .map { Source(it.name, it.readText()) }
                .toList()
        }

        val BLOCK_COMMENT = Regex("""(?ms)^[ \t]*/\*.*?\*/""")
        val LINE_COMMENT = Regex("""(^|\s)//.*$""")

        val BADGE_MARKER = Regex(
            listOf(
                """\bAvatarAdornments\b""",
                """\bAvatarBadgeLayout\b""",
                """\bAvatarBadgeScope\b""",
                """\bAvatarBadgeLayer\(""",
                """\.avatarBadge\(""",
                """\bavatarCornerBadge\(""",
                """\bbadges\s*=\s*\{""",
                """\bMeeshyMoodBadge\(""",
                """\bAvatarPresenceDot\(""",
                """\bAvatarCircleBadgeGlyph\(""",
                """\bAvatarListeningOrbit\(""",
                """\bAvatarDeviceCorner\(""",
                """\bBatteryLevelGlyph\(""",
                """\bBatteryAvatar(?:Badge|Capsule)\(""",
                """\bPhoneReachabilityAvatarBadge\(""",
            ).joinToString("|"),
        )

        val AVATAR_HOST = Regex("""\b\w*Avatar\w*\(|^package\s+[\w.]*\bavatar\b""")

        private const val AVATAR_SIZE = """(?:avatar\w*|\w+Avatar\w*|footprint|nominal)"""
        private const val ANY_SIZE = """(?:$AVATAR_SIZE|size|sizeDp|frameSize|diameter|side)"""
        private const val DECIMAL = """\d*\.\d+f?"""

        private fun scaled(name: String): Regex =
            Regex("""\b$name\b(?:\.value)?\s*\*\s*$DECIMAL\b|(?<![\w.])$DECIMAL\s*\*\s*$name\b""")

        val SCALED_AVATAR_SIZE = scaled(AVATAR_SIZE)
        val SCALED_SIZE = scaled(ANY_SIZE)

        val SIZE_LITERAL = Regex("""(?<![\w.])\d+(?:\.\d+)?f?\.(?:dp|sp)\b""")

        val PRESENCE_COLOUR_READ = Regex("""^(?!\s*import\b).*\bmeeshy(?:PresenceDot|DotTone)Color\b""")
    }
}
