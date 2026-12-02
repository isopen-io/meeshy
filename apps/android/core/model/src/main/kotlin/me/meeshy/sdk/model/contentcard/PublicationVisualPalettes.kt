package me.meeshy.sdk.model.contentcard

/** Un arrêt du dégradé de fond, posé à [offset] (0…1) le long de l'axe à 160°. */
data class PublicationVisualStop(val offset: Double, val color: String)

/**
 * Ce que le visuel d'une publication peint pour une palette : le dégradé du fond, la lueur (`rgba(...)` posée en haut à
 * droite, ou `null`), l'encre du texte et l'accent du décor. [isDark] : le schéma de la palette.
 */
data class PublicationVisualPaletteColors(
    val id: PublicationVisualPalette,
    val name: String,
    val isDark: Boolean,
    val background: List<PublicationVisualStop>,
    val glow: String?,
    val ink: String,
    val accent: String,
)

/**
 * **Les couleurs des 14 palettes d'Imager** (#21166, #21165), dans l'ordre de la graine. Android n'a pas d'autre
 * catalogue Imager : cette table recopie `packages/shared/fixtures/publication-visual-palettes.json` (lui-même régénéré
 * depuis `PUBLICATION_VISUAL_PALETTE_COLORS`, jumelle gardée du web et d'iOS) SOUS TÉMOIN —
 * `PublicationVisualSeedVectorParityTest` rougit dès qu'une teinte diverge du fichier partagé.
 */
object PublicationVisualPalettes {
    val all: List<PublicationVisualPaletteColors> = listOf(
        PublicationVisualPaletteColors(
            id = PublicationVisualPalette.AURORE,
            name = "Aurore",
            isDark = true,
            background = listOf(PublicationVisualStop(0.0, "#1B1340"), PublicationVisualStop(0.55, "#2A1B5C"), PublicationVisualStop(1.0, "#0E0A24")),
            glow = "rgba(236, 72, 153, 0.28)",
            ink = "#FFFFFF",
            accent = "#A78BFA",
        ),
        PublicationVisualPaletteColors(
            id = PublicationVisualPalette.MINUIT,
            name = "Minuit",
            isDark = true,
            background = listOf(PublicationVisualStop(0.0, "#0B1020"), PublicationVisualStop(1.0, "#111827")),
            glow = "rgba(59, 130, 246, 0.22)",
            ink = "#FFFFFF",
            accent = "#60A5FA",
        ),
        PublicationVisualPaletteColors(
            id = PublicationVisualPalette.LAGON,
            name = "Lagon",
            isDark = true,
            background = listOf(PublicationVisualStop(0.0, "#042F2E"), PublicationVisualStop(1.0, "#0F766E")),
            glow = "rgba(45, 212, 191, 0.25)",
            ink = "#FFFFFF",
            accent = "#5EEAD4",
        ),
        PublicationVisualPaletteColors(
            id = PublicationVisualPalette.BRAISE,
            name = "Braise",
            isDark = true,
            background = listOf(PublicationVisualStop(0.0, "#1C0A05"), PublicationVisualStop(0.6, "#431407"), PublicationVisualStop(1.0, "#7C2D12")),
            glow = "rgba(251, 146, 60, 0.3)",
            ink = "#FFFFFF",
            accent = "#FB923C",
        ),
        PublicationVisualPaletteColors(
            id = PublicationVisualPalette.FORET,
            name = "Forêt",
            isDark = true,
            background = listOf(PublicationVisualStop(0.0, "#052E16"), PublicationVisualStop(1.0, "#14532D")),
            glow = "rgba(132, 204, 22, 0.2)",
            ink = "#FFFFFF",
            accent = "#A3E635",
        ),
        PublicationVisualPaletteColors(
            id = PublicationVisualPalette.VELOURS,
            name = "Velours",
            isDark = true,
            background = listOf(PublicationVisualStop(0.0, "#3B0764"), PublicationVisualStop(1.0, "#701A75")),
            glow = "rgba(244, 114, 182, 0.3)",
            ink = "#FFFFFF",
            accent = "#F0ABFC",
        ),
        PublicationVisualPaletteColors(
            id = PublicationVisualPalette.ARDOISE,
            name = "Ardoise",
            isDark = true,
            background = listOf(PublicationVisualStop(0.0, "#18181B"), PublicationVisualStop(1.0, "#27272A")),
            glow = null,
            ink = "#FFFFFF",
            accent = "#E4E4E7",
        ),
        PublicationVisualPaletteColors(
            id = PublicationVisualPalette.EDITORIAL,
            name = "Éditorial",
            isDark = false,
            background = listOf(PublicationVisualStop(0.0, "#FBF8F1"), PublicationVisualStop(1.0, "#F1EADB")),
            glow = null,
            ink = "#1C1917",
            accent = "#1C1917",
        ),
        PublicationVisualPaletteColors(
            id = PublicationVisualPalette.MANUSCRIT,
            name = "Manuscrit",
            isDark = false,
            background = listOf(PublicationVisualStop(0.0, "#FFF4E0"), PublicationVisualStop(1.0, "#FDE2C3")),
            glow = "rgba(251, 146, 60, 0.22)",
            ink = "#3B2314",
            accent = "#EA580C",
        ),
        PublicationVisualPaletteColors(
            id = PublicationVisualPalette.NEIGE,
            name = "Neige",
            isDark = false,
            background = listOf(PublicationVisualStop(0.0, "#FFFFFF"), PublicationVisualStop(1.0, "#F1F5F9")),
            glow = null,
            ink = "#0F172A",
            accent = "#6366F1",
        ),
        PublicationVisualPaletteColors(
            id = PublicationVisualPalette.PECHE,
            name = "Pêche",
            isDark = false,
            background = listOf(PublicationVisualStop(0.0, "#FFE4E6"), PublicationVisualStop(1.0, "#FECDD3")),
            glow = "rgba(255, 255, 255, 0.5)",
            ink = "#4C0519",
            accent = "#E11D48",
        ),
        PublicationVisualPaletteColors(
            id = PublicationVisualPalette.MENTHE,
            name = "Menthe",
            isDark = false,
            background = listOf(PublicationVisualStop(0.0, "#ECFDF5"), PublicationVisualStop(1.0, "#D1FAE5")),
            glow = null,
            ink = "#064E3B",
            accent = "#10B981",
        ),
        PublicationVisualPaletteColors(
            id = PublicationVisualPalette.CITRON,
            name = "Citron",
            isDark = false,
            background = listOf(PublicationVisualStop(0.0, "#FEFCE8"), PublicationVisualStop(1.0, "#FEF08A")),
            glow = null,
            ink = "#422006",
            accent = "#CA8A04",
        ),
        PublicationVisualPaletteColors(
            id = PublicationVisualPalette.LAVANDE,
            name = "Lavande",
            isDark = false,
            background = listOf(PublicationVisualStop(0.0, "#F5F3FF"), PublicationVisualStop(1.0, "#DDD6FE")),
            glow = "rgba(255, 255, 255, 0.45)",
            ink = "#2E1065",
            accent = "#7C3AED",
        ),
    )

    fun of(palette: PublicationVisualPalette): PublicationVisualPaletteColors = all[palette.ordinal]
}
