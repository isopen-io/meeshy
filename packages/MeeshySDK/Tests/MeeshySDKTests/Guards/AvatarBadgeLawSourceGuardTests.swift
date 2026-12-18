import Foundation
import XCTest

/// **LA LOI DES ORNEMENTS D'AVATAR SE GARDE SUR LA SOURCE (#22622).** Tout ce qu'un avatar porte — point de présence
/// et point « ici », humeur, pastille de cercle, batterie, glyphes d'état, orbite « en écoute » — se dimensionne et se
/// place par `AvatarAdornments.resolve(nominal:)`, que `AvatarBadgeLayout` projette en points. Cette garde lit les
/// sources de `packages/MeeshySDK/Sources/MeeshyUI` et d'`apps/ios/Meeshy`, et rougit dès qu'un site reprend la main :
///
///  - (a1) une taille d'avatar multipliée ou divisée par un littéral décimal, où que ce soit — et, dans un fichier qui
///    POSE un avatar ou dessine un badge, toute taille (`size`, `side`, `diameter`, `badge…`) traitée de la sorte ;
///  - (a2) une taille écrite en dur dans un fichier qui DESSINE un badge d'avatar ;
///  - (b) la couleur de présence centrale lue ailleurs que dans l'atome et le registre des affichages libellés ;
///  - (c) un symbole retiré par le lot (`presenceRatio`, `storyRingOuterRadius`, …) qui se redéclare ;
///  - (rail) une cote nommée reprise pour une pastille du rail de stories, dont le diamètre est dérivé de la loi.
///
/// Les hôtes sont DÉRIVÉS par motif, jamais listés : un fichier neuf qui pose un badge entre dans la garde sans qu'on
/// l'y inscrive. Chaque exemption est une LIGNE nommée avec sa raison, et une exemption morte rougit. Chaque règle a
/// son témoin « la garde peut tomber », joué sur un échantillon fautif. Jumelle de `AvatarAdornmentSourceGuardTest`
/// (`apps/android/core/model`).
final class AvatarBadgeLawSourceGuardTests: XCTestCase {

    // MARK: - Les registres

    private static let scaleExemptions: [String: [String: String]] = [
        "packages/MeeshySDK/Sources/MeeshyUI/Profile/ProfileHeroSignals.swift": [
            ".offset(x: avatarSize + MeeshySpacing.md, y: -avatarSize * 0.12)":
                "chorégraphie de la pastille d'écoute de la fiche, posée À CÔTÉ de l'avatar : une autre forme que l'orbite",
        ],
        "packages/MeeshySDK/Sources/MeeshyUI/Story/Canvas/StoryExportIntro.swift": [
            "y: size.height * 0.5 - avatarSide * 0.9,":
                "place du visage sur la carte d'intro de l'export : où va l'avatar, pas ce qu'il porte",
        ],
        "packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyPersonRow.swift": [
            ".overlay(Image(meeshySymbol: ghostGlyph).font(MeeshyKitFont.exact(recipe.avatarSize * 0.4))":
                "glyphe du visage FANTÔME d'une ligne de personne : ce que l'avatar montre, pas ce qu'il porte",
        ],
        "packages/MeeshySDK/Sources/MeeshyUI/Primitives/CachedAsyncImage.swift": [
            "size: size, fontSize: size * 0.38":
                "corps des INITIALES du visage de repli : ce que l'avatar montre, pas ce qu'il porte",
        ],
        "packages/MeeshySDK/Sources/MeeshyUI/Primitives/MeeshyAvatar.swift": [
            "public var initialFont: CGFloat { size * 0.38 }":
                "corps des INITIALES du visage : ce que l'avatar montre, pas ce qu'il porte",
        ],
        "apps/ios/Meeshy/Features/Game/Photo/GameAuthorPlateView.swift": [
            ".frame(width: Self.nameWidth, height: size * 1.3)":
                "`size` est ici le corps d'une ligne de TEXTE de la plaque d'auteur, pas une taille d'avatar",
            ".position(x: Self.nameX, y: baseline - size * 0.35)":
                "`size` est ici le corps d'une ligne de TEXTE de la plaque d'auteur, pas une taille d'avatar",
        ],
        "apps/ios/Meeshy/Features/Auth/Views/LoginView.swift": [
            ".blur(radius: orb.size * 0.2)":
                "flou d'un orbe d'ambiance de l'écran de connexion : aucun avatar",
        ],
        "apps/ios/Meeshy/Features/Call/Views/CallView+States.swift": [
            "let badgeSize = max(44, size * 0.4)":
                "MON avatar posé sur celui du pair en appel audio : un second avatar touchable, pas un badge de la loi",
            ".offset(x: badgeSize * 0.22, y: badgeSize * 0.12)":
                "MON avatar posé sur celui du pair en appel audio : un second avatar touchable, pas un badge de la loi",
            "let size = CallAudioStageLayout.avatarSize(isCompact: isCompact), badgeSize = max(44, size * 0.4)":
                "MON avatar posé sur celui du pair en appel audio : un second avatar touchable, pas un badge de la loi",
            ".overlay(alignment: .bottomTrailing) { localAvatarBadge(size: badgeSize).offset(x: badgeSize * 0.22, y: badgeSize * 0.12) }":
                "MON avatar posé sur celui du pair en appel audio : un second avatar touchable, pas un badge de la loi",
        ],
        "apps/ios/Meeshy/Features/Main/Services/NowPlayingArtwork.swift": [
            "UIBezierPath(roundedRect: badgeRect, cornerRadius: badgeSide * 0.22).addClip()":
                "arrondi de l'icône de l'app sur la pochette « en lecture » : aucun avatar",
        ],
        "apps/ios/Meeshy/Features/Focal/Summary/FaceRampView.swift": [
            ".frame(maxWidth: FocalMetrics.Avatar.size * 2.2)":
                "largeur maximale du NOM sous un visage de la rampe : une mise en page de texte",
        ],
        "apps/ios/Meeshy/Features/Stories/Views/StoryTrayView+RingCell.swift": [
            ".offset(y: context.size * 0.318)":
                "points du nombre de stories, épinglés au bas de l'ANNEAU : une décoration du rail, hors de la loi",
        ],
    ]

    private static let sizeLiteralExemptions: [String: [String: String]] = [
        "packages/MeeshySDK/Sources/MeeshyUI/Profile/AvatarListeningSource.swift": [
            "static let barWidth: CGFloat = 2.5":
                "barres de l'égaliseur de la pastille d'écoute de la FICHE : une autre forme que l'orbite",
            "static let height: CGFloat = 12":
                "hauteur de l'égaliseur de la pastille d'écoute de la FICHE : une autre forme que l'orbite",
            "static let maxTextWidth: CGFloat = 180":
                "largeur maximale du titre écouté dans la pastille de la fiche : une mise en page de texte",
        ],
        "packages/MeeshySDK/Sources/MeeshyUI/Profile/ProfileHeroSignals.swift": [
            "static let minimumAvatarSize: CGFloat = 64":
                "seuil sous lequel la pastille d'écoute de la fiche se retire au repli de l'en-tête : une chorégraphie",
        ],
        "packages/MeeshySDK/Sources/MeeshyUI/Primitives/AvatarBadgeLayout.swift": [
            "static let spokenOnlySide: CGFloat = 1":
                "point sans couleur qui porte le libellé VoiceOver d'un badge que la loi ne dessine pas",
        ],
        "packages/MeeshySDK/Sources/MeeshyUI/Primitives/AvatarListeningOrbit.swift": [
            "public static let closingGap: CGFloat = 0.12":
                "part du tour laissée vide entre la fin et le début du titre : un angle, pas une taille",
        ],
        "packages/MeeshySDK/Sources/MeeshyUI/Theme/PresenceStyle.swift": [
            "public static let lineWidth: CGFloat = 3":
                "trait de l'onde d'ARRIVÉE « ici » : une animation autour du point, que la loi ne décrit pas",
        ],
        "apps/ios/Meeshy/Features/Contacts/FriendPreview.swift": [
            ".stroke(MeeshyColors.indigo600, style: StrokeStyle(lineWidth: 2.5, lineCap: .round, dash: [5, 5]))":
                "pointillé qui relie deux positions sur la carte de l'aperçu : aucun avatar",
            "static let width: CGFloat = 300":
                "largeur de la carte de l'aperçu d'ami : aucun avatar",
            "static let avatarSize: CGFloat = 56":
                "empreinte de l'avatar de l'aperçu d'ami : l'ENTRÉE de la loi",
            "static let mapHeight: CGFloat = 150":
                "hauteur de la carte de l'aperçu d'ami : aucun avatar",
        ],
        "apps/ios/Meeshy/Features/SharedLocation/Map/LocationMapPinsLayer.swift": [
            ".offset(x: -2, y: -2)":
                "calage de TOUTE la couche de vie sur le disque de l'épingle : il déplace l'empreinte, pas un badge",
            "static let height: Double = 22":
                "hauteur de la capsule d'âge sous une épingle grisée : hors de l'avatar",
            "static let nameMaxWidth: CGFloat = 120":
                "largeur maximale du nom sous une épingle : une mise en page de texte, hors de l'avatar",
        ],
        "apps/ios/Meeshy/Features/UnifiedMap/UnifiedMapPeopleRail.swift": [
            "static let avatarSize: CGFloat = 36":
                "empreinte de l'avatar du rail de la carte : l'ENTRÉE de la loi",
            "static let nameHeight: CGFloat = 12":
                "hauteur du nom sous une cellule du rail de la carte : une mise en page de texte",
        ],
        "apps/ios/Meeshy/Features/Main/Views/ConversationRowAvatar.swift": [
            ".offset(x: 0, y: -34)":
                "bulle « vu il y a… » au-dessus de l'avatar de ligne : un texte flottant, pas un badge",
        ],
        "apps/ios/Meeshy/Features/Main/Views/MoodSpotlight/MoodSpotlightCard.swift": [
            "static let avatarSize: CGFloat = 112":
                "empreinte de l'avatar de la carte d'humeur : l'ENTRÉE de la loi",
            ".overlay(Circle().stroke(Color.white.opacity(0.9), lineWidth: 3))":
                "contour blanc du visage de la carte d'humeur : une décoration, pas un badge",
            "lineWidth: 1.5":
                "bord de la carte d'humeur",
            ".shadow(color: .black.opacity(0.25), radius: 12, y: 6)":
                "ombre de la carte d'humeur",
            ".font(MeeshyFont.relative(17, weight: .bold))":
                "glyphe du bouton d'envoi de la réponse",
            ".frame(width: 44, height: 44)":
                "cible tactile du bouton d'envoi de la réponse",
        ],
        "apps/ios/Meeshy/Features/Stories/Views/StoryEntryMetrics.swift": [
            "static let labelWidth: CGFloat = 96":
                "largeur du nom sous une tuile du rail",
            "static let labelFontSize: CGFloat = 10":
                "corps du nom sous une tuile du rail",
            "static let height: CGFloat = 120":
                "hauteur de la bande du rail",
        ],
        "apps/ios/Meeshy/Features/Stories/Views/StoryTrayView.swift": [
            ".frame(width: 4, height: 4)":
                "points du nombre de stories, sous l'anneau : une décoration du rail, hors de la loi",
            ".offset(y: 28)":
                "points du nombre de stories, sous l'anneau : une décoration du rail, hors de la loi",
            ".stroke(Color.white.opacity(MeeshyOpacity.subtle), lineWidth: 3)":
                "piste de l'anneau de progression d'un ENVOI de story : une vignette d'envoi, pas un avatar",
            ".frame(width: 50, height: 50)":
                "anneau de progression d'un envoi de story, de dimension fixe",
            ".stroke(MeeshyColors.error, lineWidth: 3)":
                "anneau d'échec d'un envoi de story",
            "style: StrokeStyle(lineWidth: 3, lineCap: .round)":
                "arc de progression d'un envoi de story",
            ".font(.system(size: 12, weight: .bold))":
                "pourcentage figé dans l'anneau d'un envoi de story",
            ".font(.system(size: 10, weight: .bold))":
                "compte « +N » des envois empilés, figé dans son cercle",
            ".frame(width: 18, height: 18)":
                "pastille « +N » des envois empilés, posée sur la vignette d'envoi : pas sur un avatar",
            ".overlay(Circle().stroke(Color.black.opacity(MeeshyOpacity.medium), lineWidth: 1))":
                "bord de la pastille « +N » des envois empilés",
        ],
    ]

    private static let presenceColourHomes: [String: String] = [
        "packages/MeeshySDK/Sources/MeeshyUI/Theme/PresenceStyle.swift":
            "déclare la couleur de chaque état et celle du point « ici »",
        "packages/MeeshySDK/Sources/MeeshyUI/Primitives/MeeshyAvatar.swift":
            "l'atome : le seul à peindre le point d'un avatar",
    ]

    private static let labelledPresenceDisplays: [String: String] = [
        "packages/MeeshySDK/Sources/MeeshyUI/Profile/UserProfileSheet+Header.swift":
            "couleur du LIBELLÉ de présence de la fiche (« En ligne », « Vu il y a… ») : un texte, pas un point",
        "packages/MeeshySDK/Sources/MeeshyUI/Story/Canvas/StoryExportIdentityBadges.swift":
            "peinture du raster d'export : SwiftUI n'y entre pas, la géométrie vient de `screenLayout`, qui lit la loi",
        "apps/ios/Meeshy/Features/Contacts/SharedLocationsMapSection.swift":
            "teinte du repère MapKit : un repère, pas un point d'avatar",
        "apps/ios/Meeshy/Features/SharedLocation/Map/LocationMapPinsLayer.swift":
            "remet la couleur à l'atome du kit `MeeshyMapPinPresenceDot`, qui prend taille et place dans la loi",
        "apps/ios/Meeshy/Features/Stories/Views/StoryAuthorIdentityCard.swift":
            "point de 9 pt devant le libellé de présence de la carte d'auteur",
    ]

    private static let retiredEverywhere: [String: String] = [
        "AvatarBatteryPlacement": "avatarBadge(in:of:)",
        "AvatarListeningBand": "AvatarListeningOrbit",
        "badgeOffset": "AvatarBadgeLayout.moodCenter",
        "dotFraction": "StoryExportIdentityBadges.screenLayout",
        "rimFraction": "StoryExportIdentityBadges.screenLayout",
        "presenceRatio": "AvatarBadgeLayout.presenceDiameter()",
        "hereRatio": "AvatarBadgeLayout.presenceDiameter(here: true)",
        "presenceDotDiameter": "AvatarBadgeLayout.presenceDiameter()",
        "presenceRimWidth": "AvatarBadgeLayout.rim",
        "minimumHeightForNumber": "AvatarBadgeLayout.batteryShowsLevel",
        "storyRingOuterRadius": "AvatarBadgeLayout.orbitRadius",
    ]

    private static let retiredAtHome: [String: [String: String]] = [
        "BatteryGlyph.swift": [
            "size": "AvatarBadgeLayout.batteryIconHeight",
            "iconHeight": "AvatarBadgeLayout.batteryIconHeight",
        ],
        "PhoneReachabilityGlyph.swift": ["size": "AvatarBadgeLayout.cornerGlyph"],
        "PhoneCallViews.swift": ["size": "AvatarBadgeLayout.cornerGlyph"],
        "FallViews.swift": ["size": "AvatarBadgeLayout.cornerGlyph"],
        "InactivityAlertViews.swift": ["size": "AvatarBadgeLayout.cornerGlyph"],
        "AvatarCircleBadge.swift": [
            "ratio": "AvatarBadgeLayout.circleDiameter",
            "minimumDiameter": "AvatarBadgeLayout.circleDiameter",
            "maximumDiameter": "AvatarBadgeLayout.circleDiameter",
            "minimumAvatarSize": "AvatarBadgeLayout.drawsCircle",
            "isDrawn": "AvatarBadgeLayout.drawsCircle",
            "diameter": "AvatarBadgeLayout.circleDiameter",
            "centerOffset": "AvatarBadgeLayout.circleCenter",
        ],
        "AvatarListeningBand.swift": [
            "minimumAvatarSize": "AvatarBadgeLayout.drawsOrbit",
            "bandHeight": "AvatarBadgeLayout.orbitSide",
            "fontSize": "AvatarBadgeLayout.orbitFontSize",
            "isShown": "AvatarBadgeLayout.drawsOrbit",
        ],
        "AvatarListeningOrbit.swift": [
            "gap": "AvatarBadgeLayout.orbitRadius",
            "fontSize": "AvatarBadgeLayout.orbitFontSize",
            "radius": "AvatarBadgeLayout.orbitRadius",
            "side": "AvatarBadgeLayout.orbitSide",
        ],
        "MoodBadge.swift": ["glyphRatio": "AvatarBadgeLayout.moodGlyph"],
        "ProfileHeroSignals.swift": [
            "capsuleHeight": "AvatarBadgeLayout.batteryIconHeight",
            "iconHeight": "AvatarBadgeLayout.batteryIconHeight",
        ],
        "PresenceStyle.swift": [
            "minimumDiameter": "AvatarBadgeLayout.presenceDiameter()",
            "centerOffset": "AvatarBadgeLayout.presenceCenter",
        ],
        "StoryEntryMetrics.swift": ["badge": "StoryEntryMetrics.badges"],
    ]

    private static let railMetrics = "apps/ios/Meeshy/Features/Stories/Views/StoryEntryMetrics.swift"
    private static let railLawReading = "static var badges: AvatarBadgeLayout { avatarContext.badgeLayout }"

    // MARK: - Les règles

    private static func flaggedLines(_ pattern: NSRegularExpression,
                                     in source: BadgeLawSource) -> [(number: Int, text: String)] {
        let code = source.code as NSString
        let lineRanges = pattern.matches(in: source.code, range: NSRange(location: 0, length: code.length))
            .map { code.lineRange(for: NSRange(location: $0.range.location, length: 0)) }
            .reduce(into: [NSRange]()) { kept, range in
                if kept.last?.location != range.location { kept.append(range) }
            }
        return lineRanges.map { range in
            (number: code.substring(to: range.location).utf16.filter { $0 == 10 }.count + 1,
             text: code.substring(with: range).trimmingCharacters(in: .whitespacesAndNewlines))
        }
    }

    private static func faults(in sources: [BadgeLawSource],
                               guarded: (BadgeLawSource) -> Bool,
                               pattern: (BadgeLawSource) -> NSRegularExpression,
                               exemptions: [String: [String: String]] = [:]) -> [String] {
        sources.filter(guarded).flatMap { source -> [String] in
            let exempt = exemptions[source.path] ?? [:]
            return flaggedLines(pattern(source), in: source)
                .filter { exempt[$0.text] == nil }
                .map { "\(source.path):\($0.number) : \($0.text)" }
        }
    }

    private static func scaledSizes(_ sources: [BadgeLawSource], _ lexicon: BadgeLawLexicon) -> [String] {
        faults(in: sources,
               guarded: { _ in true },
               pattern: { $0.posesAvatar ? lexicon.scaledSize : lexicon.scaledAvatarSize },
               exemptions: scaleExemptions)
    }

    private static func hardCodedBadgeSizes(_ sources: [BadgeLawSource], _ lexicon: BadgeLawLexicon) -> [String] {
        faults(in: sources,
               guarded: { $0.drawsBadge },
               pattern: { _ in lexicon.sizeLiteral },
               exemptions: sizeLiteralExemptions)
    }

    private static func presenceColourReads(_ sources: [BadgeLawSource], _ lexicon: BadgeLawLexicon) -> [String] {
        faults(in: sources,
               guarded: { presenceColourHomes[$0.path] == nil && labelledPresenceDisplays[$0.path] == nil },
               pattern: { _ in lexicon.presenceColourRead })
    }

    private static func retiredDeclarations(_ sources: [BadgeLawSource]) throws -> [String] {
        let everywhere = try BadgeLawLexicon.declaration(of: Array(retiredEverywhere.keys))
        return try sources.flatMap { source -> [String] in
            let atHome = try retiredAtHome[source.name].map { try BadgeLawLexicon.declaration(of: Array($0.keys)) }
            return [everywhere, atHome].compactMap { $0 }.flatMap { pattern -> [String] in
                flaggedLines(pattern, in: source).map { "\(source.path):\($0.number) : \($0.text)" }
            }
        }
    }

    private static func isRailHost(_ source: BadgeLawSource) -> Bool {
        source.code.contains("StoryEntryMetrics")
    }

    private static func railNamedSizes(_ sources: [BadgeLawSource], _ lexicon: BadgeLawLexicon) -> [String] {
        faults(in: sources, guarded: isRailHost, pattern: { _ in lexicon.railNamedSize })
    }

    private static func deadExemptions(_ registry: [String: [String: String]],
                                       in sources: [BadgeLawSource],
                                       guarded: (BadgeLawSource) -> Bool,
                                       pattern: (BadgeLawSource) -> NSRegularExpression) -> [String] {
        registry.flatMap { entry -> [String] in
            let alive = Set(sources.filter { $0.path == entry.key && guarded($0) }
                .flatMap { source -> [String] in flaggedLines(pattern(source), in: source).map { $0.text } })
            return entry.value.keys.filter { !alive.contains($0) }.map { "\(entry.key) : \($0)" }
        }.sorted()
    }

    private func sample(_ path: String, _ text: String, _ lexicon: BadgeLawLexicon) -> BadgeLawSource {
        BadgeLawSource(path: path, text: text, lexicon: lexicon)
    }

    // MARK: - L'arbre

    func test_leBalayageVoitBienLArbre_etDeriveSesHotes() {
        let sources = Self.production
        XCTAssertGreaterThan(sources.count, 1_000, "la garde ne voit plus les sources")
        for tree in Self.scannedTrees {
            XCTAssertTrue(sources.contains { $0.path.hasPrefix(tree + "/") }, "arbre vide : \(tree)")
        }

        let hosts = Set(sources.filter(\.drawsBadge).map(\.name))
        let expected: Set<String> = [
            "MeeshyAvatar.swift", "AvatarBadgeLayout.swift", "MoodBadge.swift", "AvatarCircleBadge.swift",
            "AvatarListeningOrbit.swift", "MeeshyMapPinParts.swift", "StoryExportIdentityBadges.swift",
            "BatteryGlyph.swift", "PhoneReachabilityGlyph.swift", "StoryTrayView.swift", "FriendRowContent.swift",
            "ProfileOwnAvatar.swift",
        ]
        XCTAssertEqual(expected.subtracting(hosts), [], "un fichier qui dessine un badge n'est plus dérivé comme hôte")
        XCTAssertGreaterThan(sources.filter(\.posesAvatar).count, hosts.count,
                             "les fichiers qui posent un avatar ne sont plus dérivés")
    }

    func test_aucuneTailleDAvatarNiDeBadge_nEstMultiplieeParUnLitteralDecimal() throws {
        let lexicon = try BadgeLawLexicon()
        let faults = Self.scaledSizes(Self.production, lexicon)
        XCTAssertEqual(faults, [], "taille multipliée par un littéral : lire AvatarBadgeLayout (la loi), ou une exemption nommée")
    }

    func test_aucunFichierQuiDessineUnBadgeDAvatar_nEcritUneTailleEnDur() throws {
        let lexicon = try BadgeLawLexicon()
        let faults = Self.hardCodedBadgeSizes(Self.production, lexicon)
        XCTAssertEqual(faults, [], "taille en dur dans un fichier de badge : lire AvatarBadgeLayout (la loi), ou une exemption nommée")
    }

    func test_laCouleurDePresence_neSeLitQueDansLAtomeEtLesAffichagesLibelles() throws {
        let lexicon = try BadgeLawLexicon()
        let faults = Self.presenceColourReads(Self.production, lexicon)
        XCTAssertEqual(faults, [], "couleur de présence lue hors de l'atome : passer `presence` à MeeshyAvatar, ou inscrire l'affichage libellé")
    }

    func test_aucunSymboleRetireParLaLoi_neSeRedeclare() throws {
        let faults = try Self.retiredDeclarations(Self.production)
        XCTAssertEqual(faults, [], "symbole retiré de retour : sa valeur vient désormais d'AvatarBadgeLayout (la loi)")
    }

    func test_lesPastillesDuRailDeStories_sontDeriveesDeLaLoi() throws {
        let lexicon = try BadgeLawLexicon()
        let rail = Self.production.filter(Self.isRailHost)
        let metrics = try XCTUnwrap(rail.first { $0.path == Self.railMetrics }, "le rail n'a plus ses mesures")

        XCTAssertTrue(metrics.lines.contains(Self.railLawReading),
                      "les pastilles du rail ne lisent plus la loi sur l'empreinte de la tuile")
        XCTAssertTrue(rail.contains { $0.code.contains("badges.moodSide") },
                      "aucune tuile du rail ne prend plus le côté de sa pastille dans la loi")
        XCTAssertEqual(Self.railNamedSizes(Self.production, lexicon), [],
                       "le diamètre des pastilles du rail est dérivé de la loi `AvatarAdornments`, jamais une cote nommée")
    }

    func test_aucuneExemptionNEstMorte() throws {
        let lexicon = try BadgeLawLexicon()
        let sources = Self.production
        let paths = Set(sources.map(\.path))
        let names = Set(sources.map(\.name))

        XCTAssertEqual(
            Self.deadExemptions(Self.scaleExemptions, in: sources, guarded: { _ in true },
                                pattern: { $0.posesAvatar ? lexicon.scaledSize : lexicon.scaledAvatarSize }),
            [], "exemption d'échelle sans ligne fautive vivante")
        XCTAssertEqual(
            Self.deadExemptions(Self.sizeLiteralExemptions, in: sources, guarded: { $0.drawsBadge },
                                pattern: { _ in lexicon.sizeLiteral }),
            [], "exemption de taille sans ligne fautive vivante, ou pour un fichier qui ne dessine plus de badge")

        let silentReaders = (Array(Self.presenceColourHomes.keys) + Array(Self.labelledPresenceDisplays.keys))
            .filter { path in
                !sources.contains { $0.path == path && !Self.flaggedLines(lexicon.presenceColourRead, in: $0).isEmpty }
            }
        XCTAssertEqual(silentReaders.sorted(), [], "fichier inscrit qui ne lit plus la couleur de présence")
        XCTAssertEqual(Self.retiredAtHome.keys.filter { !names.contains($0) }.sorted(), [],
                       "fichier du registre des symboles retirés qui n'existe plus")
        XCTAssertTrue(paths.contains(Self.railMetrics), "les mesures du rail ont changé de fichier")
    }

    // MARK: - La garde peut tomber

    func test_leDetecteur_tombeSurUneTailleMultiplieeParUnLitteral_dansLesDeuxSens() throws {
        let lexicon = try BadgeLawLexicon()
        let named = sample("HandMadeDot.swift", "func dot(avatarSize: CGFloat) -> CGFloat { avatarSize * 0.26 }", lexicon)
        let host = sample("HandMadeMood.swift", "MeeshyAvatar(name: name, context: .custom(size))\nlet badge = 0.42 * context.size", lexicon)
        let divided = sample("HandMadeBattery.swift", "func pile(peerAvatar: CGFloat) -> CGFloat { CGFloat(peerAvatar) / 2.5 }", lexicon)
        let drawn = sample("HandMadeHalo.swift", "let layout = AvatarBadgeLayout(footprint: side)\nlet halo = diameter * 1.25", lexicon)

        XCTAssertEqual(Self.scaledSizes([named, host, divided, drawn], lexicon), [
            "HandMadeDot.swift:1 : func dot(avatarSize: CGFloat) -> CGFloat { avatarSize * 0.26 }",
            "HandMadeMood.swift:2 : let badge = 0.42 * context.size",
            "HandMadeBattery.swift:1 : func pile(peerAvatar: CGFloat) -> CGFloat { CGFloat(peerAvatar) / 2.5 }",
            "HandMadeHalo.swift:2 : let halo = diameter * 1.25",
        ])
    }

    func test_leDetecteur_laissePasserUneLectureDeLaLoi_unFacteurEntierEtUnFichierSansAvatar() throws {
        let lexicon = try BadgeLawLexicon()
        let law = sample("LawfulDot.swift", "func dot(avatarSize: CGFloat) -> CGFloat { AvatarBadgeLayout(footprint: avatarSize).presenceDiameter() }", lexicon)
        let whole = sample("LawfulRing.swift", "func ring(avatarSize: CGFloat) -> CGFloat { avatarSize * 2 + rim }", lexicon)
        let elsewhere = sample("Chart.swift", "func bar(size: CGFloat) -> CGFloat { size * 0.5 }", lexicon)
        let documented = sample("LawfulDoc.swift", "/**\n avatarSize * 0.26, autrefois.\n */\nMeeshyAvatar(name: name) // size * 0.3\n/// footprint * 0.3", lexicon)

        XCTAssertEqual(Self.scaledSizes([law, whole, elsewhere, documented], lexicon), [])
    }

    func test_leDetecteur_tombeSurUneTailleEnDur_dansUnFichierQuiPoseUnBadge() throws {
        let lexicon = try BadgeLawLexicon()
        let framed = sample("HandMadeBadge.swift", "let layout = AvatarBadgeLayout(footprint: size)\nCircle().frame(width: 12, height: 12)", lexicon)
        let lettered = sample("HandMadeLevel.swift", "MeeshyBatteryLevelIcon(level: level, charging: false, tint: tint, height: layout.batteryIconHeight, showsNumber: true)\nText(level).font(.system(size: 9.5))", lexicon)
        let declared = sample("HandMadeMoodCall.swift", "MeeshyMoodBadge(emoji: emoji, layout: layout)\nprivate static let dotSize: CGFloat = 10", lexicon)
        let placed = sample("HandMadeCorner.swift", "glyph.avatarBadge(in: .topLeading, of: layout)\n    .offset(x: -3, y: 2)", lexicon)
        let typed = sample("HandMadeGlyph.swift", "glyph.avatarBadgeRim(color, width: layout.rim)\n    .font(MeeshyFont.relative(11, weight: .bold))", lexicon)

        XCTAssertEqual(Self.hardCodedBadgeSizes([framed, lettered, declared, placed, typed], lexicon), [
            "HandMadeBadge.swift:2 : Circle().frame(width: 12, height: 12)",
            "HandMadeLevel.swift:2 : Text(level).font(.system(size: 9.5))",
            "HandMadeMoodCall.swift:2 : private static let dotSize: CGFloat = 10",
            "HandMadeCorner.swift:2 : .offset(x: -3, y: 2)",
            "HandMadeGlyph.swift:2 : .font(MeeshyFont.relative(11, weight: .bold))",
        ])
    }

    func test_leDetecteur_laissePasserUneTailleLueDansLaLoi_etUnFichierQuiNePoseAucunBadge() throws {
        let lexicon = try BadgeLawLexicon()
        let lawful = sample("LawfulBadge.swift", "let layout = AvatarBadgeLayout(footprint: size)\nCircle().frame(width: layout.circleDiameter, height: layout.circleDiameter)\n    .offset(x: 0, y: 0)\n    .padding(layout.rim * 2)", lexicon)
        let plain = sample("PlainRow.swift", "HStack(spacing: 12) { MeeshyAvatar(name: name, context: .custom(44)) }.frame(height: 56)", lexicon)

        XCTAssertEqual(Self.hardCodedBadgeSizes([lawful, plain], lexicon), [])
    }

    func test_leDetecteur_uneExemptionNeCouvreQueSaLigne_dansSonFichier() throws {
        let lexicon = try BadgeLawLexicon()
        let home = "apps/ios/Meeshy/Features/Stories/Views/StoryEntryMetrics.swift"
        let exempted = "static let labelWidth: CGFloat = 96"
        let inside = sample(home, "let badges = AvatarBadgeLayout(footprint: side)\n\(exempted)\nstatic let addedSide: CGFloat = 22", lexicon)
        let stranger = sample("OtherTile.swift", "let badges = AvatarBadgeLayout(footprint: side)\n\(exempted)", lexicon)

        XCTAssertEqual(Self.hardCodedBadgeSizes([inside, stranger], lexicon), [
            "\(home):3 : static let addedSide: CGFloat = 22",
            "OtherTile.swift:2 : \(exempted)",
        ])
    }

    func test_leDetecteur_tombeSurUnPointDePresencePeintALaMain() throws {
        let lexicon = try BadgeLawLexicon()
        let row = sample("HandMadeRow.swift", "Circle().fill(presence.dotColor).frame(width: side, height: side)", lexicon)
        let here = sample("HandMadeHere.swift", "Circle().fill(PresenceStyle.hereDotColor)", lexicon)

        XCTAssertEqual(Self.presenceColourReads([row, here], lexicon), [
            "HandMadeRow.swift:1 : Circle().fill(presence.dotColor).frame(width: side, height: side)",
            "HandMadeHere.swift:1 : Circle().fill(PresenceStyle.hereDotColor)",
        ])
    }

    func test_leDetecteur_laisseLAtomeEtUnAffichageLibelle_lireLaCouleurDePresence() throws {
        let lexicon = try BadgeLawLexicon()
        let atom = sample("packages/MeeshySDK/Sources/MeeshyUI/Primitives/MeeshyAvatar.swift", "Circle().fill(presence.dotColor)", lexicon)
        let labelled = sample("apps/ios/Meeshy/Features/Stories/Views/StoryAuthorIdentityCard.swift", "Circle().fill(state.dotColor)", lexicon)
        let quoted = sample("PersonAvatar.swift", "/// résolue par `PresenceState.dotColor`.\nlet person = 1", lexicon)

        XCTAssertEqual(Self.presenceColourReads([atom, labelled, quoted], lexicon), [])
    }

    func test_leDetecteur_tombeSurUnSymboleRetireQuiSeRedeclare() throws {
        let lexicon = try BadgeLawLexicon()
        let anywhere = sample("NewBadge.swift", "private static let presenceRatio: CGFloat = 0.26\nstatic func storyRingOuterRadius(avatarSize: CGFloat) -> CGFloat { avatarSize }", lexicon)
        let home = sample("packages/MeeshySDK/Sources/MeeshyUI/Primitives/MoodBadge.swift", "public static let glyphRatio: CGFloat = 0.65", lexicon)
        let glyph = sample("apps/ios/Meeshy/Features/Battery/BatteryGlyph.swift", "let size: CGFloat", lexicon)

        XCTAssertEqual(try Self.retiredDeclarations([anywhere, home, glyph]), [
            "NewBadge.swift:1 : private static let presenceRatio: CGFloat = 0.26",
            "NewBadge.swift:2 : static func storyRingOuterRadius(avatarSize: CGFloat) -> CGFloat { avatarSize }",
            "packages/MeeshySDK/Sources/MeeshyUI/Primitives/MoodBadge.swift:1 : public static let glyphRatio: CGFloat = 0.65",
            "apps/ios/Meeshy/Features/Battery/BatteryGlyph.swift:1 : let size: CGFloat",
        ])
    }

    func test_leDetecteur_laissePasserUnHomonymePlusLong_uneLectureDeLaLoiEtUnNomCommunHorsDeSonFichier() throws {
        let lexicon = try BadgeLawLexicon()
        let longer = sample("BatteryCard.swift", "static let presenceRatioLabel = \"ratio\"", lexicon)
        let reading = sample("Reader.swift", "let ratio = AvatarAdornments.Law.presenceRatio", lexicon)
        let common = sample("CommentQuotedMedia.swift", "private static let glyphRatio: CGFloat = 0.42\nlet size: CGFloat", lexicon)

        XCTAssertEqual(try Self.retiredDeclarations([longer, reading, common]), [])
    }

    func test_leDetecteur_tombeSurUneCoteNommeeDansLeRail_etLaisseSaCibleTactile() throws {
        let lexicon = try BadgeLawLexicon()
        let named = sample("StoryTrayPlus.swift", "let badges = StoryEntryMetrics.badges\nplus.frame(width: MeeshyControlSize.compact, height: MeeshyControlSize.compact)", lexicon)
        let lawful = sample("StoryTrayMood.swift", "let badges = StoryEntryMetrics.badges\nmood.frame(width: badges.moodSide, height: badges.moodSide)\n    .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)", lexicon)
        let elsewhere = sample("ComposerBar.swift", "plus.frame(width: MeeshyControlSize.compact, height: MeeshyControlSize.compact)", lexicon)

        XCTAssertEqual(Self.railNamedSizes([named, lawful, elsewhere], lexicon), [
            "StoryTrayPlus.swift:2 : plus.frame(width: MeeshyControlSize.compact, height: MeeshyControlSize.compact)",
        ])
    }

    func test_leDetecteur_denonceUneExemptionSansLigneFautiveVivante() throws {
        let lexicon = try BadgeLawLexicon()
        let registry = ["Gone.swift": ["static let oldSide: CGFloat = 4": "raison"]]
        let moved = sample("Gone.swift", "let layout = AvatarBadgeLayout(footprint: side)\nstatic let newSide: CGFloat = 4", lexicon)
        let cured = sample("Gone.swift", "let layout = AvatarBadgeLayout(footprint: side)\nstatic let oldSide: CGFloat = layout.rim", lexicon)
        let living = sample("Gone.swift", "let layout = AvatarBadgeLayout(footprint: side)\nstatic let oldSide: CGFloat = 4", lexicon)
        func dead(_ source: BadgeLawSource) -> [String] {
            Self.deadExemptions(registry, in: [source], guarded: { $0.drawsBadge }, pattern: { _ in lexicon.sizeLiteral })
        }

        XCTAssertEqual(dead(moved), ["Gone.swift : static let oldSide: CGFloat = 4"])
        XCTAssertEqual(dead(cured), ["Gone.swift : static let oldSide: CGFloat = 4"])
        XCTAssertEqual(dead(living), [])
    }

    // MARK: - La lecture de l'arbre

    private static let scannedTrees = ["packages/MeeshySDK/Sources/MeeshyUI", "apps/ios/Meeshy"]

    private static let production: [BadgeLawSource] = loadProduction()

    private static var repoRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // .../Tests/MeeshySDKTests/Guards
            .deletingLastPathComponent()   // .../Tests/MeeshySDKTests
            .deletingLastPathComponent()   // .../Tests
            .deletingLastPathComponent()   // .../MeeshySDK
            .deletingLastPathComponent()   // .../packages
            .deletingLastPathComponent()   // racine du dépôt
    }

    private static func loadProduction() -> [BadgeLawSource] {
        guard let lexicon = try? BadgeLawLexicon() else { return [] }
        return scannedTrees.flatMap { tree -> [BadgeLawSource] in
            let root = repoRoot.appendingPathComponent(tree)
            guard let enumerator = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil) else {
                return []
            }
            return enumerator.compactMap { $0 as? URL }
                .filter { $0.pathExtension == "swift" }
                .compactMap { url -> BadgeLawSource? in
                    guard let text = try? String(contentsOf: url, encoding: .utf8) else { return nil }
                    let path = tree + (url.path.components(separatedBy: tree).last ?? "")
                    return BadgeLawSource(path: path, text: text, lexicon: lexicon)
                }
        }
    }
}

// MARK: - Une source, commentaires retirés

private struct BadgeLawSource: Sendable {
    let path: String
    let code: String
    let drawsBadge: Bool
    let posesAvatar: Bool

    init(path: String, text: String, lexicon: BadgeLawLexicon) {
        let code = lexicon.strippingComments(text)
        let drawsBadge = lexicon.isFound(lexicon.badgeMarker, in: code)
        self.path = path
        self.code = code
        self.drawsBadge = drawsBadge
        self.posesAvatar = drawsBadge || lexicon.isFound(lexicon.avatarHost, in: code)
    }

    var name: String { (path as NSString).lastPathComponent }

    var lines: [String] {
        code.components(separatedBy: "\n").map { $0.trimmingCharacters(in: .whitespaces) }
    }
}

// MARK: - Les motifs

private struct BadgeLawLexicon {
    let blockComment: NSRegularExpression
    let lineComment: NSRegularExpression
    let badgeMarker: NSRegularExpression
    let avatarHost: NSRegularExpression
    let scaledAvatarSize: NSRegularExpression
    let scaledSize: NSRegularExpression
    let sizeLiteral: NSRegularExpression
    let presenceColourRead: NSRegularExpression
    let railNamedSize: NSRegularExpression

    static let blockCommentPattern = #"^[ \t]*/\*.*?\*/"#
    static let lineCommentPattern = #"(^|[ \t])//.*$"#

    static let badgeMarkerPatterns = [
        #"\bAvatarAdornments\b"#,
        #"\bAvatarBadgeLayout\b"#,
        #"\.badgeLayout\b"#,
        #"\.avatarBadge\((?:centeredAt|in):"#,
        #"\.avatarBadgeRim\("#,
        #"\.avatarBatteryPlate\("#,
        #"\bAvatarCornerDisc\("#,
        #"\bAvatarBatteryBadge\("#,
        #"\bAvatarUndrawnBadge\("#,
        #"\bMeeshyMoodBadge\("#,
        #"\bAvatarCircleBadgeView\("#,
        #"\bAvatarListeningOrbit\("#,
        #"\bAvatarListeningLive\("#,
        #"\bAvatarListeningOverlay\("#,
        #"\bMeeshyMapPinPresenceDot\("#,
        #"\bMeeshyBatteryLevelIcon\("#,
    ]

    static let avatarHostPattern = #"\b\w*[aA]vatar\w*\("#

    static let avatarSizeName = #"(?:avatar\w*|\w+Avatar\w*|footprint|nominal)"#
    static let anySizeName = #"(?:avatar\w*|\w+Avatar\w*|footprint|nominal|size|side|diameter|badge\w*|\w+Badge\w*)"#
    static let decimal = #"\d+\.\d+"#

    static let sizeLiteralPatterns = [
        #"(?<![\w.])(?:width|height|size|lineWidth|diameter|side|footprint|avatarSize|outerRadius|x|y)[ \t]*:[ \t]*-?(?!0(?:\.0+)?[ \t]*(?:[,)]|$))\d+(?:\.\d+)?[ \t]*(?=[,)]|$)"#,
        #"\bMeeshy\w*Font\.\w+\([ \t]*\d"#,
        #"\b(?:let|var)[ \t]+(?:\w*(?:Size|Side|Diameter|Width|Height|Radius|Inset|Offset|Gap|Outset)|size|side|diameter|width|height|radius|inset|offset|gap)[ \t]*(?::[ \t]*[\w.]+)?[ \t]*=[ \t]*-?\d+(?:\.\d+)?[ \t]*$"#,
    ]

    static let presenceColourReadPattern = #"\.dotColor\b|\bhereDotColor\b"#
    static let railNamedSizePattern = #"\bMeeshyControlSize\.(?!tapTarget\b)\w+"#
    static let declarationKeywords = #"\b(?:let|var|func|struct|enum|class)[ \t]+"#

    init() throws {
        blockComment = try NSRegularExpression(pattern: Self.blockCommentPattern,
                                               options: [.anchorsMatchLines, .dotMatchesLineSeparators])
        lineComment = try NSRegularExpression(pattern: Self.lineCommentPattern, options: [.anchorsMatchLines])
        badgeMarker = try NSRegularExpression(pattern: Self.badgeMarkerPatterns.joined(separator: "|"))
        avatarHost = try NSRegularExpression(pattern: Self.avatarHostPattern)
        scaledAvatarSize = try NSRegularExpression(pattern: Self.scaled(Self.avatarSizeName))
        scaledSize = try NSRegularExpression(pattern: Self.scaled(Self.anySizeName))
        sizeLiteral = try NSRegularExpression(pattern: Self.sizeLiteralPatterns.joined(separator: "|"),
                                              options: [.anchorsMatchLines])
        presenceColourRead = try NSRegularExpression(pattern: Self.presenceColourReadPattern)
        railNamedSize = try NSRegularExpression(pattern: Self.railNamedSizePattern)
    }

    static func scaled(_ name: String) -> String {
        let sizeThenFactor: [String] = [#"\b"#, name, #"\b\)*[ \t]*[*/][ \t]*"#, decimal, #"\b"#]
        let factorThenSize: [String] = [#"(?<![\w.])"#, decimal, #"[ \t]*\*[ \t]*(?:\w+\.)*"#, name, #"\b"#]
        return sizeThenFactor.joined() + "|" + factorThenSize.joined()
    }

    static func declaration(of names: [String]) throws -> NSRegularExpression {
        try NSRegularExpression(pattern: declarationKeywords + "(?:" + names.sorted().joined(separator: "|") + #")\b"#)
    }

    func isFound(_ pattern: NSRegularExpression, in code: String) -> Bool {
        pattern.firstMatch(in: code, range: NSRange(location: 0, length: (code as NSString).length)) != nil
    }

    func strippingComments(_ text: String) -> String {
        let source = text as NSString
        let blocks = blockComment.matches(in: text, range: NSRange(location: 0, length: source.length))
        let kept = blocks.reduce(into: (code: "", cursor: 0)) { state, block in
            let before = NSRange(location: state.cursor, length: block.range.location - state.cursor)
            let lineBreaks = source.substring(with: block.range).utf16.filter { $0 == 10 }.count
            state.code += source.substring(with: before) + String(repeating: "\n", count: lineBreaks)
            state.cursor = block.range.location + block.range.length
        }
        let withoutBlocks = kept.code + source.substring(from: kept.cursor)
        return lineComment.stringByReplacingMatches(
            in: withoutBlocks,
            range: NSRange(location: 0, length: (withoutBlocks as NSString).length),
            withTemplate: "$1")
    }
}
