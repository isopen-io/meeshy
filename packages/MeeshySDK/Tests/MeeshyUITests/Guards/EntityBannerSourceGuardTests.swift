import Foundation
import XCTest

/// **AUCUN ÉCRAN NE FIXE LA HAUTEUR D'UNE BANNIÈRE D'ENTITÉ (#22624).** La bannière d'une personne, d'une communauté
/// ou d'une conversation tient sa hauteur d'`EntityBanner.resolve(surface:width:avatar:)`, et l'avatar qui la
/// chevauche y mord de `avatarOverlap` ; `EntityBannerLayout` en est le SEUL appelant. Cette garde lit les sources de
/// `packages/MeeshySDK/Sources/MeeshyUI` et d'`apps/ios/Meeshy`, et rougit dès qu'un site reprend la main :
///
///  - (a) un hôte — un fichier qui PEINT une bannière — qui ne lit pas la loi ;
///  - (b) une hauteur, un rapport ou un tiers de largeur écrits en dur à deux lignes du mot « banner », chez un hôte ;
///  - (c) une morsure d'avatar faite à la main chez un hôte : un décalage vertical ou une marge négative en dur, un
///    demi-avatar calculé sur place, un décalage posé à deux lignes d'une bannière ;
///  - (d) une cote nommée d'après une bannière et initialisée par un nombre, OÙ QUE CE SOIT ;
///  - (e) un second appelant de la loi générée.
///
/// Les hôtes sont DÉRIVÉS par ce qu'ils rendent (une image de bannière, un bloc qui la peint, le modificateur de la
/// loi), jamais listés : un écran neuf entre dans la garde le jour où il peint. Ce qui ressemble à une bannière sans
/// en être une s'inscrit au registre avec sa raison, et une exemption périmée rougit. Chaque règle a son témoin « la
/// garde peut tomber ». Les trois hauteurs nommées du kit K27 (`MeeshyLivingBannerHeight`) comptent pour une lecture
/// de la loi : `EntityBannerLayoutTests` prouve qu'elles en sont des points. Jumelle d'`EntityBannerSourceGuardTest`
/// (`apps/android/core/model`).
final class EntityBannerSourceGuardTests: XCTestCase {

    // MARK: - Les registres

    /// Ce qui peint une bannière sans en décider la hauteur, ou ce qui n'est pas la bannière d'une entité.
    private static let notABannerBlock: [String: String] = [
        "apps/ios/Meeshy/Features/Contacts/FriendSuggestionDecor.swift":
            "peint la bannière d'une suggestion à la hauteur que son hôte lui remet ; ses hôtes (`FriendSuggestionBanner(`) sont dans la garde",
        "apps/ios/Meeshy/Features/Profile/Views/ProfileEditImageControls.swift":
            "vignette du DÉCOR dans la section d'édition : une tuile de taille fixe qui montre l'art équipé, pas la bannière d'une fiche",
        "apps/ios/Meeshy/Features/Main/Views/ConversationListHelpers.swift":
            "aperçu de conversation et tuile de communauté dont la bannière est le FOND, sous un voile : pas un bloc de bannière",
        "packages/MeeshySDK/Sources/MeeshyUI/Community/CommunityListScreen.swift":
            "tuile de communauté dont la bannière est le FOND, pas un bloc de bannière (comme la tuile de recherche du web)",
        "apps/ios/Meeshy/Features/Main/Views/MoodSpotlight/MoodSpotlightView.swift":
            "fond PLEIN ÉCRAN de la page d'humeur : la bannière y est un décor, pas un bloc",
        "apps/ios/Meeshy/Features/Stories/Views/StoryAuthorIdentityCard.swift":
            "fond PLEIN ÉCRAN de la carte d'auteur d'une story : la bannière y est un décor, pas un bloc",
        "apps/ios/Meeshy/Features/Call/Views/CallView.swift":
            "fond PLEIN ÉCRAN d'un appel : la bannière du correspondant y est un décor, pas un bloc",
        "apps/ios/Meeshy/Features/Game/Photo/GamePhotoCanvasView.swift":
            "bandeau de parrainage de l'affiche du Jeu (`GameReferralBannerView`) : un objet du Jeu, dans le rectangle de sa mise en page",
        "apps/ios/Meeshy/Features/Main/Views/ConversationLayers/ConversationBodyStage.swift":
            "`ConversationErrorBanner` : bandeau d'ERREUR du fil, un message, pas la bannière d'une entité",
        "apps/ios/Meeshy/Features/Main/Views/ConversationView+MessageRow.swift":
            "`ConversationSearchBanner` : bandeau du COMPTE de résultats d'une recherche dans le fil, un message, pas la bannière d'une entité",
        "packages/MeeshySDK/Sources/MeeshyUI/Profile/UserProfileSheet.swift":
            "`ProfileCacheFallbackBanner` : bandeau d'ÉTAT du cache de la fiche, un message, pas la bannière d'une entité",
    ]

    /// Un hôte dont la hauteur vient d'un PLAN de repli, qui lit la loi pour lui : il reste gardé pour le reste.
    private static let plans: [String: BannerPlan] = [
        "packages/MeeshySDK/Sources/MeeshyUI/Profile/UserProfileSheet+Header.swift": BannerPlan(
            path: "packages/MeeshySDK/Sources/MeeshyUI/Profile/ProfileHeroPlan.swift",
            reading: "ProfileHeroPlan.bannerHeight(",
            reason: "héros K28 de la fiche d'un autre : sa hauteur dépliée et son étirement viennent du plan, qui lit la surface `hero`"),
        "apps/ios/Meeshy/Features/Profile/Views/ProfileView.swift": BannerPlan(
            path: "apps/ios/Meeshy/Features/Profile/Views/ProfileOwnHeroPlan.swift",
            reading: "ProfileOwnHeroPlan.bannerHeight(",
            reason: "héros K28 de ma vitrine : sa hauteur dépliée et son étirement viennent du plan, qui lit la surface `hero`"),
    ]

    /// Une hauteur en dur voisine du mot « banner » qui n'est PAS celle d'une bannière.
    private static let notABannerHeight: [String: String] = [:]

    /// Un décalage en dur chez un hôte qui n'est PAS la morsure d'un avatar.
    private static let notABite: [String: String] = [
        "apps/ios/Meeshy/Features/Main/Components/ConversationCard/ConversationLinkCardBody.swift: .padding(.top, -2)":
            "grand guillemet décoratif de la citation d'un lien, remonté dans sa ligne : un glyphe, pas un avatar",
        "packages/MeeshySDK/Sources/MeeshyUI/Profile/ProfileLinkCardView.swift: .offset(x: 110, y: 12)":
            "orbe décoratif de la mini-bannière d'une carte de profil : une lueur dans la bannière, pas un avatar",
    ]

    /// Un fichier dont une cote porte le mot « banner » sans être la bannière d'une entité.
    private static let notAnEntityBanner: [String: String] = [
        "apps/ios/Meeshy/Features/Game/Photo/GamePhotoLayout.swift":
            "part de l'affiche du Jeu que prend son bandeau de parrainage : une proportion du Jeu, pas la bannière d'une entité",
    ]

    private static let projection = "packages/MeeshySDK/Sources/MeeshyUI/Primitives/EntityBannerLayout.swift"
    private static let scannedTrees = ["packages/MeeshySDK/Sources/MeeshyUI", "apps/ios/Meeshy"]
    private static let plantedPath = "Planted.swift"
    private static let paintedBanner = "CachedAsyncImage(url: user.banner) { Color.clear }"
    private static let lawfulBanner = "CachedAsyncImage(url: user.banner) { Color.clear }.entityBanner(.card)"

    private static let knownHosts: Set<String> = [
        "packages/MeeshySDK/Sources/MeeshyUI/Primitives/EntityBannerLayout.swift",
        "packages/MeeshySDK/Sources/MeeshyUI/Primitives/CachedAsyncImage.swift",
        "packages/MeeshySDK/Sources/MeeshyUI/Profile/UserProfileSheet+Header.swift",
        "packages/MeeshySDK/Sources/MeeshyUI/Profile/ProfileLinkCardView.swift",
        "packages/MeeshySDK/Sources/MeeshyUI/Community/CommunityDetailScreen.swift",
        "packages/MeeshySDK/Sources/MeeshyUI/Community/CommunitySettingsScreen.swift",
        "packages/MeeshySDK/Sources/MeeshyUI/Conversation/ConversationSettingsView.swift",
        "packages/MeeshySDK/Sources/MeeshyUI/JoinFlow/InviteLanding/InviteGroupCard.swift",
        "packages/MeeshySDK/Sources/MeeshyUI/Packs/PackElementStage.swift",
        "apps/ios/Meeshy/Features/Profile/Views/ProfileView.swift",
        "apps/ios/Meeshy/Features/Profile/Views/ProfileDecorSheet.swift",
        "apps/ios/Meeshy/Features/Profile/Faces/VitrineSeenAsView.swift",
        "apps/ios/Meeshy/Features/Onboarding/OnboardingProfileCard.swift",
        "apps/ios/Meeshy/Features/Contacts/FriendSuggestionCard.swift",
        "apps/ios/Meeshy/Features/Main/Components/ConversationInfoSheet+Header.swift",
        "apps/ios/Meeshy/Features/Main/Components/ConversationCard/ConversationLinkCardBody.swift",
        "apps/ios/Meeshy/Features/Main/Components/ContactCard/ContactCardDetailSheet.swift",
    ]

    // MARK: - Les règles

    private static func hosts(_ sources: [BannerLawSource]) -> [BannerLawSource] {
        sources.filter { $0.paintsBanner }
    }

    private static func guarded(_ sources: [BannerLawSource]) -> [BannerLawSource] {
        hosts(sources).filter { notABannerBlock[$0.path] == nil }
    }

    private static func hits(_ pattern: NSRegularExpression, in sources: [BannerLawSource], besideABanner: Bool,
                             _ lexicon: BannerLawLexicon) -> [String] {
        sources.flatMap { source -> [String] in
            source.lines.indices
                .filter { lexicon.isFound(pattern, in: source.lines[$0]) && (!besideABanner || source.isBesideABanner($0)) }
                .map { source.entry($0) }
        }
    }

    private static func planReadsTheLaw(for host: BannerLawSource, _ plans: [String: BannerPlan],
                                        in sources: [BannerLawSource]) -> Bool {
        guard let plan = plans[host.path], host.code.contains(plan.reading) else { return false }
        return sources.contains { $0.path == plan.path && $0.readsTheLaw }
    }

    private static func lawlessHosts(_ sources: [BannerLawSource]) -> [String] {
        guarded(sources)
            .filter { !$0.readsTheLaw && !planReadsTheLaw(for: $0, plans, in: sources) }
            .map { $0.path }
    }

    private static func heights(_ sources: [BannerLawSource], _ lexicon: BannerLawLexicon) -> [String] {
        hits(lexicon.literalHeight, in: guarded(sources), besideABanner: true, lexicon)
    }

    private static func literalHeights(_ sources: [BannerLawSource], _ lexicon: BannerLawLexicon) -> [String] {
        heights(sources, lexicon).filter { notABannerHeight[$0] == nil }
    }

    private static func bites(_ sources: [BannerLawSource], _ lexicon: BannerLawLexicon) -> [String] {
        let painting = guarded(sources)
        return hits(lexicon.literalBite, in: painting, besideABanner: false, lexicon)
            + hits(lexicon.biteBesideABanner, in: painting, besideABanner: true, lexicon)
    }

    private static func literalBites(_ sources: [BannerLawSource], _ lexicon: BannerLawLexicon) -> [String] {
        bites(sources, lexicon).filter { notABite[$0] == nil }
    }

    private static func dimensions(_ sources: [BannerLawSource], _ lexicon: BannerLawLexicon) -> [String] {
        sources.flatMap { source -> [String] in
            source.bannerLines
                .filter { lexicon.isFound(lexicon.namedDimension, in: source.lines[$0]) }
                .map { source.entry($0) }
        }
    }

    private static func namedDimensions(_ sources: [BannerLawSource], _ lexicon: BannerLawLexicon) -> [String] {
        dimensions(sources.filter { notAnEntityBanner[$0.path] == nil }, lexicon)
    }

    private static func lawCallers(_ sources: [BannerLawSource]) -> [String] {
        sources.filter { $0.callsTheGeneratedLaw }.map { $0.path }
    }

    private static func stale(_ registry: [String: String], among living: [String]) -> [String] {
        let alive = Set(living)
        return registry.keys.filter { !alive.contains($0) }.sorted()
    }

    private static func stalePlans(_ plans: [String: BannerPlan], in sources: [BannerLawSource]) -> [String] {
        let painting = guarded(sources)
        return plans.keys.filter { path in
            guard let host = painting.first(where: { $0.path == path }), !host.readsTheLaw else { return true }
            return !planReadsTheLaw(for: host, plans, in: sources)
        }.sorted()
    }

    // MARK: - L'arbre

    func test_lesHotesSontDerivesDuCode_etLesEcransConnusEnSont() {
        let scan = Self.scan
        for tree in Self.scannedTrees {
            XCTAssertGreaterThan(scan.seen[tree] ?? 0, 500, "la garde ne voit plus les sources de \(tree)")
        }

        let derived = Set(Self.hosts(scan.sources).map { $0.path })
        XCTAssertEqual(Self.knownHosts.subtracting(derived).sorted(), [],
                       "un écran qui peint une bannière n'est plus dérivé comme hôte")
    }

    func test_chaqueHote_litLaLoi() {
        XCTAssertEqual(Self.lawlessHosts(Self.scan.sources), [],
                       "hôte qui peint une bannière sans lire la loi : poser `.entityBanner(surface)`, ou l'inscrire avec sa raison")
    }

    func test_aucuneHauteurDeBanniere_nEstEcriteEnDur() throws {
        let lexicon = try BannerLawLexicon()
        XCTAssertEqual(Self.literalHeights(Self.scan.sources, lexicon), [],
                       "hauteur ou rapport en dur près d'une bannière : déclarer la SURFACE (`.entityBanner`), jamais une cote")
    }

    func test_aucuneMorsureDAvatar_nEstFaiteALaMain() throws {
        let lexicon = try BannerLawLexicon()
        XCTAssertEqual(Self.literalBites(Self.scan.sources, lexicon), [],
                       "morsure en dur : lire `EntityBannerLayout.avatarOverlap(footprint:)` (la loi)")
    }

    func test_aucuneCoteDeBanniere_neSeDeclareEnNombre_ouQueCeSoit() throws {
        let lexicon = try BannerLawLexicon()
        XCTAssertEqual(Self.namedDimensions(Self.scan.sources, lexicon), [],
                       "cote de bannière déclarée en nombre : la lire dans EntityBannerLayout (la loi), ou inscrire son fichier avec sa raison")
    }

    func test_laLoiGeneree_nAQuUnAppelant_laProjection() {
        XCTAssertEqual(Self.lawCallers(Self.scan.sources), [Self.projection],
                       "`EntityBanner` ne se lit que dans sa projection : passer par EntityBannerLayout")
    }

    func test_aucuneExemptionNEstPerimee() throws {
        let lexicon = try BannerLawLexicon()
        let sources = Self.scan.sources
        let named = sources.filter { !Self.dimensions([$0], lexicon).isEmpty }.map { $0.path }

        XCTAssertEqual(Self.stale(Self.notABannerBlock, among: Self.hosts(sources).map { $0.path }), [],
                       "bloc exempté qui ne peint plus de bannière")
        XCTAssertEqual(Self.stalePlans(Self.plans, in: sources), [],
                       "plan inscrit pour un hôte qui ne peint plus, qui lit la loi lui-même, ou dont le plan ne la lit plus")
        XCTAssertEqual(Self.stale(Self.notABannerHeight, among: Self.heights(sources, lexicon)), [],
                       "hauteur exemptée qui n'existe plus")
        XCTAssertEqual(Self.stale(Self.notABite, among: Self.bites(sources, lexicon)), [],
                       "décalage exempté qui n'existe plus")
        XCTAssertEqual(Self.stale(Self.notAnEntityBanner, among: named), [],
                       "fichier exempté qui ne nomme plus de cote d'après une bannière")
    }

    // MARK: - La garde peut tomber

    func test_laGardePeutTomber_surUnHoteQuiNeLitPasLaLoi() throws {
        let lexicon = try BannerLawLexicon()
        let faulty = [
            Self.paintedBanner,
            "ProfileCoverBanner(user: user)",
            "CachedBannerImage(urlString: community.banner, fallbackColor: tint, height: 190)",
            "MeeshyCollapsingHero(progress: progress) { cover }",
        ]

        for sample in faulty {
            XCTAssertEqual(Self.lawlessHosts(Self.planted(sample, lexicon)), [Self.plantedPath], sample)
        }
    }

    func test_laGardePeutTomber_surUneHauteurUnRapportOuUnTiersEnDur() throws {
        let lexicon = try BannerLawLexicon()
        let painted = Self.paintedBanner
        let faulty = [
            "\(painted)\n    .frame(height: 120)",
            "\(painted)\n    .aspectRatio(3, contentMode: .fit)",
            "\(painted)\nprivate static let coverHeight: CGFloat = 120",
            "\(painted)\n    .frame(height: proxy.size.width / 3)",
            "ZStack {\n    Color.clear.frame(minHeight: 44)\n    \(painted)\n}",
        ]

        for sample in faulty {
            XCTAssertEqual(Self.literalHeights(Self.planted(sample, lexicon), lexicon).count, 1, sample)
        }
    }

    func test_laGardePeutTomber_surUneMorsureFaiteALaMain() throws {
        let lexicon = try BannerLawLexicon()
        let painted = Self.paintedBanner
        let faulty = [
            "\(painted)\n\n\n\nMeeshyAvatar(name: name).offset(y: -40)",
            "\(painted)\n\n\n\nMeeshyAvatar(name: name).padding(.top, -40)",
            "\(painted)\n\n\n\nlogo.padding(.top, -Self.logoSide * 0.45)",
            "\(painted)\n\n\n\nface.padding(.bottom, ProfileAvatarTile.size / 2)",
            "\(painted)\n\n\n\nface.offset(y: -MeeshySpacing.xxxl)",
            "\(painted)\n    .overlay(alignment: .bottomLeading) { face.offset(x: 12, y: 22) }",
        ]

        for sample in faulty {
            XCTAssertEqual(Self.literalBites(Self.planted(sample, lexicon), lexicon).count, 1, sample)
        }
    }

    func test_laGardePeutTomber_surUneCoteNommeeEtSurUnSecondAppelantDeLaLoi() throws {
        let lexicon = try BannerLawLexicon()
        let named = [
            "private static let bannerHeight: CGFloat = 112",
            "public nonisolated static let expandedBanner: CGFloat = 130",
            "static let bannerAspect = 3.0",
            "ProfileHeader(bannerHeight: 120)",
            "case .banner: 3",
        ]
        let callers = [
            "let height = EntityBanner.resolve(surface: .card, width: 390).height",
            "let ratio = EntityBanner.Law.frameAspect",
        ]

        for sample in named {
            XCTAssertEqual(Self.namedDimensions(Self.planted(sample, lexicon), lexicon).count, 1, sample)
        }
        for sample in callers {
            XCTAssertEqual(Self.lawCallers(Self.planted(sample, lexicon)), [Self.plantedPath], sample)
        }
    }

    func test_laGardePeutTomber_surUneExemptionPerimee() throws {
        let lexicon = try BannerLawLexicon()
        let plans = ["Host.swift": BannerPlan(path: "Plan.swift", reading: "HeroPlan.bannerHeight(", reason: "raison")]
        let hero = "MeeshyCollapsingHero(expandedHeight: HeroPlan.bannerHeight(progress: 0))"
        let host = BannerLawSource(path: "Host.swift", code: hero, lexicon: lexicon)
        let lawfulHost = BannerLawSource(path: "Host.swift", code: hero + "\n    .entityBanner(.hero)", lexicon: lexicon)
        let strayHost = BannerLawSource(path: "Host.swift", code: "MeeshyCollapsingHero(expandedHeight: 318)", lexicon: lexicon)
        let lawfulPlan = BannerLawSource(path: "Plan.swift", code: "let expanded = EntityBannerLayout.maxHeight(.hero)",
                                         lexicon: lexicon)
        let handMadePlan = BannerLawSource(path: "Plan.swift", code: "let expanded: Double = 318", lexicon: lexicon)

        XCTAssertEqual(Self.stale(["Gone.swift": "raison", "Here.swift": "raison"], among: ["Here.swift"]), ["Gone.swift"])
        XCTAssertEqual(Self.stalePlans(plans, in: [host, lawfulPlan]), [])
        XCTAssertEqual(Self.stalePlans(plans, in: [host, handMadePlan]), ["Host.swift"])
        XCTAssertEqual(Self.stalePlans(plans, in: [strayHost, lawfulPlan]), ["Host.swift"])
        XCTAssertEqual(Self.stalePlans(plans, in: [lawfulHost, lawfulPlan]), ["Host.swift"])
        XCTAssertEqual(Self.stalePlans(plans, in: [lawfulPlan]), ["Host.swift"])
    }

    func test_laGardeLaissePasser_uneLectureDeLaLoi_etCeQuiNEstPasUneBanniere() throws {
        let lexicon = try BannerLawLexicon()
        let lawful = [
            Self.lawfulBanner,
            "CachedBannerImage(urlString: community.banner, fallbackColor: tint, surface: .card)",
            "MeeshyLivingBanner(tint: accent, height: MeeshyLivingBannerHeight.card)",
        ]
        let strangers = [
            "CachedAsyncImage(url: avatarURL)\nText(String(localized: \"media.reply.banner.a11y\"))",
            "OfflineBanner().frame(height: 48)",
            "CallScreenShareBanner(onStop: stop)",
        ]

        for sample in lawful {
            XCTAssertEqual(Self.hosts(Self.planted(sample, lexicon)).count, 1, sample)
            XCTAssertEqual(Self.lawlessHosts(Self.planted(sample, lexicon)), [], sample)
        }
        for sample in strangers {
            XCTAssertEqual(Self.hosts(Self.planted(sample, lexicon)).count, 0, sample)
        }
    }

    func test_laGardeLaissePasser_uneCoteLoinDUneBanniere_unCommentaire_etUneCoteLueDansLaLoi() throws {
        let lexicon = try BannerLawLexicon()
        let lawful = Self.lawfulBanner
        let heights = [
            "\(lawful)\n\n\n\nSpacer().frame(height: 12)",
            "// autrefois : .frame(height: 120)\n\(lawful)",
            "\(lawful)\n    .frame(height: EntityBannerLayout.height(.strip, width: width))",
        ]
        let bites = [
            "\(lawful)\nface.padding(.top, -EntityBannerLayout.avatarOverlap(footprint: side))",
            "\(lawful)\n\n\n\nbadge.offset(x: 4, y: 4)",
            "\(lawful)\n\n\n\nMeeshyAvatar(name: name, context: .custom(side))",
        ]
        let named = [
            "private static let bannerRadius: CGFloat = 16\nlet bannerOpacity = 0.6",
            "let bannerHeight = EntityBannerLayout.height(.card, width: width)",
            "if banner == 3 { return }",
        ]

        for sample in heights {
            XCTAssertEqual(Self.literalHeights(Self.planted(sample, lexicon), lexicon), [], sample)
        }
        for sample in bites {
            XCTAssertEqual(Self.literalBites(Self.planted(sample, lexicon), lexicon), [], sample)
        }
        for sample in named {
            XCTAssertEqual(Self.namedDimensions(Self.planted(sample, lexicon), lexicon), [], sample)
        }
        XCTAssertEqual(Self.lawCallers(Self.planted("let height = EntityBannerLayout.height(.card, width: width)", lexicon)), [])
    }

    // MARK: - La lecture de l'arbre

    private static let scan: BannerLawScan = loadScan()

    private static var repoRoot: URL {
        ComposerSourceGuard.packageRoot.deletingLastPathComponent().deletingLastPathComponent()
    }

    private static func planted(_ text: String, _ lexicon: BannerLawLexicon) -> [BannerLawSource] {
        [BannerLawSource(path: plantedPath, code: ComposerSourceGuard.stripComments(text), lexicon: lexicon)]
    }

    private static func loadScan() -> BannerLawScan {
        guard let lexicon = try? BannerLawLexicon() else { return BannerLawScan(seen: [:], sources: []) }
        let trees = scannedTrees.map { readTree($0, lexicon) }
        return BannerLawScan(
            seen: Dictionary(uniqueKeysWithValues: zip(scannedTrees, trees.map { $0.seen })),
            sources: trees.flatMap { $0.sources }.sorted { $0.path < $1.path })
    }

    /// Un fichier qui n'écrit jamais le mot « banner » ne peint, ne nomme ni ne lit aucune bannière : il est compté,
    /// pas analysé.
    private static func readTree(_ tree: String, _ lexicon: BannerLawLexicon) -> BannerLawTree {
        let root = repoRoot.appendingPathComponent(tree)
        let depth = root.resolvingSymlinksInPath().pathComponents.count
        guard let enumerator = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil) else {
            return BannerLawTree(seen: 0, sources: [])
        }
        let texts = enumerator.compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" }
            .compactMap { url -> BannerLawText? in
                guard let text = try? String(contentsOf: url, encoding: .utf8) else { return nil }
                let relative = url.resolvingSymlinksInPath().pathComponents.dropFirst(depth).joined(separator: "/")
                return BannerLawText(path: tree + "/" + relative, text: text)
            }
        let sources = texts.filter { BannerLawSource.mayConcernABanner($0.text) }
            .map { BannerLawSource(path: $0.path, code: ComposerSourceGuard.stripComments($0.text), lexicon: lexicon) }
        return BannerLawTree(seen: texts.count, sources: sources)
    }
}

// MARK: - Un plan qui lit la loi pour son hôte

private struct BannerPlan: Sendable {
    let path: String
    let reading: String
    let reason: String
}

// MARK: - L'arbre lu

private struct BannerLawText: Sendable {
    let path: String
    let text: String
}

private struct BannerLawTree: Sendable {
    let seen: Int
    let sources: [BannerLawSource]
}

private struct BannerLawScan: Sendable {
    let seen: [String: Int]
    let sources: [BannerLawSource]
}

// MARK: - Une source, commentaires retirés

private struct BannerLawSource: Sendable {
    static let reach = 2

    let path: String
    let code: String
    let lines: [String]
    let bannerLines: [Int]
    let paintsBanner: Bool
    let readsTheLaw: Bool
    let callsTheGeneratedLaw: Bool

    init(path: String, code: String, lexicon: BannerLawLexicon) {
        let lines = code.components(separatedBy: "\n")
        let paintsAnImageOfBanner = lexicon.isFound(lexicon.imagePainter, in: code) && lexicon.isFound(lexicon.bannerSource, in: code)
        self.path = path
        self.code = code
        self.lines = lines
        self.bannerLines = lines.indices.filter { Self.namesABanner(lines[$0]) }
        self.paintsBanner = paintsAnImageOfBanner || lexicon.isFound(lexicon.bannerBlock, in: code)
        self.readsTheLaw = lexicon.isFound(lexicon.lawReading, in: code)
        self.callsTheGeneratedLaw = lexicon.isFound(lexicon.generatedLawCall, in: code)
    }

    static func namesABanner(_ text: String) -> Bool {
        text.range(of: "banner", options: .caseInsensitive) != nil
    }

    static func mayConcernABanner(_ text: String) -> Bool {
        namesABanner(text) || text.contains("MeeshyCollapsingHero(")
    }

    func isBesideABanner(_ index: Int) -> Bool {
        bannerLines.contains { abs($0 - index) <= Self.reach }
    }

    func entry(_ index: Int) -> String {
        "\(path): \(lines[index].trimmingCharacters(in: .whitespaces))"
    }
}

// MARK: - Les motifs

private struct BannerLawLexicon {
    let imagePainter: NSRegularExpression
    let bannerSource: NSRegularExpression
    let bannerBlock: NSRegularExpression
    let lawReading: NSRegularExpression
    let generatedLawCall: NSRegularExpression
    let literalHeight: NSRegularExpression
    let literalBite: NSRegularExpression
    let biteBesideABanner: NSRegularExpression
    let namedDimension: NSRegularExpression

    /// Qui peint une image, et d'où vient une image de bannière : les deux dans un même fichier font un hôte. Une clé
    /// de catalogue (`"media.reply.banner.a11y"`) n'est pas une source.
    static let imagePainterPattern =
        #"\b(?:CachedAsyncImage|CachedBannerImage|ProgressiveCachedImage|AnimatedCachedImage|AsyncImage)\(|\bImage\(uiImage:"#
    static let bannerSourcePattern = #"\bbanner(?:Url|URL)\b|\b[a-z]\w*\??\.banner\b(?!(?:\.\w+)*")"#

    /// Les blocs qui peignent une bannière : une vue nommée d'après la bannière d'une entité, les atomes du décor et
    /// du kit, et le modificateur de la loi lui-même.
    static let bannerBlockPatterns = [
        #"\b(?:Profile|Community|Conversation|Friend|Contact|Invite|Onboarding|User|Group|Entity|Cached)\w*Banner\w*\("#,
        #"\b(?:BannerDesignView|BannerFrameView|MeeshyLivingBanner|MeeshyCollapsingHero)\("#,
        #"\.entityBanner\("#,
    ]

    /// La projection, son modificateur, une surface déclarée à l'atome d'image, ou une hauteur nommée du kit K27.
    static let lawReadingPatterns = [
        #"\bEntityBannerLayout\b"#,
        #"\.entityBanner\("#,
        #"\bCachedBannerImage\((?:[^()]|\([^()]*\))*\bsurface:"#,
        #"\bMeeshyLivingBannerHeight\."#,
    ]

    static let generatedLawCallPattern = #"\bEntityBanner\.(?:resolve\(|Law\b)"#

    /// `.frame(height: 120)`, `let coverHeight: CGFloat = 120`, `.aspectRatio(3, …)`, `width / 3`.
    static let literalHeightPatterns = [
        #"\b(?:height|minHeight|maxHeight|idealHeight)[ \t]*:[ \t]*-?\d"#,
        #"\b\w*[hH]eight[ \t]*(?::[ \t]*[\w.]+)?[ \t]*=[ \t]*-?\d"#,
        #"\.aspectRatio\([ \t]*\d"#,
        #"(?i:\b\w*width\w*)[ \t]*/[ \t]*3(?:\.0+)?\b"#,
    ]

    /// `.offset(y: -40)`, `.padding(.top, -40)`, `.offset(y: -MeeshySpacing.xxxl)`, `avatarSize / 2`, `logoSide * 0.45`.
    static let literalBitePatterns = [
        #"\.offset\([ \t]*y:[ \t]*-?[ \t]*\d"#,
        #"\.padding\(\.(?:top|bottom),[ \t]*-[ \t]*\d"#,
        #"\.(?:offset\([ \t]*y:|padding\(\.(?:top|bottom),)[ \t]*-[ \t]*MeeshySpacing\."#,
        #"(?i:\b\w*(?:avatar|logo)\w*(?:\.\w+)*)[ \t]*(?:/[ \t]*2\b|\*[ \t]*\d*\.\d+)"#,
    ]

    /// `.offset(x: 12, y: 22)` : un décalage à deux axes n'est une morsure qu'à deux lignes d'une bannière.
    static let biteBesideABannerPattern = #"\.offset\([ \t]*x:[^,()\n]*,[ \t]*y:[ \t]*-?[ \t]*\d"#

    /// `bannerHeight: CGFloat = 112`, `expandedBanner = 130`, `bannerAspect = 3`, `bannerHeight: 120`, `case .banner: 3`.
    static let namedDimensionPattern =
        #"(?i)\b\w*banner(?:_?(?:height|h|aspect|ratio|min|max|size))*[ \t]*(?:(?::[ \t]*[\w.<>?]+)?[ \t]*=|:)[ \t]*-?\d"#

    init() throws {
        imagePainter = try NSRegularExpression(pattern: Self.imagePainterPattern)
        bannerSource = try NSRegularExpression(pattern: Self.bannerSourcePattern)
        bannerBlock = try NSRegularExpression(pattern: Self.bannerBlockPatterns.joined(separator: "|"))
        lawReading = try NSRegularExpression(pattern: Self.lawReadingPatterns.joined(separator: "|"))
        generatedLawCall = try NSRegularExpression(pattern: Self.generatedLawCallPattern)
        literalHeight = try NSRegularExpression(pattern: Self.literalHeightPatterns.joined(separator: "|"))
        literalBite = try NSRegularExpression(pattern: Self.literalBitePatterns.joined(separator: "|"))
        biteBesideABanner = try NSRegularExpression(pattern: Self.biteBesideABannerPattern)
        namedDimension = try NSRegularExpression(pattern: Self.namedDimensionPattern)
    }

    func isFound(_ pattern: NSRegularExpression, in text: String) -> Bool {
        pattern.firstMatch(in: text, range: NSRange(location: 0, length: text.utf16.count)) != nil
    }
}
