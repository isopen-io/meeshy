import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

// MARK: - LE MENU SYSTÈME D'UN MESSAGE, OUVERT AU DOUBLE TAP (#6117)
//
// **Directive porteur du 2026-09-12** : « le menu natif avec effet systeme
// liquid glass ou effet systeme selon la version iOS se fait au double tap !
// Mais le menu meeshy se fait au longpress. » Et sur son contenu : « quelques
// operation primaire répondre, transférer, modifier, sélectionner, copier,
// supprimer et plus ».
//
// ## Pourquoi `UIEditMenuInteraction` et pas `.contextMenu`
//
// Un `.contextMenu` SwiftUI — celui que le fil attache aujourd'hui sous
// iOS 26 — **ne s'ouvre que par pression longue**. Il n'a aucune API publique
// de présentation programmatique, donc aucun double tap ne peut le déclencher.
// C'est ce qui m'a fait dire au porteur que sa demande était irréalisable ;
// c'était vrai du mauvais menu.
//
// `UIEditMenuInteraction` (iOS 16+) est l'autre menu système : celui de
// « Copier / Coller ». Il se présente **par code**
// (`presentEditMenu(with:)`), porte des actions personnalisées, et prend
// l'apparence système de chaque version — Liquid Glass sous iOS 26, la barre
// sombre arrondie avant. C'est exactement ce que la directive décrit, et sa
// forme en BARRE d'opérations primaires correspond au contenu demandé.
//
// Il n'était utilisé nulle part dans le dépôt.
//
// ## Ce que ce fichier ne fait pas
//
// Il ne DÉCIDE de rien. Les actions lui sont remises par l'hôte, déjà
// résolues — c'est la même discipline que `MessageOverlayMenu`, qui reçoit ses
// rappels plutôt que de les construire. Ce fichier est un PONT, et un pont qui
// choisirait ce qu'il transporte serait un second site de décision.

/// Une opération primaire du menu système, décrite **sans UIKit** pour que
/// l'hôte SwiftUI n'ait pas à connaître `UIAction`.
///
/// `isDestructive` n'est pas cosmétique : le système le rend en rouge et le
/// place en fin de barre. Le dire ici évite que chaque hôte le redécide.
struct MessageEditMenuAction: Identifiable {
    let id: String
    let title: String
    /// Nom SF Symbol. `nil` pour une action sans glyphe.
    let systemImage: String?
    let isDestructive: Bool
    /// Non vide ⇒ l'entrée est un SOUS-MENU : le système la rend avec un (>)
    /// qui déplie ces actions (#8692 — « Composer » ET « Imager »).
    let children: [MessageEditMenuAction]
    let perform: () -> Void

    init(id: String,
         title: String,
         systemImage: String? = nil,
         isDestructive: Bool = false,
         children: [MessageEditMenuAction] = [],
         perform: @escaping () -> Void) {
        self.id = id
        self.title = title
        self.systemImage = systemImage
        self.isDestructive = isDestructive
        self.children = children
        self.perform = perform
    }

    /// Une entrée nommée par LA table des verbes (#11234) : son libellé et son
    /// symbole sont ceux de l'appui long et de « Plus… », jamais les siens.
    init(id: String,
         verb: MessageActionVerb,
         isDestructive: Bool = false,
         children: [MessageEditMenuAction] = [],
         perform: @escaping () -> Void) {
        self.init(id: id, title: verb.label, systemImage: verb.symbol,
                  isDestructive: isDestructive, children: children, perform: perform)
    }
}

extension MessageEditMenuAction {

    /// **Les opérations primaires d'un message, dans l'ordre que le porteur a
    /// fixé**: « les options qu'il faut en premier c'est editer,
    /// selectionner et composer ».
    ///
    /// L'ordre n'est pas cosmétique — le menu système est une BARRE, et ce qui
    /// dépasse se rejoint par un chevron. Les trois premières sont donc les
    /// seules dont on garantit qu'elles sont visibles sans geste
    /// supplémentaire.
    ///
    /// ## Aucun rappel n'est réécrit ici
    ///
    /// Les six viennent de `ConversationView`, qui les résout déjà pour le menu
    /// Meeshy. Le menu système sert les MÊMES — sans quoi deux entrées du même
    /// nom, dans deux menus du même message, feraient deux choses.
    ///
    /// **`peutEditer` est REMIS, jamais recalculé** : la règle vit dans la
    /// fabrique unique `MessageMenuContext.make` (#11214), que l'overlay, la
    /// feuille « Plus… » et ce double toucher lisent tous ; une écriture ici
    /// garantirait la divergence. Un message qu'on ne peut pas éditer n'affiche pas l'entrée
    /// — plutôt qu'un grisé : la loi 4 se tient par la RÈGLE, pas par un
    /// contrôle inerte.
    ///
    /// ## « Plus… » ouvre le GRAND menu
    ///
    /// Directive du même jour : « le plus doit ouvrir le grand menu et non le
    /// menu longpress ». Les deux sont distincts et ce lot les sépare
    /// définitivement — l'appui long ouvre l'overlay (réactions + actions),
    /// « Plus… » ouvre `MessageMoreSheet`, la feuille complète. Les faire
    /// coïncider rendrait le double tap redondant avec l'appui long, ce que la
    /// directive écarte explicitement.
    static func primaires(messageId: String,
                          peutEditer: Bool,
                          editer: ((String) -> Void)?,
                          selectionner: ((String) -> Void)?,
                          composer: ((String) -> Void)?,
                          imager: ((String) -> Void)? = nil,
                          postIt: ((String) -> Void)? = nil,
                          repondre: ((String) -> Void)?,
                          transferer: ((String) -> Void)?,
                          plus: ((String) -> Void)?) -> [MessageEditMenuAction] {
        var actions: [MessageEditMenuAction] = []

        // — Les trois premières, dans l'ordre de la directive —

        if peutEditer, let editer {
            actions.append(.init(id: "edit", verb: .edit) { editer(messageId) })
        }
        if let selectionner {
            actions.append(.init(id: "select", verb: .select) { selectionner(messageId) })
        }
        // **« Imager » prend la troisième place** (#8692): « à la place de Composer lorsqu'on double-tape,
        // il faut mettre Imager ». Un message qui ne s'image pas n'a ni Imager ni Composer
        // (#23013 : Composer pose une carte Imager) ; il la rend à « Post it ».
        let composerEntry = composer.map { composer in
            MessageEditMenuAction(id: "compose", verb: .compose) { composer(messageId) }
        }
        let imagerEntry = imager.map { imager in
            MessageEditMenuAction(id: "imagine", verb: .imager) { imager(messageId) }
        }
        let postItEntry = postIt.map { postIt in
            MessageEditMenuAction(id: "postIt", verb: .postIt) { postIt(messageId) }
        }
        if let third = imagerEntry ?? composerEntry ?? postItEntry {
            actions.append(third)
        }

        // — Puis ce que la barre montre si la place le permet —

        if let repondre {
            actions.append(.init(id: "reply", verb: .reply) { repondre(messageId) })
        }
        if let transferer {
            actions.append(.init(id: "forward", verb: .forward) { transferer(messageId) })
        }
        // **Le (>) déplie « Composer », « Imager » et « Post it »** (#23013) — les
        // gestes qui emmènent le message ailleurs, rangés ensemble. Il n'existe
        // qu'à partir de deux : seul, l'un est déjà à la troisième place.
        let creations = [composerEntry, imagerEntry, postItEntry].compactMap { $0 }
        if creations.count >= 2 {
            actions.append(.init(id: "create", verb: .create, children: creations) {})
        }
        if let plus {
            actions.append(.init(id: "more", verb: .more) { plus(messageId) })
        }

        return actions
    }
}

/// **Les trois gestes qui emmènent un message ailleurs** (#23013) — le
/// chevron « Créer » du double toucher les déplie.
enum MessageCreation {
    case compose, imagine, postIt
}

extension MessageEditMenuAction {

    /// **Les primaires d'une rangée du fil** : les rappels de la cellule, filtrés
    /// par la loi de sortie du message. « Composer » et « Imager » exigent un
    /// message qui s'image ; « Post it » ne demande que la publication (#23013).
    static func primaires(of message: MeeshyMessage, callbacks: MessageCellCallbacks, offer: MessageRowOffer) -> [MessageEditMenuAction] {
        let publishes = message.exitOffer.offers(.publish)
        let imageable = message.exitOffer.offers(.imagine) && MessageCardSubject.isExportable(message, now: Date())
        return primaires(
            messageId: message.id,
            peutEditer: offer.canEdit,
            editer: callbacks.edit,
            selectionner: callbacks.select,
            composer: publishes && imageable ? callbacks.create.map { create in { create(.compose, $0) } } : nil,
            imager: imageable ? callbacks.create.map { create in { create(.imagine, $0) } } : nil,
            postIt: publishes ? callbacks.create.map { create in { create(.postIt, $0) } } : nil,
            repondre: offer.canReply ? callbacks.swipeReply : nil,
            transferer: offer.canForward ? callbacks.swipeForward : nil,
            plus: callbacks.moreSheet
        )
    }
}

/// Le porteur UIKit de l'interaction, invisible et de taille nulle dans la
/// hiérarchie SwiftUI.
///
/// Il vit en `background` de la cellule plutôt qu'en overlay : une vue de
/// fond ne capte aucune touche, donc elle ne peut pas voler le simple tap de
/// la bulle ni le scrub d'un média.
final class EditMenuHostView: UIView, UIEditMenuInteractionDelegate {

    /// DEINIT NON ISOLÉE (#6226) — ce dépôt compile sous
    /// `SWIFT_DEFAULT_ACTOR_ISOLATION = MainActor` (SE-0466), donc la deinit
    /// SYNTHÉTISÉE de cette classe est `@MainActor`. Or c'est une `UIView` :
    /// UIKit la libère au recyclage de cellule, hors d'une tâche, et la
    /// libération isolée double-libère (`pointer being freed was not
    /// allocated`, abrt). Garde : `MainActorDeinitSourceGuardTests`, qui a
    /// rougi dès l'arrivée de cette classe.
    nonisolated deinit {}

    /// Remises à chaque présentation par l'hôte SwiftUI — jamais mémorisées
    /// au-delà : une action capturée une fois vaudrait pour un message que la
    /// cellule ne porte peut-être plus (les cellules se RECYCLENT).
    var actions: [MessageEditMenuAction] = []

    private lazy var interaction = UIEditMenuInteraction(delegate: self)

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        addInteraction(interaction)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) n'est pas employé") }

    /// Présente le menu système à l'endroit exact du doigt.
    ///
    /// `sourcePoint` est en coordonnées de CETTE vue ; l'hôte SwiftUI le
    /// convertit depuis l'espace de la cellule.
    func present(at point: CGPoint) {
        guard !actions.isEmpty else { return }
        interaction.presentEditMenu(with: UIEditMenuConfiguration(identifier: nil, sourcePoint: point))
    }

    // MARK: - UIEditMenuInteractionDelegate

    /// **Les actions SYSTÈME suggérées sont écartées.** Un message n'est pas un
    /// champ de texte : « Couper », « Coller », « Tout sélectionner » y sont
    /// sans objet, et les laisser ferait cohabiter des verbes qui n'agissent
    /// sur rien avec ceux qui agissent — la loi 4 sous une autre forme.
    func editMenuInteraction(_ interaction: UIEditMenuInteraction,
                             menuFor configuration: UIEditMenuConfiguration,
                             suggestedActions: [UIMenuElement]) -> UIMenu? {
        UIMenu(children: actions.map(Self.element))
    }

    /// Une action, ou — si elle porte des enfants — un sous-menu que le système
    /// rend avec un (>) et déplie à la demande.
    static func element(_ action: MessageEditMenuAction) -> UIMenuElement {
        let image = action.systemImage.map { UIImage(meeshySymbol: $0) } ?? nil
        guard action.children.isEmpty else {
            return UIMenu(title: action.title, image: image, children: action.children.map(element))
        }
        return UIAction(title: action.title,
                        image: image,
                        attributes: action.isDestructive ? .destructive : []) { _ in
            action.perform()
        }
    }
}

private struct EditMenuHost: UIViewRepresentable {
    let actions: [MessageEditMenuAction]
    /// Reçoit la vue dès qu'elle existe, pour que le geste puisse la piloter.
    let onReady: (EditMenuHostView) -> Void

    func makeUIView(context: Context) -> EditMenuHostView {
        let view = EditMenuHostView(frame: .zero)
        view.actions = actions
        onReady(view)
        return view
    }

    func updateUIView(_ uiView: EditMenuHostView, context: Context) {
        // Réécrites à CHAQUE mise à jour : une cellule recyclée porte un autre
        // message, et des actions périmées agiraient sur le mauvais.
        uiView.actions = actions
        onReady(uiView)
    }
}

/// **Le double tap ouvre le menu système** — posé sur le conteneur commun des
/// trois peaux, jamais à l'intérieur d'une bulle.
///
/// `SpatialTapGesture` et non `onTapGesture(count: 2)` : le menu système
/// s'ancre sur un POINT, et seul le geste spatial le donne. Un menu ancré au
/// centre de la cellule pointerait à côté du doigt sur un message long.
///
/// `isEnabled` plutôt qu'un `if` chez l'appelant : une branche conditionnelle
/// dans un `@ViewBuilder` change l'IDENTITÉ de la vue, ce qui recrée son état à
/// chaque bascule. Ici l'identité est stable et seule la reconnaissance du
/// geste s'éteint — même raison que `QuickReactionDoubleTap` avant lui.
struct NativeMessageEditMenu: ViewModifier {

    let isEnabled: Bool
    let actions: [MessageEditMenuAction]
    /// Bêta « Nouveaux gestes des messages » (#25118) : le double toucher ouvre
    /// le menu Meeshy, et non plus le menu système. `nil` ⇒ le menu système.
    var meeshyMenu: (() -> Void)? = nil

    @State private var host: EditMenuHostView?

    func body(content: Content) -> some View {
        content
            .background(EditMenuHost(actions: actions) { view in
                if host !== view { DispatchQueue.main.async { host = view } }
            })
            .gesture(
                SpatialTapGesture(count: 2)
                    .onEnded { value in
                        guard isEnabled else { return }
                        if let meeshyMenu { return meeshyMenu() }
                        host?.present(at: value.location)
                    },
                including: isEnabled ? .all : .subviews
            )
    }
}
