import XCTest
import UIKit
@testable import MeeshyUI
@testable import MeeshySDK

/// **Un objet actionnable d'une scène LUE rebondit au toucher** (#25176) : la carte de lieu, le lien, la carte de
/// post, le sticker de position en direct, l'adresse. Le canvas de lecture est fait de couches, sans vue par objet :
/// la cible de toucher de l'app demande le rebond par l'identifiant de l'objet, et le canvas l'applique à la couche
/// qui porte ce nom (`StoryRenderer` pose `layer.name = item.id`).
@MainActor
final class StoryCanvasObjectPulseTests: XCTestCase {

    private func canvas(center: NotificationCenter = .default) -> StoryCanvasUIView {
        var effects = StoryEffects()
        effects.background = "#112233"
        let vue = StoryCanvasUIView(slide: StorySlide(id: "rebond", effects: effects, duration: 5), mode: .play)
        vue.frame = CGRect(x: 0, y: 0, width: 360, height: 640)
        vue.layoutIfNeeded()
        return vue
    }

    private func posedLayer(_ id: String, in vue: StoryCanvasUIView) -> CALayer {
        let couche = CALayer()
        couche.name = id
        vue.itemsContainer.addSublayer(couche)
        return couche
    }

    func test_unObjetDemande_rebonditSurSaCouche() {
        let vue = canvas()
        let couche = posedLayer("lieu-1", in: vue)
        XCTAssertTrue(vue.itemsContainer.pulse(objectId: "lieu-1"))
        XCTAssertNotNil(couche.animation(forKey: StoryCanvasObjectPulse.animationKey))
    }

    func test_laDemandeParNotification_atteintLaCouche() {
        let vue = canvas()
        let couche = posedLayer("lien-1", in: vue)
        StoryCanvasObjectPulse.request(objectId: "lien-1")
        XCTAssertNotNil(couche.animation(forKey: StoryCanvasObjectPulse.animationKey))
    }

    func test_unObjetAbsent_neRebonditNulle_part() {
        let vue = canvas()
        let autre = posedLayer("autre", in: vue)
        XCTAssertFalse(vue.itemsContainer.pulse(objectId: "absent"))
        XCTAssertNil(autre.animation(forKey: StoryCanvasObjectPulse.animationKey))
    }

    /// Le rebond s'enfonce, dépasse, puis se pose exactement à sa taille : il s'AJOUTE à l'échelle de l'objet
    /// (pincé à la composition) au lieu de la remplacer.
    func test_leRebond_senfonceDepasseEtSePose_enSAjoutantALEchelle() throws {
        let anim = StoryCanvasObjectPulse.bounce()
        XCTAssertEqual(anim.keyPath, "transform.scale")
        XCTAssertTrue(anim.isAdditive)
        let valeurs = try XCTUnwrap(anim.values as? [Double])
        XCTAssertEqual(valeurs.first, 0)
        XCTAssertEqual(valeurs.last, 0)
        XCTAssertLessThan(try XCTUnwrap(valeurs.min()), 0)
        XCTAssertGreaterThan(try XCTUnwrap(valeurs.max()), 0)
        XCTAssertEqual(anim.keyTimes?.count, valeurs.count)
    }

    /// Ce qu'ouvre l'objet part au sommet du dépassement, sous le seuil de 300 ms d'une action.
    func test_louverture_partAuSommetDuRebond() {
        XCTAssertGreaterThan(StoryCanvasObjectPulse.openDelay, StoryCanvasObjectPulse.duration * StoryCanvasObjectPulse.keyTimes[1])
        XCTAssertLessThan(StoryCanvasObjectPulse.openDelay, 0.3)
    }
}
