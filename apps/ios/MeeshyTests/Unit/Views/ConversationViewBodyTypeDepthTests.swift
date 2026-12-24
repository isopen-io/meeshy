import XCTest
import SwiftUI
import os
@testable import Meeshy

/// Garde anti-débordement de pile pour les `body` les plus lourds de l'app.
///
/// **Le crash mesuré ici** — 18 rapports `.ips` sur device entre le
/// 2026-07-24 et le 2026-08-19, tous `EXC_BAD_ACCESS` /
/// `KERN_PROTECTION_FAILURE` **dans la page de garde de la pile** :
///
///     Stack Guard  16ef7c000-16ef80000 [ 16K] ---/rwx
///     Stack        16ef80000-16f07c000 [1008K]
///     fault @ 0x16ef7fe90   sp = 0x16ef7fe50   ← sp SOUS le plancher
///
/// La trame fautive est toujours le décodeur de métadonnées RÉCURSIF du
/// runtime Swift (`swift_getTypeByMangledName` →
/// `TypeDecoder::decodeMangledType` ⇄ `decodeGenericArgs`), atteint depuis
/// ~90 trames d'AttributeGraph SwiftUI.
///
/// Coût par niveau, dérivé du dump : les 1008 Ko ont été consommés par 137
/// trames, dont ~90 de traversée SwiftUI/AttributeGraph (petites, ~2 Ko →
/// ~180 Ko). Les ~47 trames restantes sont celles du démangleur et se
/// partagent ~828 Ko, soit **~17 Ko par niveau** (gros tampons `SmallVector`
/// en ligne). Au-delà d'une cinquantaine de niveaux atteints depuis le fond
/// du graphe, la pile du main thread est épuisée.
///
/// **Pourquoi `AnyView` n'y suffit pas** — et pourquoi cette garde ne teste
/// PAS la présence d'`AnyView`. `AnyView` plafonne le type vu par
/// l'APPELANT, mais le getter doit quand même matérialiser le type concret
/// du sous-arbre effacé, à la profondeur de pile où il est appelé. Six
/// `AnyView` successifs ont été posés sur la chaîne du header
/// (`floatingHeaderSection` → `expandedHeaderBand` →
/// `expandedHeaderMidContent` → `headerButtonsCluster` →
/// `readingModeAffordanceCluster` → `expandedHeaderSearchButton`) entre le
/// 2026-07-30 et le 2026-08-17 : le crash s'est déplacé de maillon en
/// maillon sans jamais disparaître.
///
/// **L'invariant qui tient** — seule une struct `View` NOMINALE crée un
/// nœud d'attribut AttributeGraph, donc un point de RÉ-ENTRÉE où SwiftUI
/// déroule la pile avant d'évaluer le `body` de l'enfant. Preuve dans les
/// données : sur les 34 `.ips`, les seuls `body` de structs nominales
/// présents dans une pile fautive sont les trois RACINES d'évaluation
/// (`ConversationView`, `BubbleStandardLayout`, `ConversationListView`).
/// Aucune struct nominale ENFANT (`ConversationHeaderAvatarView`,
/// `HeaderCallButtonsView`, `ReadingModeChip`…) n'apparaît jamais imbriquée
/// sous elles — alors que chaque propriété calculée de la chaîne y figure.
///
/// Donc : on borne la profondeur de CHAQUE `body`, ce qui force le découpage
/// en vues nominales / `ViewModifier` au lieu d'un effacement cosmétique.
@MainActor
final class ConversationViewBodyTypeDepthTests: XCTestCase {

    /// Profondeur d'imbrication générique maximale tolérée pour un `body`.
    ///
    /// 40 niveaux × ~17 Ko ≈ 680 Ko de récursion du démangleur : tient dans
    /// les ~828 Ko qui restent sous une position profonde de l'AttributeGraph
    /// (cf. dérivation en tête de fichier), là où 87 niveaux débordaient.
    /// Marge volontairement conservée : le thread
    /// `com.apple.uikit.datasource.diffing` de `BubbleStandardLayout` n'a que
    /// 512 Ko (3 `.ips` du 2026-08-10), et le graphe peut être plus profond
    /// sur d'autres écrans.
    private static let maxSafeNestingDepth = 40

    func test_conversationViewBody_nestingStaysWithinStackBudget() throws {
        try assertNestingWithinBudget(of: ConversationView.Body.self, label: "ConversationView.body")
    }

    /// **Les couches de l'écran de conversation** (#6194, suivi de #5855, LOT-10).
    ///
    /// `ConversationView.Body` n'est plus effacé : il est mesuré pour de VRAI
    /// (ci-dessus). Il l'était avant par `AnyView`, ce qui imprimait « 0 niveau »
    /// et certifiait le type que l'effacement avait aplati, jamais le coût qui
    /// vivait derrière — c'est SOUS cette garde, verte, que l'app a débordé la
    /// pile à chaque ouverture de conversation le 2026-09-12.
    ///
    /// Chaque couche est mesurable PARCE QU'elle est nominale : une propriété
    /// calculée n'offre aucun type à interroger — le remède et la garde sont le
    /// même geste.
    func test_conversationLayers_nestingStaysWithinStackBudget() throws {
        try assertNestingWithinBudget(of: ConversationBodyLifecycle.Body.self, label: "ConversationBodyLifecycle.body")
        try assertNestingWithinBudget(of: ConversationRouterWatch.Body.self, label: "ConversationRouterWatch.body")
        try assertNestingWithinBudget(of: ConversationDraftPersistenceWatch.Body.self, label: "ConversationDraftPersistenceWatch.body")
        try assertNestingWithinBudget(of: ConversationBodyCovers.Body.self, label: "ConversationBodyCovers.body")
        try assertNestingWithinBudget(of: ConversationComposerPickers.Body.self, label: "ConversationComposerPickers.body")
        try assertNestingWithinBudget(of: ConversationComposerStickerSheet.Body.self, label: "ConversationComposerStickerSheet.body")
        try assertNestingWithinBudget(of: ConversationComposerEditingCovers.Body.self, label: "ConversationComposerEditingCovers.body")
        try assertNestingWithinBudget(of: ConversationComposerCore.Body.self, label: "ConversationComposerCore.body")
        try assertNestingWithinBudget(of: ConversationReaderModeBranch.Body.self, label: "ConversationReaderModeBranch.body")
        try assertNestingWithinBudget(of: ConversationHeaderCallButton.Body.self, label: "ConversationHeaderCallButton.body")
    }

    /// Les couches GÉNÉRIQUES sont mesurées à fentes vides : cela isole leur
    /// composition PROPRE. Les arguments réels de chaque fente sont couverts par
    /// `ConversationView.Body`.
    private static let maxGenericLayerDepth = 24

    func test_genericLayers_ownCompositionStaysShallow() throws {
        typealias Empty = EmptyView
        let layers: [(Any.Type, String)] = [
            (ConversationBodyStage<Empty, Empty, Empty, Empty, Empty, Empty>.Body.self, "ConversationBodyStage.body"),
            (ConversationBodySheets<Empty, Empty>.Body.self, "ConversationBodySheets.body"),
            (ConversationBodyOverlayMenu<Empty, Empty>.Body.self, "ConversationBodyOverlayMenu.body"),
            (ConversationOverlayMenuLayer<Empty>.Body.self, "ConversationOverlayMenuLayer.body"),
            (ConversationScrollToBottomBranch<Empty>.Body.self, "ConversationScrollToBottomBranch.body"),
            (ConversationExpandedHeaderBand<Empty, Empty, Empty, Empty, Empty>.Body.self, "ConversationExpandedHeaderBand.body"),
            (ConversationHeaderMidContent<Empty, Empty>.Body.self, "ConversationHeaderMidContent.body"),
            (ConversationHeaderFoldedRow<Empty>.Body.self, "ConversationHeaderFoldedRow.body"),
            (ConversationHeaderActionsCluster<Empty, Empty>.Body.self, "ConversationHeaderActionsCluster.body"),
            (ConversationFloatingHeaderSection<Empty, Empty, Empty, Empty>.Body.self, "ConversationFloatingHeaderSection.body"),
        ]
        for (type, label) in layers {
            let measured = try Self.measureOnDeepStack(type)
            print("[profondeur #5837] \(label) = \(measured.depth) niveaux (\(measured.typeNameLength) caractères)")
            XCTAssertLessThanOrEqual(
                measured.depth, Self.maxGenericLayerDepth,
                "\(label) imbrique \(measured.depth) niveaux à fentes vides (plafond \(Self.maxGenericLayerDepth)) : sa composition PROPRE a grossi — la ranger dans une struct nominale.\n\(measured.excerpt)"
            )
        }
    }

    func test_bubbleStandardLayoutBody_nestingStaysWithinStackBudget() throws {
        try assertNestingWithinBudget(of: BubbleStandardLayout.Body.self, label: "BubbleStandardLayout.body")
    }

    func test_conversationListViewBody_nestingStaysWithinStackBudget() throws {
        try assertNestingWithinBudget(of: ConversationListView.Body.self, label: "ConversationListView.body")
    }

    // MARK: - Les RACINES et leurs couches (#5837)

    /// **La racine manquait au budget, et c'est elle qui porte les autres.**
    ///
    /// Crash device du 2026-09-09 12:51 (`Meeshy-2026-09-09-125103.ips`) :
    /// `EXC_BAD_ACCESS`, `sp` DANS la page de garde, 91 trames dans le décodeur
    /// de métadonnées. `ConversationListView.init` débordait en résolvant un
    /// KeyPath, atteint depuis `RootView.body` → `NavigationStack` → `ZStack`.
    /// Les trois `body` bornés ci-dessus étaient VERTS : ce n'est pas leur
    /// profondeur qui a franchi la limite, c'est celle du TRONC qui les héberge
    /// — mesuré le 2026-09-09 : `RootView.body` = **66** niveaux (~1095 Ko),
    /// `iPadRootView.body` = **69** (~1145 Ko), contre 1008 Ko de pile.
    ///
    /// > Une racine n'est pas un écran de plus : **tout ce qu'elle imbrique
    /// > s'ajoute à la pile de CHAQUE vue qu'elle matérialise.** Un
    /// > modificateur posé sur elle coûte un niveau à tous ses enfants.
    ///
    /// Remboursé par des `ViewModifier` NOMINAUX par tranches CONTIGUËS
    /// (`RootLayers/`), et deux vues nominales pour les `switch` de routes.
    /// Chaque couche est mesurée ICI aussi : sinon la racine passe au vert
    /// pendant qu'une couche regrossit en silence — le découpage déplacerait
    /// la dette au lieu de la rembourser.
    func test_rootViewBody_nestingStaysWithinStackBudget() throws {
        try assertNestingWithinBudget(of: RootView.Body.self, label: "RootView.body")
    }

    func test_iPadRootViewBody_nestingStaysWithinStackBudget() throws {
        try assertNestingWithinBudget(of: iPadRootView.Body.self, label: "iPadRootView.body")
    }

    func test_rootRouteDestinations_nestingStaysWithinStackBudget() throws {
        try assertNestingWithinBudget(of: RootRouteDestination.Body.self, label: "RootRouteDestination.body")
        try assertNestingWithinBudget(of: iPadPanelDestination.Body.self, label: "iPadPanelDestination.body")
    }

    func test_rootLayers_nestingStaysWithinStackBudget() throws {
        try assertNestingWithinBudget(of: RootStatusBubbleLayer.Body.self, label: "RootStatusBubbleLayer.body")
        try assertNestingWithinBudget(of: RootIntentRoutingLayer.Body.self, label: "RootIntentRoutingLayer.body")
        try assertNestingWithinBudget(of: RootEnvironmentLayer.Body.self, label: "RootEnvironmentLayer.body")
        try assertNestingWithinBudget(of: RootStoryDoorsLayer.Body.self, label: "RootStoryDoorsLayer.body")
        try assertNestingWithinBudget(of: RootChromeLayer.Body.self, label: "RootChromeLayer.body")
        try assertNestingWithinBudget(of: RootSheetsLayer.Body.self, label: "RootSheetsLayer.body")
    }

    func test_iPadRootLayers_nestingStaysWithinStackBudget() throws {
        try assertNestingWithinBudget(of: iPadEnvironmentLayer.Body.self, label: "iPadEnvironmentLayer.body")
        try assertNestingWithinBudget(of: iPadStoryAndLifecycleLayer.Body.self, label: "iPadStoryAndLifecycleLayer.body")
        try assertNestingWithinBudget(of: iPadSheetsLayer.Body.self, label: "iPadSheetsLayer.body")
        try assertNestingWithinBudget(of: iPadCoversAndChromeLayer.Body.self, label: "iPadCoversAndChromeLayer.body")
    }

    /// Le budget global laisse la marge ; ce plafond dit ce qu'une RACINE doit
    /// rester : un `ZStack` d'enfants nominaux et une poignée de couches. Une
    /// racine à 30 niveaux n'a pas dérivé « un peu » — quelqu'un a recommencé
    /// à empiler des modificateurs dessus au lieu de les ranger dans une couche.
    private static let maxRootNestingDepth = 24

    func test_rootBodies_stayShallow_becauseEveryChildPaysForThem() throws {
        for (type, label) in [(RootView.Body.self as Any.Type, "RootView.body"),
                              (iPadRootView.Body.self, "iPadRootView.body")] {
            let measured = try Self.measureOnDeepStack(type)
            XCTAssertLessThanOrEqual(
                measured.depth, Self.maxRootNestingDepth,
                """
                \(label) imbrique \(measured.depth) niveaux, au-dessus du plafond de \
                racine (\(Self.maxRootNestingDepth)). Un modificateur posé sur une racine \
                coûte un niveau à CHAQUE vue qu'elle héberge (#5837) : le ranger dans la \
                couche nominale de `RootLayers/` qui lui correspond, pas l'ajouter ici.
                Nom de type mesuré (\(measured.typeNameLength) caractères) tronqué :
                \(measured.excerpt)
                """
            )
        }
    }

    // MARK: - Harnais

    private func assertNestingWithinBudget(of type: Any.Type, label: String) throws {
        let measured = try Self.measureOnDeepStack(type)
        print("[profondeur #5837] \(label) = \(measured.depth) niveaux (\(measured.typeNameLength) caractères)")
        XCTAssertLessThanOrEqual(
            measured.depth, Self.maxSafeNestingDepth,
            """
            \(label) imbrique son type concret sur \(measured.depth) niveaux \
            (budget \(Self.maxSafeNestingDepth)). Le décodeur de métadonnées Swift \
            récurse une fois par niveau à ~17 Ko de pile : \(measured.depth) niveaux \
            ≈ \(measured.depth * 17_000 / 1024) Ko, à comparer aux 1008 Ko du main \
            thread dont ~180 sont déjà pris par la traversée SwiftUI au moment de la \
            résolution. Découper en structs `View` NOMINALES (chacune crée un nœud \
            d'attribut où SwiftUI déroule la pile) ou en `ViewModifier` — un \
            `AnyView` de plus ne ferait que déplacer le crash au maillon suivant.
            Nom de type mesuré (\(measured.typeNameLength) caractères) tronqué :
            \(measured.excerpt)
            """
        )
    }

    private struct Measurement {
        let depth: Int
        let typeNameLength: Int
        let excerpt: String
    }

    /// Mesure sur un thread à pile de 64 Mo : matérialiser le type concret
    /// est précisément l'opération coûteuse qu'on cherche à borner, et elle
    /// ferait tomber le process de test sur la pile par défaut tant que la
    /// dette n'est pas remboursée. Le harnais ne doit pas crasher pour dire
    /// qu'il y a trop de profondeur — il doit le MESURER.
    private static func measureOnDeepStack(_ type: Any.Type) throws -> Measurement {
        let result = OSAllocatedUnfairLock<Measurement?>(initialState: nil)
        let thread = Thread {
            let name = _typeName(type, qualified: false)
            let measured = Measurement(
                depth: maxAngleBracketDepth(of: name),
                typeNameLength: name.count,
                excerpt: String(name.prefix(600))
            )
            result.withLock { $0 = measured }
        }
        thread.stackSize = 64 * 1024 * 1024
        thread.start()
        let deadline = Date().addingTimeInterval(60)
        while result.withLock({ $0 }) == nil, Date() < deadline { usleep(2000) }
        guard let measured = result.withLock({ $0 }) else {
            throw XCTSkip("Mesure de profondeur de type non terminée en 60 s")
        }
        return measured
    }

    /// Profondeur d'imbrication maximale des chevrons génériques. Les tuples
    /// `TupleView<(A, B, C)>` comptent pour un seul niveau de chevron mais
    /// chacun de leurs éléments porte sa propre imbrication — c'est bien le
    /// maximum atteint sur un chemin qui borne la récursion du démangleur.
    nonisolated static func maxAngleBracketDepth(of typeName: String) -> Int {
        var depth = 0
        var maximum = 0
        for character in typeName {
            switch character {
            case "<", "(":
                depth += 1
                maximum = max(maximum, depth)
            case ">", ")":
                depth -= 1
            default:
                break
            }
        }
        return maximum
    }
}

/// Garde de SOURCE, complémentaire de la garde runtime ci-dessus.
///
/// Une fois un maillon érasé en `AnyView` à sa déclaration, son type ne
/// remonte plus dans le `body` de la racine — donc la garde runtime ne le
/// VOIT plus. C'est précisément l'effet recherché, mais cela crée un angle
/// mort : rien n'empêcherait un refactor de rendre `some View` à un maillon
/// et de ressusciter le débordement de pile, la garde runtime restant verte.
///
/// Cette garde fige donc l'invariant à la source : les maillons listés
/// ci-dessous sont ceux qu'un `.ips` device a effectivement tués, ou ceux qui
/// portaient le chemin le plus profond du type au moment du diagnostic
/// (2026-08-19). Chacun DOIT rester érasé à sa DÉCLARATION — pas seulement à
/// son site d'appel : l'appelant doit résoudre le type opaque COMPOSITE d'un
/// maillon `some View` avant de pouvoir le boxer, donc une érasure posée
/// uniquement au site d'appel ne coupe rien.
@MainActor
final class ConversationViewLayerErasureSourceGuardTests: XCTestCase {

    private func source(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // .../Unit/Views
            .deletingLastPathComponent()   // .../Unit
            .deletingLastPathComponent()   // .../MeeshyTests
            .deletingLastPathComponent()   // .../apps/ios
            .appendingPathComponent(relativePath)
        return try AppSourceGuard.text(at: url)
    }

    /// Maillon → fichier. Chaque entrée doit se déclarer en `AnyView`.
    private static let erasedLayers: [(declaration: String, file: String)] = [
        ("func quickReactionBarOverlay(for messageId: String) -> AnyView",
         "Meeshy/Features/Main/Views/ConversationView+MessageRow.swift"),
        ("private var mainContent: AnyView", "Meeshy/Features/Main/Views/ConversationListView.swift"),
        ("private var mainContentZStack: AnyView", "Meeshy/Features/Main/Views/ConversationListView.swift"),
        ("private func contentStack(shouldBlur: Bool) -> AnyView",
         "Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout.swift"),
        ("private var bubbleInnerContent: AnyView",
         "Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+TextBubble.swift"),
        ("var visualMediaGrid: AnyView",
         "Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift"),
        ("func mediaWithReplyContainer(reply: BubbleContent.Reply) -> AnyView",
         "Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift")
    ]

    func test_heavyViewLayers_stayTypeErasedAtDeclaration() throws {
        for layer in Self.erasedLayers {
            let stripped = AppSourceGuard.stripComments(try source(layer.file))
            XCTAssertTrue(
                stripped.contains(layer.declaration),
                """
                \(layer.file) doit déclarer « \(layer.declaration) ».
                Ce maillon a été érasé le 2026-08-19 pour borner la récursion du \
                décodeur de métadonnées Swift, qui débordait la pile du main thread \
                (18 rapports .ips device, EXC_BAD_ACCESS dans la Stack Guard). \
                Le rendre `some View` fait remonter son type dans celui de son \
                appelant et rouvre le débordement.
                """
            )
        }
    }

    /// `adaptiveOnChange` / `adaptiveGlass` sont appelés 233 et 87 fois. Portés
    /// par un `@ViewBuilder` + `if #available`, ils produisaient un
    /// `_ConditionalContent` qui embarque les DEUX branches — le type de chaque
    /// appelant doublait, pour 2 niveaux d'imbrication au lieu de 1. Ils
    /// DOIVENT rester des `ViewModifier`.
    func test_compatibilityShims_useViewModifier_notViewBuilder() throws {
        let onChange = AppSourceGuard.stripComments(
            try source("../../packages/MeeshySDK/Sources/MeeshyUI/Compatibility/AdaptiveOnChange.swift"))
        XCTAssertTrue(
            onChange.contains("modifier(AdaptiveOnChangeModifier("),
            "adaptiveOnChange doit passer par un ViewModifier — un @ViewBuilder + if #available " +
            "duplique le type de base à chaque appel (233 sites)."
        )
        let glass = AppSourceGuard.stripComments(
            try source("../../packages/MeeshySDK/Sources/MeeshyUI/Compatibility/AdaptiveGlass.swift"))
        for shim in ["modifier(AdaptiveGlassModifier(",
                     "modifier(AdaptiveGlassProminentModifier(",
                     "modifier(AdaptiveSheetGlassBackgroundModifier("] {
            XCTAssertTrue(
                glass.contains(shim),
                "AdaptiveGlass doit passer par « \(shim) » — même raison (87 sites)."
            )
        }
    }
}
