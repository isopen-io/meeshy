package me.meeshy.sdk.model.banner

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import org.junit.Test

/**
 * AUCUN ÉCRAN NE FIXE LA HAUTEUR D'UNE BANNIÈRE D'ENTITÉ (#22624). La bannière d'une personne, d'une communauté ou
 * d'une conversation tient sa hauteur d'`EntityBanner.resolve(surface, largeur)`, et l'avatar qui la chevauche y mord
 * de `avatarOverlap` ; [EntityBannerLayout] en est le SEUL appelant. Cette garde lit les sources de production
 * d'`apps/android` et rougit dès qu'un site reprend la main :
 *  (a) un hôte — un fichier qui PEINT une bannière — qui ne lit pas la loi ;
 *  (b) une hauteur ou un rapport écrits en dur à deux lignes du mot « banner », chez un hôte ;
 *  (c) une morsure d'avatar faite à la main chez un hôte : un décalage vertical en dur, un demi-avatar calculé sur place ;
 *  (d) une cote nommée d'après une bannière et initialisée par un nombre, OÙ QUE CE SOIT ;
 *  (e) un second appelant de la loi générée.
 *
 * Les hôtes sont DÉRIVÉS par ce qu'ils rendent (une image de bannière, un bloc qui la peint, le modificateur de la loi),
 * jamais listés : un écran neuf entre dans la garde le jour où il peint. Ce qui ressemble à une bannière sans en être
 * une s'inscrit au registre avec sa raison, et une exemption périmée rougit.
 */
class EntityBannerSourceGuardTest {

    private data class Source(val path: String, val text: String) {
        val code: List<String> = BLOCK_COMMENT
            .replace(text) { comment -> "\n".repeat(comment.value.count { it == '\n' }) }
            .lines()
            .map { LINE_COMMENT.replace(it, "") }
        private val body: String = code.joinToString("\n")
        val paintsBanner: Boolean =
            (IMAGE_PAINTER.containsMatchIn(body) && BANNER_SOURCE.containsMatchIn(body)) || BANNER_BLOCK.containsMatchIn(body)
        val readsTheLaw: Boolean = READS_THE_LAW.containsMatchIn(body)
        val callsTheGeneratedLaw: Boolean = GENERATED_LAW_CALL in body

        fun nearABanner(index: Int): Boolean =
            code.subList(maxOf(0, index - NEAR), minOf(code.size, index + NEAR + 1)).any { BANNER_WORD.containsMatchIn(it) }
    }

    /** Ce qui peint une bannière sans en décider la hauteur, ou ce qui n'est pas la bannière d'une entité. */
    private val notABannerBlock: Map<String, String> = mapOf(
        "sdk-ui/src/main/kotlin/me/meeshy/ui/appearance/BannerDesignView.kt" to
            "dessine le design équipé au rapport natif du cadre (`BannerSourceResolver.ASPECT_RATIO`, lu dans la loi), dans la " +
                "boîte que son hôte lui remet ; ses hôtes (`BannerDesignView(`) sont dans la garde",
        "sdk-ui/src/main/kotlin/me/meeshy/ui/appearance/BannerFrameView.kt" to
            "dessine le cadre équipé à la taille que son hôte lui remet ; ses hôtes (`BannerFrameView(`) sont dans la garde",
        "sdk-ui/src/main/kotlin/me/meeshy/ui/component/people/FriendSuggestionFaceViews.kt" to
            "peint la bannière d'une suggestion à la taille que son hôte lui remet ; ses hôtes (`FriendSuggestionBanner(`) sont dans la garde",
        "feature/community/src/main/kotlin/me/meeshy/app/community/CommunityCommon.kt" to
            "peint la bannière d'une communauté à la taille que son hôte lui remet ; ses hôtes (`CommunityBanner(`) sont dans la garde",
        "sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit/MeeshyLivingBanner.kt" to
            "kit K27 : peint à la hauteur que son hôte lui remet ; ses trois hauteurs nommées sont des points de la loi (témoin ci-dessous)",
        "feature/community/src/main/kotlin/me/meeshy/app/community/CommunityListScreen.kt" to
            "tuile de communauté dont la bannière est le FOND, pas un bloc de bannière (comme la tuile de recherche du web)",
        "feature/contacts/src/main/kotlin/me/meeshy/app/contacts/FriendsTab.kt" to
            "ligne de suggestion dont la bannière est le FOND de toute la ligne, pas un bloc ; iOS n'en peint aucune et le " +
                "web un ruban de 44 : la forme commune se décide dans #22746",
        "feature/feed/src/main/kotlin/me/meeshy/app/feed/MoodSpotlightScreen.kt" to
            "fond PLEIN ÉCRAN de la page d'humeur : la bannière y est un décor, pas un bloc",
        "feature/stories/src/main/kotlin/me/meeshy/app/stories/StoryAuthorIdentityCard.kt" to
            "fond PLEIN ÉCRAN de la carte d'auteur d'une story : la bannière y est un décor, pas un bloc",
        "feature/stories/src/main/kotlin/me/meeshy/app/stories/StoryExportBrandCardPainter.kt" to
            "fond du canevas d'EXPORT d'une story, en pixels de la vidéo : pas un écran",
        "feature/game/src/main/kotlin/me/meeshy/app/game/banner/GamePlayerBannerBar.kt" to
            "bannière de JOUEUR du Jeu : un objet du Jeu, avec sa propre mise en page",
    )

    /** Une hauteur en dur voisine du mot « banner » qui n'est PAS celle d'une bannière. */
    private val notABannerHeight: Map<String, String> = mapOf(
        "feature/community/src/main/kotlin/me/meeshy/app/community/CommunityDetailScreen.kt: " +
            "MeeshySkeletonBox(Modifier.width(180.dp).height(24.dp))" to
            "ligne de TITRE du squelette de la fiche, deux lignes sous la morsure de l'avatar : un texte en attente, pas la bannière",
    )

    /** Une cote nommée d'après un bandeau qui n'est PAS la bannière d'une entité. */
    private val notAnEntityBanner: Map<String, String> = mapOf(
        "feature/chat/src/main/kotlin/me/meeshy/app/chat/export/CardWebLink.kt: private const val BANNER_RATIO = 0.525" to
            "forme « Bannière » d'une ADRESSE sur la carte « Imager » (#25967) : le rapport de l'image d'aperçu d'une page, fixé " +
                "par docs/product/imager-vue-finale.md § 4, sans avatar ni entité",
        "core/model/src/main/kotlin/me/meeshy/sdk/model/call/CallTopBannerStack.kt: const val BANNER_HEIGHT_DP: Float = 48f" to
            "bandeau d'APPEL (« Vous partagez ») : sa hauteur est la cible tactile de « Arrêter »",
        "core/model/src/main/kotlin/me/meeshy/sdk/model/call/CallSelfTileLaw.kt: val bannerDp: Float = 0f," to
            "place que prend le bandeau d'APPEL sous l'en-tête, nulle par défaut",
        "sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit/MeeshyNoteRecipe.kt: private const val BANNER_MIN_HEIGHT_DP: Int = 48" to
            "bandeau d'une NOTE du kit : un message, pas la bannière d'une entité",
        "sdk-ui/src/main/kotlin/me/meeshy/ui/component/comments/CommentQuotedMediaViews.kt: private val BANNER_HEIGHT = 42.dp" to
            "bandeau « en réponse à » du composeur de commentaire : une citation, pas la bannière d'une entité",
    )

    private fun hosts(sources: List<Source>): List<Source> = sources.filter { it.paintsBanner }

    private fun guarded(sources: List<Source>): List<Source> = hosts(sources).filter { it.path !in notABannerBlock }

    private fun hits(sources: List<Source>, pattern: Regex, near: Boolean): List<String> = sources.flatMap { source ->
        source.code.withIndex()
            .filter { (index, line) -> pattern.containsMatchIn(line) && (!near || source.nearABanner(index)) }
            .map { (_, line) -> "${source.path}: ${line.trim()}" }
    }

    private fun lawlessHosts(sources: List<Source>): List<String> = guarded(sources).filterNot { it.readsTheLaw }.map { it.path }

    private fun literalHeights(sources: List<Source>): List<String> =
        hits(guarded(sources), LITERAL_HEIGHT, near = true).filterNot { it in notABannerHeight }

    private fun literalBites(sources: List<Source>): List<String> = hits(guarded(sources), LITERAL_BITE, near = false)

    private fun namedDimensions(sources: List<Source>): List<String> =
        hits(sources, NAMED_DIMENSION, near = false).filterNot { it in notAnEntityBanner }

    private fun lawCallers(sources: List<Source>): List<String> = sources.filter { it.callsTheGeneratedLaw }.map { it.path }

    @Test
    fun `les hotes sont derives du code, et les ecrans connus en sont`() {
        assertThat(production.size).isGreaterThan(500)
        assertThat(hosts(production).map { it.path }).containsAtLeast(
            "sdk-ui/src/main/kotlin/me/meeshy/ui/component/banner/EntityBannerModifier.kt",
            "sdk-ui/src/main/kotlin/me/meeshy/ui/profile/ProfileBanner.kt",
            "sdk-ui/src/main/kotlin/me/meeshy/ui/component/skeleton/SkeletonProfileHeader.kt",
            "feature/profile/src/main/kotlin/me/meeshy/app/profile/ProfileBanner.kt",
            "feature/profile/src/main/kotlin/me/meeshy/app/profile/ProfileCollapsibleHeader.kt",
            "feature/profile/src/main/kotlin/me/meeshy/app/profile/OwnProfileHeader.kt",
            "feature/profile/src/main/kotlin/me/meeshy/app/profile/ProfileSheetSkeleton.kt",
            "feature/profile/src/main/kotlin/me/meeshy/app/profile/ProfileDecorSheet.kt",
            "feature/settings/src/main/kotlin/me/meeshy/app/settings/ShopItemStage.kt",
            "feature/community/src/main/kotlin/me/meeshy/app/community/CommunityDetailScreen.kt",
            "feature/community/src/main/kotlin/me/meeshy/app/community/CommunitySettingsScreen.kt",
            "feature/auth/src/main/kotlin/me/meeshy/app/auth/invite/InviteGroupCard.kt",
            "feature/auth/src/main/kotlin/me/meeshy/app/onboarding/OnboardingProfileStepCard.kt",
            "feature/conversations/src/main/kotlin/me/meeshy/app/conversations/FriendSuggestionStripBand.kt",
            "feature/chat/src/main/kotlin/me/meeshy/app/chat/ConversationInfoHero.kt",
            "feature/chat/src/main/kotlin/me/meeshy/app/chat/conversationcard/ConversationLinkCardBody.kt",
        )
    }

    @Test
    fun `chaque hote lit la loi`() {
        assertWithMessage("hôte qui peint une bannière sans lire la loi : poser `Modifier.entityBanner(surface)`, ou l'inscrire avec sa raison")
            .that(lawlessHosts(production)).isEmpty()
    }

    @Test
    fun `aucune hauteur de banniere en dur`() {
        assertWithMessage("hauteur ou rapport en dur près d'une bannière : déclarer la SURFACE (`Modifier.entityBanner`), jamais une cote")
            .that(literalHeights(production)).isEmpty()
    }

    @Test
    fun `aucune morsure d'avatar faite a la main chez un hote`() {
        assertWithMessage("morsure en dur : lire `entityBannerBite(avatar)` ou `entityBannerAvatarOverlap(avatar)` (la loi)")
            .that(literalBites(production)).isEmpty()
    }

    @Test
    fun `aucune cote de banniere ne se declare en nombre, ou que ce soit`() {
        assertWithMessage("cote de bannière déclarée en nombre : la lire dans EntityBannerLayout (la loi), ou l'inscrire avec sa raison")
            .that(namedDimensions(production)).isEmpty()
    }

    @Test
    fun `la loi generee n'a qu'un appelant, la projection`() {
        assertThat(lawCallers(production)).containsExactly(PROJECTION)
    }

    @Test
    fun `les hauteurs nommees du kit K27 et K28 sont des points de la loi`() {
        fun named(path: String, name: String): Float {
            val recipe = production.single { it.path == path }.text
            return Regex("""const val $name: Double = (\d+(?:\.\d+)?)""").find(recipe)?.groupValues?.get(1)?.toFloat()
                ?: error("$name introuvable dans $path")
        }
        val bar = EntityBannerLayout.minHeight(EntityBannerSurface.CARD)
        val hero = EntityBannerLayout.height(EntityBannerSurface.HERO, REFERENCE_PHONE_WIDTH)

        assertThat(named(KIT_RECIPE, "HEIGHT_BAR")).isEqualTo(bar)
        assertThat(named(KIT_RECIPE, "HEIGHT_CARD")).isEqualTo(EntityBannerLayout.height(EntityBannerSurface.CARD, REFERENCE_PHONE_WIDTH))
        assertThat(named(KIT_RECIPE, "HEIGHT_HERO")).isEqualTo(hero)
        assertThat(named(KIT_HERO_RECIPE, "COLLAPSED_HEIGHT")).isEqualTo(bar)
        assertThat(named(KIT_HERO_RECIPE, "EXPANDED_HEIGHT")).isEqualTo(hero)
    }

    @Test
    fun `la garde PEUT tomber - une cote, un rapport ou une morsure en dur chez un hote sont vus`() {
        fun planted(text: String): List<Source> = listOf(Source("feature/planted/src/main/kotlin/Planted.kt", text))
        val painted = "AsyncImage(model = user.banner, contentDescription = null)"

        assertThat(lawlessHosts(planted(painted))).containsExactly("feature/planted/src/main/kotlin/Planted.kt")
        assertThat(lawlessHosts(planted("CommunityBanner(community.banner, accent, Modifier.fillMaxWidth())"))).hasSize(1)
        assertThat(literalHeights(planted("Box(Modifier.fillMaxWidth().height(120.dp)) {\n    $painted\n}"))).hasSize(1)
        assertThat(literalHeights(planted("$painted\nBox(Modifier.fillMaxWidth().aspectRatio(3f))"))).hasSize(1)
        assertThat(literalHeights(planted("$painted\nSkeletonShape(height = 120.dp)"))).hasSize(1)
        assertThat(literalBites(planted("$painted\n\n\n\nColumn(Modifier.offset(y = (-40).dp)) { }"))).hasSize(1)
        assertThat(literalBites(planted("$painted\n\n\n\nBox(Modifier.height(AvatarSize / 2))"))).hasSize(1)
        assertThat(literalBites(planted("$painted\n\n\n\nval shift = (LogoSide * 0.45f).roundToPx()"))).hasSize(1)
        assertThat(namedDimensions(planted("private val BannerHeight = 112.dp"))).hasSize(1)
        assertThat(namedDimensions(planted("const val EXPANDED_BANNER_DP: Float = 130f"))).hasSize(1)
        assertThat(namedDimensions(planted("private const val BANNER_ASPECT = 3f"))).hasSize(1)
        assertThat(namedDimensions(planted("ProfileHeader(bannerHeight = 120.dp)"))).hasSize(1)
        assertThat(lawCallers(planted("val height = EntityBanner.resolve(EntityBannerSurface.CARD, width).height"))).hasSize(1)
    }

    @Test
    fun `la garde laisse passer une lecture de la loi, une cote loin d'une banniere et un bandeau qui n'est pas une cote`() {
        fun planted(text: String): List<Source> = listOf(Source("feature/planted/src/main/kotlin/Planted.kt", text))
        val lawful = "AsyncImage(model = user.banner, modifier = Modifier.fillMaxWidth().entityBanner(EntityBannerSurface.CARD))"

        assertThat(lawlessHosts(planted(lawful))).isEmpty()
        assertThat(lawlessHosts(planted("Text(stringResource(R.string.offline_banner))"))).isEmpty()
        assertThat(literalHeights(planted("$lawful\n\n\n\nSpacer(Modifier.height(12.dp))"))).isEmpty()
        assertThat(literalHeights(planted("/** Une bannière de 120.dp, autrefois : .height(120.dp). */\n$lawful"))).isEmpty()
        assertThat(literalHeights(planted("Box(Modifier.height(48.dp)) { OfflineBanner() }"))).isEmpty()
        assertThat(literalBites(planted("$lawful\nColumn(Modifier.entityBannerBite(AvatarSize)) { }"))).isEmpty()
        assertThat(literalBites(planted("$lawful\nBox(Modifier.offset(x = 8.dp, y = 8.dp))"))).isEmpty()
        assertThat(namedDimensions(planted("private val BannerRadius = 16.dp\nprivate const val BANNER_ALPHA = 0.6f"))).isEmpty()
        assertThat(namedDimensions(planted("val bannerHeight = EntityBannerLayout.height(surface, width)"))).isEmpty()
        assertThat(lawCallers(planted("val height = EntityBannerLayout.height(EntityBannerSurface.CARD, width)"))).isEmpty()
    }

    @Test
    fun `aucune exemption perimee - chaque entree des registres designe encore quelque chose`() {
        val hostPaths = hosts(production).map { it.path }.toSet()
        val heights = hits(guarded(production), LITERAL_HEIGHT, near = true).toSet()
        val named = hits(production, NAMED_DIMENSION, near = false).toSet()

        assertWithMessage("bloc exempté qui ne peint plus de bannière").that(notABannerBlock.keys.filterNot { it in hostPaths }).isEmpty()
        assertWithMessage("hauteur exemptée qui n'existe plus").that(notABannerHeight.keys.filterNot { it in heights }).isEmpty()
        assertWithMessage("cote exemptée qui n'existe plus").that(notAnEntityBanner.keys.filterNot { it in named }).isEmpty()
    }

    private companion object {
        const val PROJECTION = "core/model/src/main/kotlin/me/meeshy/sdk/model/banner/EntityBannerLayout.kt"
        const val KIT_RECIPE = "sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit/MeeshyLivingBannerRecipe.kt"
        const val KIT_HERO_RECIPE = "sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit/MeeshyCollapsingHeroRecipe.kt"
        const val GENERATED_LAW_CALL = "EntityBanner.resolve("
        const val REFERENCE_PHONE_WIDTH = 390f
        const val NEAR = 2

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
            val root = androidRoot()
            root.walkTopDown()
                .onEnter { it.name !in SKIPPED_DIRECTORIES }
                .filter { it.isFile && it.extension == "kt" && "/src/main/" in it.invariantSeparatorsPath }
                .map { Source(it.relativeTo(root).invariantSeparatorsPath, it.readText()) }
                .toList()
        }

        val BLOCK_COMMENT = Regex("""(?ms)^[ \t]*/\*.*?\*/""")
        val LINE_COMMENT = Regex("""(^|\s)//.*$""")
        val BANNER_WORD = Regex("""(?i)banner""")

        /** Qui peint une image, et d'où vient une image de bannière : les deux dans un même fichier font un hôte. */
        val IMAGE_PAINTER = Regex("""\b(?:AsyncImage|MeeshyAsyncImage|SubcomposeAsyncImage|rememberAsyncImagePainter)\(|\bdrawBitmap\(""")
        val BANNER_SOURCE = Regex("""\bbannerUrl\b|\.banner\b|\bbannerPhoto\b|\bProfileBannerPaint\.Photo\b""")

        /** Les blocs qui peignent une bannière à la taille de leur hôte, et le modificateur de la loi lui-même. */
        val BANNER_BLOCK = Regex(
            """\b(?:BannerDesignView|BannerFrameView|CommunityBanner|FriendSuggestionBanner|MeeshyLivingBanner)\(|\.entityBanner\(""",
        )

        val READS_THE_LAW = Regex("""\bEntityBannerLayout\b|\.entityBanner\(""")

        /** `.height(120.dp)`, `.heightIn(min = 96.dp)`, `.aspectRatio(3f)`, `height = 120.dp`. */
        val LITERAL_HEIGHT = Regex(
            """\.(?:height|heightIn|requiredHeight|requiredHeightIn)\((?:\s*\w+\s*=)?\s*\d|\.aspectRatio\((?:\s*\w+\s*=)?\s*\d|\bheight\s*=\s*\d""",
        )

        /** `offset(y = (-40).dp)`, `AvatarSize / 2`, `LogoSide * 0.45f`. */
        val LITERAL_BITE = Regex(
            """\boffset\(\s*y\s*=\s*\(?-?\d|(?i:\b\w*(?:avatar|logo)\w*)(?:\.value)?\s*(?:/\s*2(?:f|\.0f?)?\b|\*\s*\d*\.\d+f?)""",
        )

        /** `BannerHeight = 112.dp`, `EXPANDED_BANNER_DP: Float = 130f`, `BANNER_ASPECT = 3f`, `bannerHeight = 120.dp`. */
        val NAMED_DIMENSION = Regex(
            """(?i)\b\w*banner(?:_?(?:height|h|dp|aspect|ratio|min|max|size))*\s*(?::\s*[\w.<>?]+)?\s*=\s*\(?-?\d""",
        )
    }
}
