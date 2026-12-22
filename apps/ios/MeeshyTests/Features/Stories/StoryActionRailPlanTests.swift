import XCTest
import MeeshyUI
@testable import Meeshy

/// Directive user 2026-07-10 : le set de boutons du rail d'actions du viewer
/// est calculé D'UN BLOC avant affichage (payload feed, compteurs inclus) et
/// figé pendant le slide. Ces tests pinnent la règle pure de résolution.
final class StoryActionRailPlanTests: XCTestCase {

    func test_resolve_ownStory_showsViewsExportForward_hidesReactReplyRepost() {
        let plan = StoryActionRailPlan.resolve(
            isOwnStory: true,
            canReply: true,
            isPublicStory: true,
            hasAudibleSound: false,
            commentCount: 0,
            hasTranslatableContent: true
        )

        XCTAssertTrue(plan.showsViews)
        XCTAssertTrue(plan.showsForward)
        XCTAssertFalse(plan.showsReact)
        XCTAssertFalse(plan.showsReply)
        XCTAssertFalse(plan.showsRepost)
    }

    /// Changement 2026-07-25 : l'auteur voit AUSSI le bouton traductions. Il
    /// choisit déjà la langue de son export MP4 ; lui refuser l'exploration des
    /// langues dans le viewer était une asymétrie sans justification produit.
    func test_resolve_translations_visibleToAuthorAndReaderAlike() {
        let author = StoryActionRailPlan.resolve(
            isOwnStory: true, canReply: false, isPublicStory: true,
            hasAudibleSound: false, commentCount: 0, hasTranslatableContent: true
        )
        let reader = StoryActionRailPlan.resolve(
            isOwnStory: false, canReply: false, isPublicStory: true,
            hasAudibleSound: false, commentCount: 0, hasTranslatableContent: true
        )

        XCTAssertTrue(author.showsTranslations)
        XCTAssertTrue(reader.showsTranslations)
    }

    /// Sans texte ni audio à traduire, le bouton reste absent pour tout le monde.
    func test_resolve_translations_hiddenWithoutTranslatableContent() {
        let plan = StoryActionRailPlan.resolve(
            isOwnStory: false, canReply: false, isPublicStory: true,
            hasAudibleSound: false, commentCount: 0, hasTranslatableContent: false
        )

        XCTAssertFalse(plan.showsTranslations)
    }

    func test_resolve_othersPublicStory_showsReactReplyForwardRepostTranslations() {
        let plan = StoryActionRailPlan.resolve(
            isOwnStory: false,
            canReply: true,
            isPublicStory: true,
            hasAudibleSound: true,
            commentCount: 3,
            hasTranslatableContent: true
        )

        XCTAssertTrue(plan.showsReact)
        XCTAssertTrue(plan.showsReply)
        XCTAssertTrue(plan.showsForward)
        XCTAssertTrue(plan.showsRepost)
        XCTAssertTrue(plan.showsSound)
        XCTAssertTrue(plan.showsComments)
        XCTAssertTrue(plan.showsTranslations)
        XCTAssertFalse(plan.showsViews)
    }

    /// D1 (arbitrage user 2026-08-19) — ce témoin exigeait l'INVERSE : le
    /// bouton de republication était caché sur toute story non publique. La
    /// règle « même audience ou plus restreinte » ne pouvait donc jamais
    /// s'appliquer, faute d'affordance sur les stories qu'elle concerne. C'est
    /// désormais `StoryRepostAudience` (miroir du serveur) qui borne le CHOIX
    /// d'audience ; l'appartenance au rail ne dépend plus que de « ce n'est pas
    /// ma story ».
    func test_resolve_othersPrivateStory_stillOffersRepost_audienceLawBoundsTheChoice() {
        let plan = StoryActionRailPlan.resolve(
            isOwnStory: false,
            canReply: false,
            isPublicStory: false,
            hasAudibleSound: false,
            commentCount: 0,
            hasTranslatableContent: false
        )

        XCTAssertTrue(plan.showsRepost)
        XCTAssertFalse(plan.showsReply)
        XCTAssertFalse(plan.showsViews)
    }

    /// RG-18 (#13939) : une story de Sang ne se repartage pas — la loi d'audience n'offre rien, le bouton disparaît.
    func test_resolve_aBloodStory_offersNoRepost() {
        let plan = StoryActionRailPlan.resolve(
            isOwnStory: false,
            canReply: true,
            isPublicStory: false,
            hasAudibleSound: false,
            commentCount: 0,
            hasTranslatableContent: false,
            isRepublishable: StoryActionRailPlan.isRepublishable(visibility: "BLOOD")
        )

        XCTAssertFalse(plan.showsRepost)
        XCTAssertTrue(StoryActionRailPlan.isRepublishable(visibility: "CLOSE"))
        XCTAssertTrue(StoryActionRailPlan.isRepublishable(visibility: nil))
    }

    func test_resolve_commentsMembership_decidedByEntryCount_only() {
        let without = StoryActionRailPlan.resolve(
            isOwnStory: false, canReply: false, isPublicStory: false,
            hasAudibleSound: false, commentCount: 0, hasTranslatableContent: false
        )
        let with = StoryActionRailPlan.resolve(
            isOwnStory: false, canReply: false, isPublicStory: false,
            hasAudibleSound: false, commentCount: 1, hasTranslatableContent: false
        )

        XCTAssertFalse(without.showsComments)
        XCTAssertTrue(with.showsComments)
    }

    func test_resolve_soundMembership_followsAudibleSound() {
        let silent = StoryActionRailPlan.resolve(
            isOwnStory: true, canReply: false, isPublicStory: false,
            hasAudibleSound: false, commentCount: 0, hasTranslatableContent: false
        )
        let audible = StoryActionRailPlan.resolve(
            isOwnStory: true, canReply: false, isPublicStory: false,
            hasAudibleSound: true, commentCount: 0, hasTranslatableContent: false
        )

        XCTAssertFalse(silent.showsSound)
        XCTAssertTrue(audible.showsSound)
    }
}

// MARK: - Ré-évaluation du rail à l'arrivée du probe audio

/// Le rail est figé à l'entrée du slide (directive 2026-07-10), mais la présence
/// d'une piste audio dans une vidéo est établie par un probe ASYNCHRONE qui
/// conclut souvent après ce gel. Sans ré-évaluation, une story sonore restait
/// sans bouton son pour toute sa lecture (constaté 2026-07-25).
extension StoryActionRailPlanTests {

    func test_sidebar_refreezesRailWhenSoundBecomesAvailable() throws {
        let source = try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent()   // Stories
                .deletingLastPathComponent()   // Features
                .deletingLastPathComponent()   // MeeshyTests
                .deletingLastPathComponent()   // ios
                .appendingPathComponent("Meeshy/Features/Stories/Views/StoryViewerView+Sidebar.swift"),
            encoding: .utf8
        )

        XCTAssertTrue(
            source.contains("adaptiveOnChange(of: storyHasAudibleSound)"),
            "le rail doit être ré-évalué quand le probe audio conclut")
        XCTAssertTrue(
            source.contains("guard !wasAudible, isAudible else { return }"),
            "la ré-évaluation doit rester à sens unique : un bouton n'est jamais retiré en cours de lecture")
    }
}

// MARK: - Fraîcheur de la membership commentaires (Fix B — bouton commentaires manquant sur entrée notification)

/// `liveRailPlan` calcule `showsComments` — la MEMBERSHIP du bouton
/// commentaires, figée au premier `.onAppear` (voir `frozenRailPlan`) —
/// depuis `currentStory?.commentCount`, jamais depuis le miroir `@State
/// storyCommentCount`. Rien ne garantit structurellement que le `.onAppear`
/// ancêtre qui seed `storyCommentCount` (via `startTimer()`) s'exécute
/// avant le `.onAppear` de `StoryActionSidebarView`, descendant profond du
/// viewer — lire le payload directement élimine le risque par construction,
/// quel que soit l'ordre réel. Le LABEL affiché reste sur
/// `storyCommentCount` (compteur vivant, mis à jour en temps réel par les
/// réconciliations post-gel) : cette garde vérifie les DEUX moitiés pour ne
/// pas régresser silencieusement l'une en corrigeant l'autre.
extension StoryActionRailPlanTests {

    func test_liveRailPlan_membershipReadsPayloadCommentCount_labelStaysOnLiveState() throws {
        let source = try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent()   // Stories
                .deletingLastPathComponent()   // Features
                .deletingLastPathComponent()   // MeeshyTests
                .deletingLastPathComponent()   // ios
                .appendingPathComponent("Meeshy/Features/Stories/Views/StoryViewerView+Sidebar.swift"),
            encoding: .utf8
        )

        XCTAssertTrue(
            source.contains("commentCount: currentStory?.commentCount"),
            "showsComments doit être calculé depuis le payload currentStory, jamais depuis storyCommentCount seul")
        XCTAssertTrue(
            source.contains("count: storyCommentCount,"),
            "le label affiché sur le bouton doit rester le compteur vivant storyCommentCount, pas le payload figé")
    }
}

// MARK: - Réconciliation du compteur commentaires sur ouverture NORMALE (Fix C — cas général)

/// Fix B (ci-dessus) ne couvre que le chemin NOTIFICATION : le payload
/// `currentStory?.commentCount` y est déjà rafraîchi AVANT le premier montage
/// (`StoryViewModel.refreshFromCachedPostIfAvailable` +
/// `StoryViewerContainer.isGroupReadyToPresent`), donc le gel initial de
/// `liveRailPlan` voit déjà la bonne valeur. Une story ouverte NORMALEMENT
/// (tray, profil, feed — aucun postId de notification connu) n'a AUCUN de ces
/// deux verrous : si le tray local était périmé (`commentCount` à 0 alors que
/// le serveur en a depuis), le rail se gelait sans le bouton commentaires et
/// ne le montrait JAMAIS pour toute la lecture du slide — vérifié visuellement
/// après le fix précédent.
///
/// Le remède réutilise la réconciliation d'ouverture déjà existante
/// (`loadStoryCommentCount()`, +Content.swift : cache commentaires local puis,
/// si toujours à 0, une requête réseau bornée ~400ms, DÉJÀ appelée sur CHAQUE
/// ouverture de slide, notification ou non) — jusqu'ici elle ne mettait à jour
/// que le LABEL (`storyCommentCount`), jamais la MEMBERSHIP figée. Ces tests
/// pinnent le canal dédié (`storyCommentCountReconciledPulse`) qui relie enfin
/// cette réconciliation au rail, sans jamais laisser une activité TEMPS RÉEL
/// (nouveau commentaire posté pendant la lecture, par soi ou par un tiers)
/// faire surgir le bouton — directive 2026-07-10 non négociable.
extension StoryActionRailPlanTests {

    private func sidebarSource() throws -> String {
        try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent()   // Stories
                .deletingLastPathComponent()   // Features
                .deletingLastPathComponent()   // MeeshyTests
                .deletingLastPathComponent()   // ios
                .appendingPathComponent("Meeshy/Features/Stories/Views/StoryViewerView+Sidebar.swift"),
            encoding: .utf8
        )
    }

    private func contentSource() throws -> String {
        try AppSourceGuard.unit("Meeshy/Features/Stories/Views/StoryViewerView.swift")
    }

    /// The opening reconciliation and its pulse live in `StoryCommentSession` (#13135).
    private func sessionSource() throws -> String {
        try AppSourceGuard.unit("Meeshy/Features/Stories/Views/StoryCommentSession.swift")
    }

    /// Reproduit le cas confirmé cassé : le rail doit finir par réagir à la
    /// réconciliation dédiée (pas au compteur live générique) en reconstruisant
    /// une membership avec le compteur RÉCONCILIÉ, à sens unique.
    func test_sidebar_reopensCommentsMembershipWhenOpenReconciliationTicks() throws {
        let source = try sidebarSource()

        XCTAssertTrue(
            source.contains("adaptiveOnChange(of: storyCommentCountReconciledPulse)"),
            "le rail doit être ré-évalué quand la réconciliation d'ouverture du compteur commentaires tique")
        XCTAssertTrue(
            source.contains("guard !railPlan.showsComments else { return }"),
            "la ré-évaluation doit rester à sens unique : jamais retirer un bouton déjà affiché")
        XCTAssertTrue(
            source.contains("commentCount: storyCommentCount"),
            "la membership reconstruite doit utiliser le compteur RÉCONCILIÉ (storyCommentCount), pas le payload figé")
    }

    /// La réconciliation doit rester isolée de toute activité temps réel :
    /// `sendComment` (propre composer) et le socket `comment:added` reçu
    /// pendant la lecture ne doivent JAMAIS incrémenter le canal dédié — sinon
    /// un commentaire posté par un tiers PENDANT la lecture ferait surgir le
    /// bouton, en violation directe de la directive 2026-07-10.
    func test_reconciliationPulse_neverBumpedByLiveCommentActivity() throws {
        let sidebar = try sidebarSource()
        let content = try contentSource()

        // Les deux seuls sites d'écriture du canal dédié sont les branches de
        // réconciliation d'ouverture (cache local + fallback réseau borné) —
        // jamais `sendComment`, jamais le handler socket `comment:added`.
        let session = try sessionSource()
        let pulseWriteSites = session.components(separatedBy: "reconciledCountPulse += 1").count - 1
        XCTAssertEqual(pulseWriteSites, 1,
            "reconciledCountPulse ne s'incrémente qu'en UN site, `settleOpeningCount`")
        XCTAssertEqual(session.components(separatedBy: "settleOpeningCount(").count - 1, 3,
            "settleOpeningCount n'est appelé que par les DEUX branches de la réconciliation d'ouverture (cache local + réseau borné)")
        XCTAssertFalse(content.contains("reconciledCountPulse +="),
            "le lecteur ne bouge jamais l'impulsion lui-même")

        XCTAssertFalse(
            sidebar.contains("storyCommentCountReconciledPulse +="),
            "le rail lit le canal, il ne l'incrémente jamais")
    }

    // MARK: - #15198 — une story en attente

    /// Une story encore dans la file porte un id local, qu'aucune route du
    /// serveur n'adresse : le rail ne garde que le son, local à la surface.
    func test_resolve_pendingStory_keepsOnlyTheLocalSoundControl() {
        let plan = StoryActionRailPlan.resolve(
            isOwnStory: true, canReply: true, isPublicStory: true,
            hasAudibleSound: true, commentCount: 3, hasTranslatableContent: true,
            isRepublishable: true, isPending: true
        )

        XCTAssertEqual(plan, StoryActionRailPlan(
            showsReact: false, showsReply: false, showsForward: false, showsRepost: false,
            showsViews: false, showsSound: true, showsComments: false,
            showsTranslations: false
        ))
    }
}

// MARK: - #25565 — le verbe, le compteur, et le rebond du cœur

/// **Le verbe et le compteur sont deux choses** : VoiceOver annonçait « 3,
/// bouton » sur le bouton des commentaires, le verbe se perdait. Le compteur
/// s'écrit sous le glyphe et se lit comme VALEUR ; le verbe reste le nom.
final class StoryActionButtonFaceTests: XCTestCase {

    private let french = Locale(identifier: "fr_FR")

    func test_resolve_zeroCount_writesTheVerb_andSaysNoValue() {
        let face = StoryActionButtonFace.resolve(label: "Commentaires", count: 0, locale: french)
        XCTAssertEqual(face.caption, "Commentaires")
        XCTAssertNil(face.accessibilityValue)
    }

    func test_resolve_positiveCount_writesTheCount_andSpeaksItExactly() {
        let face = StoryActionButtonFace.resolve(label: "Commentaires", count: 1_234, locale: french)
        XCTAssertNotEqual(face.caption, "Commentaires")
        XCTAssertEqual(face.accessibilityValue, LocalizedNumber.exact(1_234, locale: french))
        XCTAssertEqual(face.caption, CompactCountLabel.text(1_234, locale: french))
    }

    func test_theRail_neverNamesAButtonByItsCount() throws {
        let rail = MyStoriesSourceCorpus.strippingComments(
            try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Stories/Views/StoryViewerView+Sidebar.swift"))
        for counter in ["storyShareCount", "storyRepostCount", "storyViewCount", "storyCommentCount"] {
            XCTAssertFalse(rail.contains("label: \"\\(\(counter))\""), "\(counter) ne sert jamais de nom accessible")
            XCTAssertFalse(rail.contains("label: \(counter) > 0"), "\(counter) ne remplace jamais le verbe")
        }
        let button = MyStoriesSourceCorpus.strippingComments(
            try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Stories/Views/StoryViewerView+ActionButton.swift"))
        XCTAssertTrue(button.contains("accessibilityValue: face.accessibilityValue"))
        XCTAssertFalse(button.contains("desactiver"), "Plus d'indication française écrite en dur (#25565).")
        XCTAssertFalse(button.contains("static func hint("))
    }

    /// Le pop du cœur passe par la recette `celebrate` de K26 : aucun ressort
    /// local, aucune minuterie, et « Réduire les animations » le supprime.
    func test_theHeartBounce_usesTheCelebrateRecipe_andNoLocalSpring() throws {
        let rail = MyStoriesSourceCorpus.strippingComments(
            try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Stories/Views/StoryViewerView+Sidebar.swift"))
        XCTAssertTrue(rail.contains("MeeshyMotion.animation(named: .celebrate, reduce: reduceMotion)"))
        XCTAssertFalse(rail.contains(".spring("))
        XCTAssertFalse(rail.contains("asyncAfter"))
        XCTAssertTrue(rail.contains("MeeshyMotion.followUpDelay(reduce: reduceMotion)"))
        XCTAssertNil(MeeshyMotion.animation(named: .celebrate, reduce: true), "Sous réduction, le cœur ne bouge pas.")
        XCTAssertGreaterThan(StoryHeartBounce.peak, 1)
    }
}
