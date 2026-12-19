import XCTest
import SwiftUI
@testable import MeeshyUI

/// `MeeshyMoodBadge` — atome extrait le 2026-08-22 (lot 3 de la Lentille)
/// pour que la pastille d'humeur ne soit pas écrite TROIS fois : l'avatar
/// (`MeeshyAvatar.moodBadge`), la pastille « moi » du rail Lentille, et — sans
/// cette extraction — chaque auteur du rail, dont le lot 3 rétablit le mood.
///
/// Ce qui se teste ici est ce qui peut régresser sans qu'aucune vue ne le
/// dise : le portillon d'animation et la trame du ressort. Le rendu lui-même
/// n'est pas inspectable (aucun framework d'inspection SwiftUI dans ce dépôt),
/// mais les deux appelants passent par CES symboles.
@MainActor
final class MoodBadgeTests: XCTestCase {

    // MARK: - Portillon : Reduce Motion ÉTEINT, il ne raccourcit pas

    /// `.repeatForever` est la seule famille d'animation qui ne s'arrête
    /// jamais d'elle-même : elle tourne tant que la vue est à l'écran. Les
    /// utilisateurs activent Reduce Motion parce qu'un mouvement soutenu
    /// déclenche vertige, nausée ou migraine (troubles vestibulaires) —
    /// WCAG 2.3.3 et la HIG demandent tous deux qu'on l'honore.
    func test_shouldAnimate_isFalseUnderReduceMotion_evenWhenTheCallerAsksForIt() {
        XCTAssertFalse(
            MeeshyMoodBadge.shouldAnimate(animates: true, reduceMotion: true),
            "Reduce Motion doit ÉTEINDRE le ressort. Le ressort historique de " +
            "`MeeshyAvatar.moodBadge` ne consultait ni `accessibilityReduceMotion` ni " +
            "`meeshyForceReduceMotion` : sur la trail de stories, une animation sans fin " +
            "restait hors de portée du réglage."
        )
    }

    /// Le réglage peut seulement RETIRER l'animation — jamais l'ajouter là où
    /// l'appelant n'en veut pas (contextes de liste : N ressorts simultanés
    /// pendant le défilement, précédent « hog device 2026-07-03 »).
    func test_shouldAnimate_staysFalseWhenTheCallerDoesNotAskForIt() {
        XCTAssertFalse(MeeshyMoodBadge.shouldAnimate(animates: false, reduceMotion: false))
        XCTAssertFalse(MeeshyMoodBadge.shouldAnimate(animates: false, reduceMotion: true))
    }

    func test_shouldAnimate_isTrueOnlyWhenBothAgree() {
        XCTAssertTrue(MeeshyMoodBadge.shouldAnimate(animates: true, reduceMotion: false))
    }

    /// Témoin de discrimination : le portillon doit dépendre des DEUX
    /// entrées. Une implémentation qui rendrait `animates` tel quel (l'état
    /// AVANT ce lot) passerait les trois témoins ci-dessus sauf le premier —
    /// celui-ci l'énonce comme une table complète, pour qu'un futur
    /// raccourci ne puisse pas la réduire à une seule variable.
    func test_gate_isTheConjunctionOfIntentAndSetting() {
        let table: [(animates: Bool, reduceMotion: Bool, expected: Bool)] = [
            (true,  false, true),
            (true,  true,  false),
            (false, false, false),
            (false, true,  false),
        ]
        for row in table {
            XCTAssertEqual(
                MeeshyMoodBadge.shouldAnimate(animates: row.animates, reduceMotion: row.reduceMotion),
                row.expected,
                "animates=\(row.animates), reduceMotion=\(row.reduceMotion)"
            )
        }
    }

    // MARK: - Trame du ressort (reprise trait pour trait de MeeshyAvatar)

    func test_spring_reproducesTheHistoricalAvatarPulse() {
        XCTAssertEqual(MeeshyMoodBadge.restingScale, 1.0)
        XCTAssertEqual(MeeshyMoodBadge.pulsedScale, 1.18)
        XCTAssertEqual(MeeshyMoodBadge.springResponse, 0.5)
        XCTAssertEqual(MeeshyMoodBadge.springDamping, 0.4)
        let layout = AvatarBadgeLayout(footprint: 44)
        XCTAssertEqual(layout.moodGlyph / layout.moodSide, 0.65, accuracy: 0.0001)
    }

    /// Le départ décalé au hasard existe pour qu'une rangée de pastilles ne
    /// respire pas à l'unisson. Un délai maximal nul les remettrait en phase
    /// sans qu'aucun test de rendu ne le voie.
    func test_startDelay_isStaggered_notInstant() {
        XCTAssertGreaterThan(MeeshyMoodBadge.maximumStartDelay, 0)
        XCTAssertEqual(MeeshyMoodBadge.maximumStartDelay, 1.5)
    }

    // MARK: - Garde de source : une seule écriture du ressort

    /// `MeeshyAvatar` doit DÉLÉGUER, plus réimplémenter. Sans ce témoin, une
    /// copie du ressort pourrait revenir dans l'avatar et échapper au
    /// portillon d'accessibilité qui, lui, ne vit que dans l'atome.
    func test_meeshyAvatar_delegatesTheMoodPulseToTheAtom() throws {
        let avatar = try Self.source("Primitives/MeeshyAvatar.swift")
        XCTAssertTrue(
            avatar.contains("MeeshyMoodBadge("),
            "MeeshyAvatar doit monter l'atome partagé."
        )
        XCTAssertFalse(
            avatar.contains("repeatForever"),
            "MeeshyAvatar ne doit plus porter de `repeatForever` : le seul ressort de " +
            "pastille d'humeur vit dans `MoodBadge.swift`, derrière le portillon Reduce " +
            "Motion."
        )
    }

    /// L'atome, lui, DOIT consulter le réglage — système et override in-app.
    func test_theAtom_consultsBothReduceMotionSources() throws {
        let badge = try Self.source("Primitives/MoodBadge.swift")
        XCTAssertTrue(
            badge.contains("@Environment(\\.accessibilityReduceMotion)"),
            "L'atome doit lire le réglage système."
        )
        XCTAssertTrue(
            badge.contains("@Environment(\\.meeshyForceReduceMotion)"),
            "…et l'override in-app, qui ne peut que RENFORCER le réglage système " +
            "(`MeeshyMotion.shouldReduce`)."
        )
        XCTAssertTrue(
            badge.contains("MeeshyMotion.shouldReduce("),
            "La résolution passe par la règle partagée, jamais par un `||` recopié."
        )
    }

    /// Le contour se peint en huit copies masquées de la silhouette, sous une
    /// échelle qui peut bouger : aplaties en UNE texture Metal, elles se
    /// composent une fois au lieu de huit masques par image (#9868).
    func test_theOutline_isFlattenedIntoOneTexture() throws {
        let badge = try Self.source("Primitives/MoodBadge.swift")
        XCTAssertTrue(
            badge.contains(".drawingGroup()"),
            "Les huit copies du contour doivent être rastérisées par `.drawingGroup()`."
        )
    }

    /// L'onde « ici » tourne en `repeatForever` : quittant l'écran, elle doit
    /// être REMPLACÉE par une valeur posée sans animation, sans quoi une vue
    /// couverte la garde vivante (#9868).
    func test_theHereWave_stopsWhenItLeavesTheScreen() throws {
        let waves = try Self.source("Primitives/PresenceDotWaves.swift")
        XCTAssertTrue(
            waves.contains(".onDisappear"),
            "PresenceHereWaveView doit arrêter son onde à la disparition."
        )
    }

    // MARK: - Le toucher (#10528)

    /// La pastille a le côté de la loi des badges : une vingtaine de points
    /// dans la liste, douze au plus petit. Sa cible, elle, ne descend jamais
    /// sous 44 pt.
    func test_hitDiameter_neverDropsBelowTheMinimumTarget() {
        XCTAssertEqual(MeeshyMoodBadge.minimumHitTarget, 44)
        XCTAssertEqual(MeeshyMoodBadge.hitDiameter(diameter: 9.24), 44)
        XCTAssertEqual(MeeshyMoodBadge.hitDiameter(diameter: 21.84), 44)
        XCTAssertEqual(MeeshyMoodBadge.hitDiameter(diameter: 44), 44)
    }

    /// Une pastille déjà plus grande que le minimum garde sa propre taille :
    /// la cible ne rétrécit jamais ce que l'œil voit.
    func test_hitDiameter_keepsALargerBadgeWhole() {
        XCTAssertEqual(MeeshyMoodBadge.hitDiameter(diameter: 60), 60)
    }

    /// Sans gestionnaire, la pastille est un dessin : elle ne doit plus avaler
    /// le toucher de l'avatar qu'elle recouvre (elle le prenait, vibrait, et
    /// ne faisait rien).
    func test_theBadge_onlyTakesTheTouchWhenItHasAHandler() throws {
        let badge = try Self.source("Primitives/MoodBadge.swift")
        XCTAssertTrue(
            badge.contains("if let onTap {"),
            "Le geste de toucher ne se monte que si `onTap` existe."
        )
    }

    private static func source(_ relativePath: String) throws -> String {
        let url = ComposerSourceGuard.packageRoot
            .appendingPathComponent("Sources/MeeshyUI")
            .appendingPathComponent(relativePath)
        return ComposerSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }
}
