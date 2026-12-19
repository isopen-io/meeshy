import XCTest
@testable import Meeshy

/// **LE CŒUR D'UN COMMENTAIRE NE SE DÉRIVE PLUS D'UN ROSTER** (#20410).
///
/// `CommentHeartLedger.reconcile` lisait `aggregation.userIds` — la liste des
/// réacteurs portée par `comment:reaction-added` / `-removed` — pour savoir si
/// MON cœur est posé. Trois conséquences, et la troisième est celle qui arme le
/// piège :
///
/// 1. la passerelle s'apprête à COUPER ce roster de la charge (#20410, étape 3),
///    ce que les clients déployés paieraient : sans roster, l'ancien code rendait
///    « un cœur de trop » à tout lecteur ayant aimé ;
/// 2. sur les deux chemins d'ACK, le roster est déjà FILTRÉ par lecteur
///    (#20337) — un blocage pouvait donc éteindre un cœur en silence ;
/// 3. le roster reste SERVI aujourd'hui : rien ne rougit si quelqu'un le relit.
///    D'où cette garde, et pas seulement un correctif.
///
/// Inventaire VIDE : il n'y a pas de lecture légitime du roster pour décider
/// d'un cœur. Quand elle tombe, la réparation est de dériver de l'ACTEUR et de
/// la DIRECTION (`CommentHeartLedger.HeartChange`), jamais d'ajouter une ligne
/// d'exemption.
final class CommentHeartRosterIndependenceGuardTests: XCTestCase {

    /// Les deux orthographes mesurées le 2026-11-27 : l'accès direct à la charge
    /// et le nom du paramètre que les trois applicateurs se passaient.
    private static let forbiddenForms = [
        "aggregation.userIds",
        "reactorUserIds",
    ]

    private static let sourceFolders = [
        "apps/ios/Meeshy",
        "packages/MeeshySDK/Sources",
    ]

    private static var repoRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Comments
            .deletingLastPathComponent()   // Features
            .deletingLastPathComponent()   // MeeshyTests
            .deletingLastPathComponent()   // apps/ios
            .deletingLastPathComponent()   // apps
            .deletingLastPathComponent()   // repo root
    }

    private static func sourceFiles() -> [URL] {
        sourceFolders.flatMap { folder -> [URL] in
            let url = repoRoot.appendingPathComponent(folder)
            let walker = FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil)
            return (walker?.compactMap { $0 as? URL } ?? []).filter { $0.pathExtension == "swift" }
        }
    }

    func test_noProductionSourceDerivesAHeartFromTheReactorRoster() throws {
        let files = Self.sourceFiles()
        /* Une garde négative dont le balayage rend `[]` reste VERTE : elle
           prouve d'abord qu'elle regarde le vrai dépôt. */
        XCTAssertGreaterThan(files.count, 1_000, "la garde doit balayer les sources réelles de l'app et du SDK")

        var found: [String] = []
        for file in files {
            let lines = AppSourceGuard.strippedLines(try AppSourceGuard.text(at: file))
            let hits = lines.filter { line in Self.forbiddenForms.contains { line.contains($0) } }
            found += hits.map { "\(file.lastPathComponent): \($0.trimmingCharacters(in: .whitespaces))" }
        }

        XCTAssertEqual(found, [], "un cœur se dérive de l'ACTEUR et de la DIRECTION, jamais du roster des réacteurs (#20410)")
    }

    /// La garde reconnaît bien ce qu'elle refuse — sans quoi son inventaire vide
    /// ne dirait rien (la faute du cycle 107 : un balayage qui mesure la
    /// popularité d'un idiome au lieu d'une propriété).
    func test_theGuardRecognisesWhatItForbids() {
        let offending = AppSourceGuard.strippedLines(
            "let mine = event.aggregation.userIds.contains(myUserId)  // decides my heart"
        )
        XCTAssertTrue(offending.contains { line in Self.forbiddenForms.contains { line.contains($0) } })

        let innocent = AppSourceGuard.strippedLines(
            "// historique : ce site lisait aggregation.userIds avant #20410\nlet mine = actorUserId == myUserId\n"
        )
        XCTAssertFalse(
            innocent.contains { line in Self.forbiddenForms.contains { line.contains($0) } },
            "un commentaire qui RACONTE l'ancienne lecture n'est pas une lecture — le stripper doit l'avoir retiré"
        )
    }
}

// MARK: - #24722 — le repli REST sert les quatre réactions
//
// Cette garde vit DANS ce fichier, et non dans le sien, pour une raison
// mesurable : un fichier de test NEUF doit être inscrit dans le
// `project.pbxproj` COMMITTÉ (`apps/ios/scripts/check_test_registration.sh`,
// #6839), ce que seul `xcodegen generate` produit — indisponible depuis un
// conteneur Linux. Un fichier neuf poussé d'ici serait donc soit un pbxproj
// édité à la main (interdit), soit une suite JAMAIS JOUÉE qui ne rougit nulle
// part. L'hôte est la garde de source voisine, de la même famille.

/// **LE REPLI REST D'UNE RÉACTION DE COMMENTAIRE NE FILTRE PAS SUR L'EMOJI** (#24722).
///
/// `CommentHeartTransport.deliver` portait `guard emoji == StoryViewerView.heartEmoji
/// else { return false }` devant son repli REST. Ce n'était pas une règle produit :
/// c'était le constat que `likeComment` / `unlikeComment` du SDK n'avaient aucun
/// moyen de NOMMER l'emoji. Les deux le portent désormais, et le garde est parti.
///
/// Ce qu'il coûtait, et pourquoi une garde plutôt qu'un simple correctif :
/// socket coupée, une réaction 🤣 👍 👎 rendait `deliver == false`, donc l'optimiste
/// était annulé sous le doigt — pendant qu'un ❤️, lui, aboutissait. Le remettre ne
/// casserait AUCUNE compilation et ne ferait rougir aucun témoin de valeur : le
/// chemin n'a pas de couture (`SocialSocketManager.shared`, `PostService.shared`),
/// donc rien ne l'exerce. D'où une garde de SOURCE.
///
/// Ce que la garde NE prouve pas, et il faut le dire : que l'emoji arrive bien sur
/// le fil. C'est le travail des témoins du SDK
/// (`PostServiceTests.testLikeCommentCarriesTheNonHeartEmoji`,
/// `…testUnlikeCommentCarriesTheEmojiItRemoves`), et ils s'écrivent sur une réaction
/// AUTRE que le cœur — sur un cœur, le défaut `'❤️'` de `LikeSchema` rend le même
/// verdict avec ou sans corps (leçon 261).
///
/// Inventaire VIDE : il n'existe aucune réaction de commentaire que le repli ait
/// une raison légitime de refuser par son emoji. Quand elle tombe, la réparation
/// est de faire porter l'emoji au transport, jamais d'ajouter une exemption.
final class CommentReactionFallbackEmojiGuardTests: XCTestCase {

    /// Les deux polarités : refuser un non-cœur, ou n'admettre que le cœur.
    /// La garde est FICHIER-scopée — comparer un emoji au cœur est parfaitement
    /// légitime ailleurs (choisir un glyphe, classer une pile).
    private static let forbiddenForms = [
        "emoji == StoryViewerView.heartEmoji",
        "emoji != StoryViewerView.heartEmoji",
        "emoji == MeeshyQuickReactions.heart",
        "emoji != MeeshyQuickReactions.heart",
    ]

    private static var repoRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Comments
            .deletingLastPathComponent()   // Features
            .deletingLastPathComponent()   // MeeshyTests
            .deletingLastPathComponent()   // apps/ios
            .deletingLastPathComponent()   // apps
            .deletingLastPathComponent()   // repo root
    }

    private static var transportFile: URL {
        repoRoot.appendingPathComponent("apps/ios/Meeshy/Features/Main/Views/CommentHeartTransport.swift")
    }

    func test_theRestFallbackDoesNotGateOnTheEmoji() throws {
        let text = try AppSourceGuard.text(at: Self.transportFile)
        /* Une garde négative dont le balayage rend `[]` reste VERTE : elle prouve
           d'abord qu'elle lit le vrai fichier, et que ce fichier EST le transport. */
        let lines = AppSourceGuard.strippedLines(text)
        XCTAssertGreaterThan(lines.count, 10, "la garde doit lire le vrai transport")
        XCTAssertTrue(
            lines.contains { $0.contains("unlikeComment(") } && lines.contains { $0.contains("likeComment(") },
            "le fichier lu doit bien porter le repli REST que cette garde garde"
        )

        let found = lines
            .filter { line in Self.forbiddenForms.contains { line.contains($0) } }
            .map { $0.trimmingCharacters(in: .whitespaces) }

        XCTAssertEqual(found, [], "le repli REST sert les QUATRE réactions — il ne se referme pas sur le cœur (#24722)")
    }

    /// La garde reconnaît ce qu'elle refuse — et surtout, elle NE le reconnaît pas
    /// dans une prose qui le raconte. Le doc-comment du transport CITE la forme
    /// interdite pour expliquer son retrait : sans dépouillement des commentaires,
    /// cette garde se déclencherait sur sa propre explication.
    func test_theGuardRecognisesWhatItForbidsAndIgnoresProseAboutIt() {
        let offending = AppSourceGuard.strippedLines(
            "guard emoji == StoryViewerView.heartEmoji else { return false }"
        )
        XCTAssertTrue(
            offending.contains { line in Self.forbiddenForms.contains { line.contains($0) } },
            "la garde doit voir le garde qu'elle interdit"
        )

        let innocent = AppSourceGuard.strippedLines(
            "// #24722 — le garde `emoji == StoryViewerView.heartEmoji` qui vivait ici est parti\n"
            + "try await PostService.shared.likeComment(postId: postId, commentId: commentId, emoji: emoji)\n"
        )
        XCTAssertFalse(
            innocent.contains { line in Self.forbiddenForms.contains { line.contains($0) } },
            "une prose qui RACONTE l'ancien garde n'est pas un garde — le stripper doit l'avoir retirée"
        )
    }
}
