import SwiftUI

public nonisolated struct MeeshyColors {

    // MARK: - Brand Indigo Scale

    public static let indigo50 = Color(hex: "EEF2FF")
    public static let indigo100 = Color(hex: "E0E7FF")
    public static let indigo200 = Color(hex: "C7D2FE")
    public static let indigo300 = Color(hex: "A5B4FC")
    public static let indigo400 = Color(hex: "818CF8")
    public static let indigo500 = Color(hex: "6366F1")
    public static let indigo600 = Color(hex: "4F46E5")
    public static let indigo700 = Color(hex: "4338CA")
    public static let indigo800 = Color(hex: "3730A3")
    public static let indigo900 = Color(hex: "312E81")
    public static let indigo950 = Color(hex: "1E1B4B")

    // MARK: - Plateau du composer (O6)
    //
    // Les deux teintes que la rampe indigo ne couvrait pas. Le plateau du
    // composer est un fond CHOISI par l'auteur, et un fond choisi doit rester
    // un jeton : un `Color.black` local dans la vue échapperait au design
    // system et aux mesures de contraste qui le gardent lisible.
    //
    // `violet950` vient de la même provenance que la rampe indigo (Tailwind),
    // pour que les trois teintes se lisent comme une famille et non comme trois
    // décisions séparées.

    public static let plateauNoir = Color(hex: "000000")
    public static let violet950 = Color(hex: "2E1065")

    // MARK: - Additional Brand Accents

    public static let purple500 = Color(hex: "A855F7")
    public static let purple600 = Color(hex: "8B5CF6")
    public static let purple700 = Color(hex: "B24BF3")

    // MARK: - Semantic Aliases

    public static let brandPrimary = indigo500
    public static let brandDeep = indigo700
    
    // MARK: - Neutral Scale
    
    public static let neutral400 = Color(hex: "9CA3AF")
    public static let neutral500 = Color(hex: "6B7280")
    public static let neutral600 = Color(hex: "4B5563")

    // MARK: - Brand Hex Strings (for accentColor parameters)

    public static let brandPrimaryHex = "6366F1"
    public static let brandDeepHex = "4338CA"

    // MARK: - Semantic State Colors

    public static let success = Color(hex: "34D399")
    public static let error = Color(hex: "F87171")
    public static let warning = Color(hex: "FBBF24")
    public static let info = Color(hex: "60A5FA")
    public static let readReceipt = indigo400
    public static let pinnedBlue = Color(hex: "3B82F6")

    /// Variante sombre du rouge sémantique — fond du badge de non-lus en dark mode.
    public static let errorDark = Color(hex: "991B1B")

    // MARK: - Semantic Tonal Variants (gradient stops; Tailwind scale coherent with the 400-base semantics)

    /// red-300 — stop clair des gradients d'erreur.
    public static let errorSoft = Color(hex: "FCA5A5")
    /// red-500 — stop appuyé des gradients d'erreur (boutons).
    public static let errorStrong = Color(hex: "EF4444")
    /// Le rouge d'alerte comme ENCRE sur un fond CLAIR (#9121) : `error`
    /// (`F87171`) n'y tient que 2,77:1 sur blanc — sous les 3:1 d'une icône.
    /// Même valeur que `--color-danger` du schéma clair web
    /// (`packages/design-tokens/light.css`), qui tient la même barre.
    public static let errorInk = Color(hex: "C81E1E")
    /// emerald-500 — stop appuyé des gradients de succès.
    public static let successDeep = Color(hex: "10B981")
    /// L'ambre comme ENCRE sur un fond CLAIR (#25800) : `warning` (`FBBF24`)
    /// y tient 1,7:1 ; amber-700 y tient 5,0:1.
    public static let warningInk = Color(hex: warningInkHex)
    /// Le vert comme ENCRE sur un fond CLAIR (#25800) : `success` (`34D399`)
    /// y tient 1,9:1 ; emerald-700 y tient 5,5:1.
    public static let successInk = Color(hex: successInkHex)

    // MARK: - Semantic Hex Strings (for tint parameters, e.g. ThemeManager.surfaceGradient)

    public static let successHex = "34D399"
    public static let errorHex = "F87171"
    public static let errorInkHex = "C81E1E"
    public static let warningHex = "FBBF24"
    public static let warningInkHex = "B45309"
    public static let successInkHex = "047857"
    public static let infoHex = "60A5FA"
    public static let neutral500Hex = "6B7280"
    public static let indigo50Hex = "EEF2FF"
    public static let indigo300Hex = "A5B4FC"
    public static let indigo400Hex = "818CF8"
    public static let indigo600Hex = "4F46E5"
    public static let indigo900Hex = "312E81"
    public static let purple500Hex = "A855F7"

    // MARK: - Feature Accents (link management surfaces: tracking, share, community)
    //
    // Each link surface keeps a distinct accent for differentiation, but every
    // accent resolves to the Indigo scale or a semantic color — no off-brand hex.

    public static let trackingAccent = indigo600
    public static let trackingAccentHex = "4F46E5"
    public static let shareAccent = indigo400
    public static let shareAccentHex = "818CF8"
    public static let communityAccent = warning
    public static let communityAccentHex = warningHex

    // MARK: - États d'un message dans le fil (#7599)
    //
    // UN code couleur pour les deux plateformes : l'état se lit par sa teinte
    // avant tout texte, et le texte ne sert plus qu'au lecteur d'écran. Dérivé
    // vers `packages/design-tokens/ios.css` (`--ios-state-*`) : le web lit la
    // même table au lieu de la recopier. Chaque teinte ne dit qu'UN état — le
    // rouge d'erreur ne peint plus un éphémère, l'indigo ne peint plus un flou.

    /// Vue unique pas encore ouverte — pictogramme PLEIN.
    public static let stateViewOnce = Color(hex: "6366F1")
    /// Vue unique ouverte — pictogramme en CONTOUR, atténué (#7579).
    public static let stateOpened = Color(hex: "9CA3AF")
    /// Éphémère : la flamme, et le décompte de la dernière minute.
    public static let stateEphemeral = Color(hex: "F97316")
    /// Flou, masqué.
    public static let stateConcealed = Color(hex: "6B7280")
    /// Échec d'envoi.
    public static let stateFailed = Color(hex: "EF4444")

    public static let stateViewOnceHex = "6366F1"
    public static let stateOpenedHex = "9CA3AF"
    public static let stateEphemeralHex = "F97316"
    public static let stateConcealedHex = "6B7280"
    public static let stateFailedHex = "EF4444"

    // MARK: - Monnaie (#6427)
    //
    // L'ARGENT de la pièce Meesh. Une Meesh est une monnaie : son glyphe dit
    // « pièce », et sa couleur « métal », là où l'ambre de l'entrée dit
    // « récompense à saisir ». Un gris ardoise clair plutôt qu'un gris neutre :
    // la pointe de bleu est ce qui fait lire du métal et non du plastique, sur
    // le verre clair comme sur le fond sombre.

    public static let meeshSilver = Color(hex: "A8B1BF")
    public static let meeshSilverHex = "A8B1BF"

    // MARK: - Teintes franches hors marque (#8877)

    public static let blue500 = Color(hex: "3B82F6")
    public static let orange500 = Color(hex: "F97316")
    public static let amber500 = Color(hex: "F59E0B")

    public static let blue500Hex = "3B82F6"
    public static let orange500Hex = "F97316"
    public static let amber500Hex = "F59E0B"

    // MARK: - Teintes des publications sur la carte (#21324)

    /// Post, réel, story : choisies hors du vert, de l'ambre et du rouge, qui disent déjà Ami, Proche et Sang.
    public static let publicationPostHex = "6366F1"
    public static let publicationReelHex = "EC4899"
    public static let publicationStoryHex = "22D3EE"
    /// Une zone sous l'effectif minimal : ni type ni compte, donc aucune teinte de type.
    public static let publicationNeutralHex = "9CA3AF"

    public static let publicationPost = Color(hex: publicationPostHex)
    public static let publicationReel = Color(hex: publicationReelHex)
    public static let publicationStory = Color(hex: publicationStoryHex)

    // MARK: - Teintes de tuile (#8877)

    public static let tileCoral = Color(hex: "FF6B6B")
    public static let tileSaffron = Color(hex: "F8B500")
    public static let tileBlue = Color(hex: "3498DB")
    public static let tileAmethyst = Color(hex: "9B59B6")
    public static let tileSky = Color(hex: "45B7D1")
    public static let tileEmerald = Color(hex: "2ECC71")
    public static let tileTeal = Color(hex: "4ECDC4")
    public static let tileCyan = Color(hex: "08D9D6")
    public static let tileRose = Color(hex: "FF2E63")

    public static let tileCoralHex = "FF6B6B"
    public static let tileSaffronHex = "F8B500"
    public static let tileBlueHex = "3498DB"
    public static let tileAmethystHex = "9B59B6"
    public static let tileSkyHex = "45B7D1"
    public static let tileEmeraldHex = "2ECC71"
    public static let tileTealHex = "4ECDC4"
    public static let tileCyanHex = "08D9D6"
    public static let tileRoseHex = "FF2E63"

    // MARK: - Plans nommés (#8877)

    public static let surfaceDarkBase = Color(hex: "09090B")
    public static let surfaceDarkDeep = Color(hex: "0F0D19")
    public static let surfaceDarkRaised = Color(hex: "13111C")
    public static let surfaceDarkInput = Color(hex: "16142A")
    public static let surfaceLightRaised = Color(hex: "F8F7FF")
    public static let surfaceLightMist = Color(hex: "FAFAFF")
    public static let surfaceLightInput = Color(hex: "F5F3FF")

    // MARK: - Accent neutre d'un profil bloqué (#8877)

    public static let blockedNeutral = Color(hex: "888888")
    public static let blockedNeutralHex = "888888"

    // MARK: - Chrome posé sur un média plein écran (#8878)
    //
    // Les noms des vues iOS, ALIAS de l'échelle `onMedia` / `scrim` ci-dessus
    // (#8879) : une seule valeur par couleur, dérivée vers le web.

    public static let mediaChromeForeground = onMedia
    public static let mediaChromeSecondary = onMediaSecondary
    public static let mediaChromeTertiary = onMediaMuted
    public static let mediaChromeFill = mediaBackdrop.opacity(0.35)
    public static let mediaScrim = scrim

    public static let mediaScrimTop = LinearGradient(
        colors: [Color.black.opacity(0.55), Color.black.opacity(0)],
        startPoint: .top, endPoint: .bottom
    )

    public static let mediaScrimBottom = LinearGradient(
        colors: [Color.black.opacity(0), Color.black.opacity(0.55)],
        startPoint: .top, endPoint: .bottom
    )

    // MARK: - Chrome posé sur un média (#8879)
    //
    // Une visionneuse plein écran (image d'un commentaire, média d'une
    // conversation, story, réel) est TOUJOURS sombre, quel que soit le schéma :
    // ses contrôles s'écrivent en blanc sur un voile noir. Les vues les
    // portaient en littéral (`.white.opacity(0.85)`, `Color.black.opacity(0.5)`
    // — plus de trois cents sites) ; l'échelle est nommée ici, FERMÉE, et
    // dérivée vers `packages/design-tokens/ios.css` (`--ios-on-media*`,
    // `--ios-media-*`, `--ios-scrim*`) pour que le web lise la même.

    /// L'encre d'un contrôle ou d'un texte posé sur un média.
    public static let onMedia = Color(hex: "FFFFFF")
    /// Texte secondaire sur un média (horodatage, sous-titre).
    public static let onMediaSecondary = onMedia.opacity(0.85)
    /// Texte discret sur un média (compteur, méta).
    public static let onMediaMuted = onMedia.opacity(0.7)
    /// Remplissage d'un bouton ou d'une puce posé sur un média.
    public static let mediaFill = onMedia.opacity(0.15)
    /// Filet d'un contrôle posé sur un média.
    public static let mediaHairline = onMedia.opacity(0.2)
    /// Le fond d'une visionneuse plein écran.
    public static let mediaBackdrop = Color(hex: "000000")
    /// Le jaune de la piste de coupe : ses poignées, son liseré, la durée gardée.
    /// ALIAS de `warning` — une seule valeur ; le miroir CSS (`--ios-media-trim`)
    /// et son jumeau Android (`MediaTrim`) arrivent avec les lots Android et web du kit.
    public static let mediaTrim = warning
    /// Le jaune de la ligne d'aimantation engagée (K23) : ALIAS de `warning`, la
    /// même valeur que `mediaTrim` — la frise (K22) le lira aussi. Les miroirs
    /// (`--ios-media-snap`, `MediaSnap`) arrivent avec les lots Android et web.
    public static let mediaSnap = warning
    /// Voile léger : dégradé sous le chrome, disque derrière une icône.
    public static let scrimSoft = mediaBackdrop.opacity(0.3)
    /// Voile régulier : sous un texte posé sur un média.
    public static let scrim = mediaBackdrop.opacity(0.5)
    /// Voile appuyé : ce qui assombrit un média derrière une feuille.
    public static let scrimStrong = mediaBackdrop.opacity(0.7)

    /// L'encre posée sur un APLAT de couleur — marque, accent de
    /// conversation — : le blanc des boutons pleins.
    public static let onBrand = Color(hex: "FFFFFF")

    /// Fond du badge de compteur de messages non lus, thématisé.
    /// Light : rouge vif (`error`). Dark : rouge foncé (`errorDark`).
    public static func unreadBadgeBackground(isDark: Bool) -> Color {
        isDark ? errorDark : error
    }

    // MARK: - Theme-Aware Text & Surface Tokens
    //
    // Miroirs statiques des tokens canoniques de ThemeManager, pour les leaf
    // views qui reçoivent `isDark: Bool` en primitive (règle Zero Unnecessary
    // Re-render : pas d'@ObservedObject sur un singleton dans une cellule de
    // liste). ThemeManager délègue à ces fonctions — les valeurs n'existent
    // qu'ici.

    public static func textPrimary(isDark: Bool) -> Color {
        isDark ? indigo50 : indigo950
    }

    /// D-18 bis (#5625) — la variante CLAIRE, `indigo700
    /// .opacity(0.6)`, mesurait **2,70–3,12:1** selon le fond (composition
    /// alpha PUIS luminance WCAG, même loi que `textMuted` ci-dessous) : sous
    /// AA texte normal (4,5:1) sur CHAQUE fond clair déclaré, y compris le
    /// fond de rangée le plus fréquent (`backgroundSecondary` `#F8F7FF`,
    /// mesure `apps/web` : 2,70:1 sur une rangée en sourdine, 2,80–3,12:1
    /// ailleurs). La variante SOMBRE (`indigo300`, opaque) n'était pas en
    /// cause (14,05:1 mesuré) — seule la CLAIRE est touchée, comme pour D-18.
    /// Relevée à `indigo700.opacity(0.8)` — le MÊME cran minimal que
    /// `textMuted(isDark: false)`, calculé par la même méthode sur les mêmes
    /// deux fonds clairs déclarés les plus sombres du thème (0.79 échoue sur
    /// `backgroundTertiary` à 4,496:1) : **4,76:1** sur `backgroundSecondary`
    /// `#F8F7FF`, **4,60:1** sur `backgroundTertiary` `#EEF2FF`. Les deux
    /// jetons partagent désormais la même couleur en clair — ils gardent des
    /// RÔLES distincts (texte secondaire vs méta discrète), ce n'est ni un
    /// alias ni une fusion de fonctions.
    public static func textSecondary(isDark: Bool) -> Color {
        isDark ? indigo300 : indigo700.opacity(0.8)
    }

    /// D-18 — `indigo500.opacity(0.4)`/`indigo400.opacity(0.5)`
    /// (valeurs d'origine) mesuraient **1,67:1 en clair et 2,46:1 en sombre**
    /// contre `backgroundSecondary`/le fond ambiant (composition alpha PUIS
    /// luminance WCAG, même loi que Q142-a) — les DEUX thèmes étaient sous
    /// AA texte normal (4,5:1), pas seulement le clair consigné par le
    /// finding initial (la mesure prime : le sombre a été re-mesuré rouge
    /// ici, D-18 corrigé en conséquence). Assombri/opacifié au cran minimal
    /// qui passe, dans la MÊME famille indigo (jamais un gris neutre) :
    /// `indigo700.opacity(0.8)` clair (**4,76:1** sur `backgroundSecondary`
    /// `#F8F7FF`, **4,60:1** sur `backgroundTertiary` `#EEF2FF` — les deux
    /// fonds clairs déclarés les plus sombres du thème) et
    /// `indigo300.opacity(0.7)` sombre (**5,13:1** sur `backgroundSecondary`
    /// `#13111C`, **4,65:1** sur `backgroundTertiary` `#1E1B4B` — le fond
    /// sombre déclaré le plus clair, donc le pire cas pour du texte clair).
    /// Verrouillé par `TextMutedContrastAATests` (`MeeshyTests`).
    public static func textMuted(isDark: Bool) -> Color {
        isDark ? indigo300.opacity(0.7) : indigo700.opacity(0.8)
    }

    /// Fond PRIMAIRE de l'app — le blanc/noir sur lequel les écrans plats
    /// posent leur contenu. Il vivait uniquement en propriété d'instance de
    /// `ThemeManager` (qui délègue désormais ici, comme il le fait déjà pour
    /// `backgroundSecondary`) : une vue sans accès au thème observé, mais qui
    /// connaît son `isDark`, ne pouvait pas le nommer sans recopier les deux
    /// hexadécimaux.
    public static func backgroundPrimary(isDark: Bool) -> Color {
        isDark ? Color(hex: "09090B") : Color(hex: "FFFFFF")
    }

    public static func backgroundSecondary(isDark: Bool) -> Color {
        isDark ? Color(hex: "13111C") : Color(hex: "F8F7FF")
    }

    // MARK: - Inline Entity Tints (@mention / #hashtag)
    //
    // Teintes des entités inline rendues par `MessageTextRenderer` — mêmes
    // valeurs partout (bulles, posts, commentaires, reels, moods) pour que
    // « une mention » ait UNE identité visuelle dans tout le produit.
    //
    // Elles sont THÉMATISÉES : la teinte unique historique (`indigo400`,
    // `#818CF8`) ne contraste qu'à 2.98:1 sur le fond clair `#FFFFFF` — sous le
    // seuil WCAG AA (4.5:1). Chaque variante ci-dessous passe AA dans SON mode
    // (le `.system` du réglage de thème est déjà résolu en light/dark par
    // `ThemeManager.mode` / `colorScheme` chez l'appelant — pas de 3e branche).

    /// Teinte d'une mention `@user` — lien tappable, la plus prononcée des deux.
    /// Light : `indigo600` (6.3:1 sur `#FFFFFF`). Dark : `indigo300` (9.9:1 sur `#09090B`).
    public static func mentionColor(isDark: Bool) -> Color {
        isDark ? indigo300 : indigo600
    }

    /// Teinte d'un hashtag `#tag` — décoratif (non tappable), volontairement un
    /// cran plus sourd que la mention pour rester distinguable d'elle ET du
    /// lien d'accent, sans quitter la rampe indigo de marque.
    /// Light : `indigo800` (9.9:1 sur `#FFFFFF`). Dark : `indigo400` (6.6:1 sur `#09090B`).
    public static func hashtagColor(isDark: Bool) -> Color {
        isDark ? indigo400 : indigo800
    }

    // MARK: - Voiles adaptatifs (#8877)

    public static func surfaceFill(isDark: Bool) -> Color {
        isDark ? Color.white.opacity(0.06) : Color.black.opacity(0.04)
    }

    public static func controlFill(isDark: Bool) -> Color {
        isDark ? Color.white.opacity(0.1) : Color.black.opacity(0.05)
    }

    public static func hairline(isDark: Bool) -> Color {
        isDark ? Color.white.opacity(0.08) : Color.black.opacity(0.05)
    }

    // MARK: - Brand Gradient (The Signature)

    public static let brandGradient = LinearGradient(
        colors: [indigo500, indigo700],
        startPoint: .topLeading, endPoint: .bottomTrailing
    )

    public static let brandGradientLight = LinearGradient(
        colors: [indigo400, indigo500],
        startPoint: .topLeading, endPoint: .bottomTrailing
    )

    public static let brandGradientSubtle = LinearGradient(
        colors: [indigo300.opacity(0.3), indigo500.opacity(0.3)],
        startPoint: .topLeading, endPoint: .bottomTrailing
    )

    public static let avatarRingGradient = LinearGradient(
        colors: [indigo500, indigo400, indigo500],
        startPoint: .topLeading, endPoint: .bottomTrailing
    )

    public static let accentGradient = LinearGradient(
        colors: [indigo600, indigo500, indigo400],
        startPoint: .topLeading, endPoint: .bottomTrailing
    )

    // MARK: - Theme-Aware Gradients

    public static func mainBackgroundGradient(isDark: Bool) -> LinearGradient {
        isDark ?
            LinearGradient(
                colors: [Color(hex: "09090B"), Color(hex: "13111C"), Color(hex: "1E1B4B")],
                startPoint: .topLeading, endPoint: .bottomTrailing
            ) :
            LinearGradient(
                colors: [Color(hex: "FFFFFF"), Color(hex: "F8F7FF"), Color(hex: "EEF2FF")],
                startPoint: .topLeading, endPoint: .bottomTrailing
            )
    }

    public static func glassBorderGradient(isDark: Bool) -> LinearGradient {
        isDark ?
            LinearGradient(
                colors: [indigo400.opacity(0.3), indigo700.opacity(0.1)],
                startPoint: .topLeading, endPoint: .bottomTrailing
            ) :
            LinearGradient(
                colors: [indigo900.opacity(0.08), indigo700.opacity(0.03)],
                startPoint: .topLeading, endPoint: .bottomTrailing
            )
    }

    // MARK: - Material

    public static let glassFill = Material.ultraThin

    // MARK: - Legacy Aliases (backward compatibility — migrate to Indigo scale)
    //
    // These map old color names to the new Indigo-based palette.
    // New code MUST use the Indigo scale (indigo50–indigo950) or semantic names.
    // These aliases will be removed in a future release.

    @available(*, deprecated, renamed: "indigo500")
    public static let pink = indigo500
    @available(*, deprecated, renamed: "error")
    public static let coral = error
    @available(*, deprecated, renamed: "indigo400")
    public static let cyan = indigo400
    @available(*, deprecated, renamed: "indigo600")
    public static let purple = indigo600
    @available(*, deprecated, renamed: "indigo900")
    public static let deepPurple = indigo900
    @available(*, deprecated, renamed: "indigo950")
    public static let darkBlue = indigo950
    @available(*, deprecated, renamed: "success")
    public static let green = success
    @available(*, deprecated, renamed: "warning")
    public static let orange = warning
    @available(*, deprecated, renamed: "indigo300")
    public static let teal = indigo300
    @available(*, deprecated, renamed: "info")
    public static let infoBlue = info

    @available(*, deprecated, renamed: "brandGradient")
    public static let primaryGradient = brandGradient
}
