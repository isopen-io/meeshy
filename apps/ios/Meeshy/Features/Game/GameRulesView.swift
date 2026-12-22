import SwiftUI
import MeeshySDK
import MeeshyUI

/// « COMMENT ÇA MARCHE » (#9379) — le carnet des règles. Le texte que Mee et Meo
/// disent à l'intégration (conception, partie I : « les règles en une page ») et
/// que le joueur retrouve ici quand il veut, avec les sept cartes de l'intégration
/// en entier : chacune peut se passer, le carnet les garde toutes. Miroir de
/// `apps/web/src/routes/progression-rules.tsx`.
///
/// Entre les règles et les étapes, l'atlas illustré (`GameRulesAtlasView`, #9538) : le détail de la conception — les
/// dix paliers, la Meesh avers et revers, les paliers du trésor, les onze blasons, les cinq Flammes, les huit ligues,
/// les médailles, les trophées, les raretés — avec les mêmes dessins que partout dans l'app.
///
/// Une page qui EXPLIQUE, sans geste : aucun bouton n'y agit, rien n'y est promis
/// qui ne soit dit ailleurs. Pas de lecture réseau : elle s'ouvre instantanément,
/// hors ligne comme en ligne.
///
/// `focusedRule` (#5841) : la page s'ouvre À LA BONNE LIGNE — « Comment gagner » du héro mène à
/// « Chaque geste rapporte », « Comment frapper » à « On frappe des Meeshes ». La règle visée
/// défile en haut et se teinte un instant ; sans règle visée, la page s'ouvre en haut.
///
/// `focusedSection` (#9640) : la page s'ouvre À UNE SECTION — « Comprendre les badges », de la fiche d'un badge, de
/// l'étagère ou de la page des badges, mène à la section badges (`GameNavigationMap.badgesGuide`).
///
/// Le sommaire (#18424, miroir du web #18423) : Règles · Concepts · Médailles · En images · Sept cartes, sous les deux
/// mascottes. Toucher une entrée pose sa section sous l'en-tête, au même ancrage qu'une ouverture à une section.
///
/// `focusedConcept` (#18424) : la page s'ouvre À UNE ENTRÉE DU GLOSSAIRE — « Comment ça marche » de la fiche d'un
/// concept mène à la sienne, qui se pose sous l'en-tête et se teinte un instant, comme une règle visée.
///
/// Le lecteur d'écran suit (#22021) : une ouverture à une section, une règle ou un concept pose VoiceOver sur son
/// titre, une seule fois (`GameRulesLanding`) ; une entrée du sommaire touchée l'y pose aussi.
struct GameRulesPage: View {
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    private var theme: ThemeManager { ThemeManager.shared }

    var focusedRule: Int?
    var focusedSection: GameRulesSection?
    var focusedConcept: GameRulesGlossaryKey?

    @State private var highlighted: Int?
    @State private var highlightedConcept: GameRulesGlossaryKey?
    /// Un seul (i) ouvert à la fois sur la page (« Pourquoi cette étape ? »).
    @State private var openNoteID: String?
    /// Le titre où VoiceOver se pose ; `landed` : l'ouverture s'est déjà posée, une relecture ne la rejoue pas.
    @AccessibilityFocusState private var landing: GameRulesLanding?
    @State private var landed = false

    var body: some View {
        // Le lecteur de défilement ENVELOPPE le gabarit : la règle visée se trouve dans SON défilement.
        ScrollViewReader { proxy in
            GamePageScaffold(
                title: String(localized: "game.rules.page_title", defaultValue: "Comment ça marche", bundle: .main),
                identifier: "game.rules.page"
            ) {
                VStack(alignment: .leading, spacing: MeeshySpacing.xl) {
                    intro
                    GameRulesTableOfContents { section in jump(to: section, with: proxy) }
                    rules
                        .id(Self.sectionID(.regles))
                    // « Chaque concept, en clair » (#10540) : aucun concept que Progression affiche n'est absent du carnet.
                    GameRulesGlossarySection(highlighted: highlightedConcept, landing: $landing)
                        .id(Self.sectionID(.concepts))
                    // Les badges, dits UN par UN (#9640) : matières et seuils, ruban, empreinte, les vingt par famille.
                    GameRulesBadgesSection(landing: $landing)
                        .id(Self.sectionID(.badges))
                    // Les éléments du jeu, DESSINÉS (#9538) : paliers, pièces, trésor, blasons, Flammes, ligues,
                    // médailles, trophées, raretés — Mee et Meo y parlent.
                    GameRulesAtlasView(landing: $landing)
                        .id(Self.sectionID(.atlas))
                    steps
                        .id(Self.sectionID(.etapes))
                }
            }
            .task { await focus(on: proxy) }
        }
    }

    /// Fait défiler la cible en haut, y pose le lecteur d'écran, la teinte un instant (règle, concept), puis la relâche.
    /// Un tick d'attente : la mise en page doit exister avant qu'on y défile. L'ouverture ne se pose qu'une fois : revenir
    /// d'une page poussée depuis le carnet ne la fait ni redéfiler, ni reprendre le lecteur d'écran.
    private func focus(on proxy: ScrollViewProxy) async {
        guard let target = GameRulesLanding.onOpening(rule: focusedRule, section: focusedSection, concept: focusedConcept, landed: landed)
        else { return }
        // Une page quittée avant de s'être posée se posera à la prochaine ouverture.
        guard await cancellableSleep(for: .milliseconds(250)) else { return }
        landed = true
        withAnimation(reduceMotion ? nil : MeeshyMotion.animation(.travel, reduce: false)) {
            proxy.scrollTo(Self.scrollID(target), anchor: Self.focusAnchor)
            highlight(target)
        }
        // Une fois le défilement posé : un focus donné pendant la montée de la page ou le défilement se perd.
        guard await cancellableSleep(for: .milliseconds(350)) else { return }
        landing = target
        guard highlighted != nil || highlightedConcept != nil else { return }
        _ = await cancellableSleep(for: .milliseconds(1250))
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            highlighted = nil
            highlightedConcept = nil
        }
    }

    /// Une règle ou une entrée du glossaire visée se teinte un instant ; une section, non.
    private func highlight(_ target: GameRulesLanding) {
        switch target {
        case .rule(let index): highlighted = index
        case .concept(let key): highlightedConcept = key
        case .section: break
        }
    }

    /// L'identifiant où une cible se pose — celui de sa ligne, de son entrée ou de sa section.
    static func scrollID(_ target: GameRulesLanding) -> String {
        switch target {
        case .rule(let index): rowID(index)
        case .concept(let key): conceptID(key)
        case .section(let section): sectionID(section)
        }
    }

    /// Une entrée du sommaire touchée : sa section se pose sous l'en-tête, sans animation sous « Réduire les animations ».
    private func jump(to section: GameRulesSection, with proxy: ScrollViewProxy) {
        withAnimation(reduceMotion ? nil : MeeshyMotion.animation(.travel, reduce: false)) {
            proxy.scrollTo(Self.sectionID(section), anchor: Self.focusAnchor)
        }
        landing = .section(section)
    }

    static func rowID(_ index: Int) -> String { "game-rule-\(index)" }

    /// L'identifiant d'une section du carnet — celui où l'on défile, et celui que les témoins lisent.
    static func sectionID(_ section: GameRulesSection) -> String { "game.rules.section." + section.rawValue }

    /// L'identifiant d'une entrée du glossaire — celui où l'on défile, et celui que les témoins lisent.
    static func conceptID(_ key: GameRulesGlossaryKey) -> String { "game.rules.concept." + key.rawValue }

    /// Où la règle visée se pose : SOUS la barre compacte de l'en-tête, qui recouvre le haut du défilement.
    static let focusAnchor = UnitPoint(x: 0.5, y: 0.18)

    private var intro: some View {
        HStack(alignment: .bottom, spacing: MeeshySpacing.sm) {
            MeeStickerFilmView(filmID: "mee-bonjour", animated: true, side: 84, animates: !reduceMotion, pixelCap: 240)
                .frame(width: 84, height: 84)
                .accessibilityHidden(true)
            Spacer(minLength: 0)
            MeeStickerFilmView(filmID: "meo-salut", animated: true, side: 84, animates: !reduceMotion, pixelCap: 240)
                .scaleEffect(x: -1, y: 1)
                .frame(width: 84, height: 84)
                .accessibilityHidden(true)
        }
    }

    private var rules: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(String(localized: "game.rules.section_rules", defaultValue: "Les règles en une page", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.titleSize, weight: .bold))
                .foregroundStyle(theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
                .accessibilityFocused($landing, equals: .section(.regles))
            ForEach(GameGuideCopy.rules) { rule in
                HStack(alignment: .top, spacing: MeeshySpacing.md) {
                    Text(GameCopy.formatCount(rule.index))
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .bold))
                        .foregroundStyle(MeeshyColors.brandPrimary)
                        .frame(width: 32, height: 32)
                        .background(Circle().fill(MeeshyColors.brandPrimary.opacity(0.16)))
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(rule.title)
                            .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .bold))
                            .foregroundStyle(theme.textPrimary)
                            .accessibilityFocused($landing, equals: .rule(rule.index))
                        MeeshyInfoNoted(note: rule.note, openNoteID: $openNoteID, tint: theme.textMuted) {
                            Text(rule.body)
                                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .regular))
                                .foregroundStyle(theme.textMuted)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                .padding(MeeshySpacing.xs)
                .background(
                    RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)
                        .fill(MeeshyColors.brandPrimary.opacity(highlighted == rule.index ? 0.14 : 0))
                )
                .id(Self.rowID(rule.index))
                .accessibilityElement(children: .contain)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(Self.sectionID(.regles))
    }

    private var steps: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(String(localized: "game.rules.section_steps", defaultValue: "Les sept étapes", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.titleSize, weight: .bold))
                .foregroundStyle(theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
                .accessibilityFocused($landing, equals: .section(.etapes))
            ForEach(GameGuide.onboardingSteps, id: \.key) { step in
                let card = GameGuideCard.ofStep(step)
                HStack(alignment: .top, spacing: MeeshySpacing.md) {
                    stepFigures(card)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(String(
                            localized: "game.guide.step_of",
                            defaultValue: "Étape \(GameCopy.formatCount(step.index)) sur \(GameCopy.formatCount(GameGuide.onboardingSteps.count))",
                            bundle: .main
                        ))
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                        .textCase(.uppercase)
                        .foregroundStyle(theme.textMuted)
                        MeeshyInfoNoted(note: stepNote(step.index, means: card.copy.means), openNoteID: $openNoteID, tint: theme.textMuted) {
                            Text(card.copy.what).font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .bold)).foregroundStyle(theme.textPrimary)
                        }
                        Text(card.copy.next).font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold)).foregroundStyle(theme.textPrimary)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
                .padding(MeeshySpacing.md)
                .background(RoundedRectangle(cornerRadius: MeeshyRadius.md).fill(theme.backgroundSecondary))
                .accessibilityElement(children: .contain)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(Self.sectionID(.etapes))
    }

    /// La question porte le numéro de l’étape, avec le mot de « Étape N sur 7 » : sept (i) se distinguent à l’oreille, un seul s’ouvre.
    private func stepNote(_ index: Int, means: String) -> MeeshyInfoNote {
        MeeshyInfoNote(question: GameGuideCopy.stepMeaning(index: GameCopy.formatCount(index)), text: means)
    }

    private func stepFigures(_ card: GuideCard) -> some View {
        let films = GameGuideCard.figures(speaker: card.speaker, mood: card.mood)
        let side: CGFloat = card.speaker == .duo ? 40 : 52
        return HStack(spacing: -6) {
            if let mee = films.meeFilmID {
                MeeStickerFilmView(filmID: mee, animated: false, side: side, animates: false, pixelCap: 160).frame(width: side, height: side)
            }
            if let meo = films.meoFilmID {
                MeeStickerFilmView(filmID: meo, animated: false, side: side, animates: false, pixelCap: 160)
                    .scaleEffect(x: -1, y: 1).frame(width: side, height: side)
            }
        }
        .accessibilityHidden(true)
    }
}

// MARK: - « Chaque concept, en clair » (#10540)

/// LE GLOSSAIRE DU CARNET (miroir de la section `concepts-titre`, `apps/web/src/routes/progression-rules.tsx`) — les
/// quinze concepts de Progression et ce qu'elle montre sans en faire une fiche (coffre, trésor, étapes des niveaux,
/// Vent arrière, duo), un par un : ce que c'est, à quoi ça sert, comment ça se gagne et comment s'en servir. Une page
/// qui explique : aucune entrée ne porte de geste.
struct GameRulesGlossarySection: View {
    /// L'entrée visée par une ouverture à un concept, teintée un instant.
    var highlighted: GameRulesGlossaryKey?
    /// Le titre où le lecteur d'écran se pose, tenu par la page.
    var landing: AccessibilityFocusState<GameRulesLanding?>.Binding

    private var theme: ThemeManager { ThemeManager.shared }
    @State private var openNoteID: String?

    static let identifier = "game.rules.section.concepts"

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(GameRulesGlossary.sectionTitle)
                .font(MeeshyFont.relative(MeeshyFont.titleSize, weight: .bold))
                .foregroundStyle(theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
                .accessibilityFocused(landing, equals: .section(.concepts))
            ForEach(GameRulesGlossary.entries) { entry in
                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.name)
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .bold))
                        .foregroundStyle(theme.textPrimary)
                        .accessibilityFocused(landing, equals: .concept(entry.key))
                    MeeshyInfoNoted(note: entry.note, openNoteID: $openNoteID, tint: theme.textMuted) {
                        Text(entry.body)
                            .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .regular))
                            .foregroundStyle(theme.textMuted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(MeeshySpacing.md)
                .background(
                    RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)
                        .fill(theme.backgroundSecondary)
                        .overlay(
                            RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)
                                .fill(MeeshyColors.brandPrimary.opacity(highlighted == entry.key ? 0.14 : 0))
                        )
                )
                .id(GameRulesPage.conceptID(entry.key))
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier(GameRulesPage.conceptID(entry.key))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(Self.identifier)
    }
}

// MARK: - La section badges du carnet (#9640)

/// Les sections du carnet des règles, dans l'ordre de la page : celles que le sommaire nomme et qu'une entrée peut
/// viser (miroir de `RULES_SECTIONS`, `apps/web/src/lib/game/rules-address.ts` — mêmes valeurs).
enum GameRulesSection: String, Hashable, CaseIterable {
    case regles
    case concepts
    case badges
    case atlas
    case etapes
}

/// OÙ UNE OUVERTURE DU CARNET POSE LE LECTEUR D'ÉCRAN (#22021) — le titre de ce qu'elle fait défiler, dans le même
/// ordre : un concept visé l'emporte sur une section, une section sur une règle. Une ouverture se pose UNE fois : à la
/// relecture (retour depuis une page poussée), rien ne reprend le lecteur d'écran.
enum GameRulesLanding: Hashable {
    case section(GameRulesSection)
    case rule(Int)
    case concept(GameRulesGlossaryKey)

    static func onOpening(rule: Int?, section: GameRulesSection?, concept: GameRulesGlossaryKey?, landed: Bool) -> GameRulesLanding? {
        guard !landed else { return nil }
        if let concept { return .concept(concept) }
        if let section { return .section(section) }
        return rule.map(GameRulesLanding.rule)
    }
}

// MARK: - Le sommaire du carnet (#18424)

/// LE SOMMAIRE DU CARNET (#18424, miroir du `nav data-rules-toc` web, #18423) — une entrée par section, dans l'ordre de
/// la page, nommée d'un mot court qui abrège le titre de sa section. Toucher une entrée la pose à l'écran : la rangée ne
/// garde aucune sélection, ce sont des actions.
struct GameRulesTableOfContents: View {
    let onSelect: (GameRulesSection) -> Void

    static let identifier = "game.rules.toc"

    static var label: String { String(localized: "game.rules.toc.label", defaultValue: "Sommaire", bundle: .main) }

    static var entries: [GameRulesSection] { GameRulesSection.allCases }

    static func title(_ section: GameRulesSection) -> String {
        switch section {
        case .regles: String(localized: "game.rules.toc.regles", defaultValue: "Règles", bundle: .main)
        case .concepts: String(localized: "game.rules.toc.concepts", defaultValue: "Concepts", bundle: .main)
        case .badges: String(localized: "game.rules.toc.badges", defaultValue: "Médailles", bundle: .main)
        case .atlas: String(localized: "game.rules.toc.atlas", defaultValue: "En images", bundle: .main)
        case .etapes: String(localized: "game.rules.toc.etapes", defaultValue: "Sept cartes", bundle: .main)
        }
    }

    var body: some View {
        MeeshyChipRow(
            Self.entries.map { MeeshyChip(id: $0, title: Self.title($0)) },
            selection: [],
            label: Self.label,
            mode: .actions,
            layout: .wrap,
            surface: .theme,
            onChange: { _, _ in },
            onAction: onSelect
        )
        .accessibilityIdentifier(Self.identifier)
    }
}

/// Ce que la section badges du carnet dit — tiré de la loi partagée, jamais recopié : les sept matières dans l'ordre
/// (`GameBadgeTiers`) et les vingt badges rangés par famille (`BadgeGuideResolver.byFamily`).
enum GameRulesBadges {
    static var materials: [BadgeMaterial] { GameBadgeTiers.materials }

    static var families: [BadgeGuideFamilyGroup] {
        BadgeGuideResolver.byFamily(EngagementAxisKey.allCases.map { BadgeGuideResolver.resolve(axis: $0, count: 0, served: []) })
    }
}

/// LA SECTION BADGES DU CARNET (#9640, miroir de `RulesBadges`, `apps/web/src/routes/progression-rules-badges.tsx`) —
/// l'endroit unique que tous les liens « Comprendre les badges » atteignent. Ce qu'est un badge (UN geste compté),
/// pourquoi cuivre, pourquoi bronze (les sept matières et leurs seuils), le ruban dès l'Or, l'empreinte d'un badge
/// éteint, et les vingt badges par famille, chacun avec SON glyphe et ce qui compte pour lui. Une page qui explique :
/// les dessins sont décoratifs, le nom et la phrase les disent.
struct GameRulesBadgesSection: View {
    /// Le titre où le lecteur d'écran se pose, tenu par la page.
    var landing: AccessibilityFocusState<GameRulesLanding?>.Binding
    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(GameBadgeGuideText.rulesTitle)
                .font(MeeshyFont.relative(MeeshyFont.titleSize, weight: .bold))
                .foregroundStyle(theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
                .accessibilityFocused(landing, equals: .section(.badges))
            paragraph(GameBadgeGuideText.rulesIntro, muted: false)
            paragraph(GameBadgeGuideText.rulesLadder, muted: false)
            materials
            paragraph(GameBadgeGuideText.rulesRibbon, muted: true)
            paragraph(GameBadgeGuideText.rulesImprint, muted: true)
            Text(GameBadgeGuideText.rulesFamilies)
                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .bold))
                .foregroundStyle(theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
                .padding(.top, MeeshySpacing.xs)
            ForEach(GameRulesBadges.families) { group in
                family(group)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(GameRulesPage.sectionID(.badges))
    }

    private func paragraph(_ text: String, muted: Bool) -> some View {
        Text(text)
            .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .regular))
            .foregroundStyle(muted ? theme.textMuted : theme.textPrimary)
            .fixedSize(horizontal: false, vertical: true)
    }

    /// Les sept matières, du cuivre au prisme : le nom, autant d'étoiles que le rang, le seuil.
    private var materials: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            ForEach(Array(GameRulesBadges.materials.enumerated()), id: \.element.threshold) { index, entry in
                let material = GameMaterial(badge: entry.key)
                let name = GameCopy.materialName(material)
                let threshold = GameCopy.formatCount(entry.threshold)
                HStack(spacing: MeeshySpacing.md) {
                    GameBadgeSwatch(material: material, lit: true, size: 20)
                    Text(name)
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                        .foregroundStyle(theme.textPrimary)
                    Spacer(minLength: MeeshySpacing.xs)
                    Text(String(repeating: "★", count: index + 1))
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .regular))
                        .foregroundStyle(MeeshyColors.brandPrimary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.5)
                        .accessibilityHidden(true)
                    Text(threshold)
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                        .foregroundStyle(theme.textPrimary)
                        .monospacedDigit()
                }
                .accessibilityElement(children: .ignore)
                // « Bronze, À 10, Étoiles : 2 sur 7 » — la matière, son seuil, ses étoiles, en une phrase.
                .accessibilityLabel([
                    name, GameBadgeGuideText.rungUpcoming(threshold: threshold),
                    GameBadgeGuideText.starsA11y(lit: GameCopy.formatCount(index + 1), max: GameCopy.formatCount(GameRulesBadges.materials.count)),
                ].joined(separator: ", "))
            }
        }
        .padding(MeeshySpacing.md)
        .background(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous).fill(theme.backgroundSecondary))
    }

    private func family(_ group: BadgeGuideFamilyGroup) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            Text(ProgressionCopy.title(for: group.family))
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                .textCase(.uppercase)
                .foregroundStyle(theme.textMuted)
                .accessibilityAddTraits(.isHeader)
            VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                ForEach(group.guides) { guide in
                    HStack(alignment: .center, spacing: MeeshySpacing.md) {
                        GameMedalView(family: GameMedalFamily(guide.family), glyph: GameMedalGlyph(axis: guide.axis), material: .copper,
                                      progress: 0, surface: theme.backgroundSecondary, muted: theme.textMuted)
                            .frame(width: 36, height: 40)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(ProgressionCopy.title(for: guide.axis))
                                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                                .foregroundStyle(theme.textPrimary)
                            Text(ProgressionCopy.whatCounts(for: guide.axis))
                                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .regular))
                                .foregroundStyle(theme.textMuted)
                        }
                        .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 0)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("game.rules.badges.axis.\(guide.axis.rawValue)")
                }
            }
            .padding(MeeshySpacing.md)
            .background(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous).fill(theme.backgroundSecondary))
        }
    }
}
