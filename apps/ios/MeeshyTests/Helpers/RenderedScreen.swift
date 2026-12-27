import Darwin
import SwiftUI
import UIKit
import XCTest

/// **L'ÉCRAN RENDU — ce que l'utilisateur VOIT, pas ce que le code DÉCLARE.**
///
/// Swift n'avertit jamais sur une `View` déclarée et montée par personne :
/// `ProgressionMeeshHero` existait, complète, avec son solde, son prix et son
/// bouton — et la suite était VERTE (#5839). Seul un témoin qui parcourt l'arbre
/// RENDU sépare « le code existe » de « l'utilisateur le voit ».
///
/// **Pourquoi UN harnais.** Deux fichiers écrivaient ce montage à quelques lignes
/// près, et ils avaient déjà DIVERGÉ : l'un rattachait sa fenêtre à la
/// `UIWindowScene`, l'autre montait une `UIWindow(frame:)` nue. Ce dépôt a mesuré
/// ce que coûtent deux vérités pour un même geste — les trois familles de
/// résolveurs du Prisme ont divergé sur trois clients faute d'un site UNIQUE.
///
/// ## Les trois conditions que ce harnais tient
///
/// **1 — SwiftUI ne pose ni identifiant ni libellé sur ses `UIView`.** Son texte
/// est DESSINÉ, pas encapsulé dans des `UILabel`, et `.accessibilityIdentifier`
/// atterrit sur des ÉLÉMENTS d'accessibilité synthétisés, invisibles pour une
/// descente qui ne parcourt que `subviews`. Une telle descente rend toujours
/// `nil` : les témoins d'ABSENCE passent alors au vert sans rien mesurer, ce qui
/// est exactement ce qui est arrivé à la première version de ces fichiers. La
/// descente ci-dessous interroge donc les DEUX arbres.
///
/// **2 — Cet arbre d'accessibilité n'existe QUE si un client le réclame** — et
/// c'est ce qui séparait la CI d'une machine de développement (#5998). Voir
/// `arbreAccessibiliteActive` ci-dessous, qui pose la condition lui-même.
///
/// **3 — Une attente FIXE est un pari sur la vitesse de la MACHINE.** Elle
/// n'était PAS la cause des sept rouges — portée à dix secondes pleines, l'arbre
/// restait muet, et c'est cette mesure-là qui a envoyé chercher ailleurs. Elle
/// reste néanmoins remplacée : `RunLoop.run(until: +0,35 s)` ne mesure rien
/// d'autre que l'hôte, et il se trouve qu'attendre la CONDITION est aussi plus
/// RAPIDE — la boucle rend la main dès que l'arbre parle, ce qui a fait passer
/// ces douze témoins de 3,4 s à 2,6 s sur le simulateur le plus lent.
///
/// Et si la borne est atteinte, le harnais le DIT, en énumérant ce qu'il a vu :
/// un arbre muet ne doit jamais laisser un témoin d'absence conclure au vert, et
/// un message qui dit « muet » sans dire ce qu'il a trouvé force une itération de
/// plus. C'est ce diagnostic-là — « racine 402 × 874, huit sous-vues, zéro
/// élément a11y » — qui a nommé la vraie cause en un seul run.
///
@MainActor
final class RenderedScreen {

    /// Un nœud de l'arbre rendu, vu par les deux chemins que SwiftUI alimente.
    struct Node {
        let identifier: String?
        let label: String?
        /// Le cadre que VoiceOver entoure, en coordonnées d'écran — la fenêtre
        /// du harnais est posée à l'origine, il se lit donc en points de fenêtre.
        let frame: CGRect
    }

    /// La vue racine de l'hôte — le point d'entrée de toute descente.
    let root: UIView

    private var window: UIWindow?

    /// Où la descente commence : la FENÊTRE, pas la seule vue de l'hôte. Une
    /// présentation (`fullScreenCover`, `sheet`) pose son contenu dans un
    /// conteneur de transition FRÈRE de l'hôte, et une descente bornée à
    /// `root` déclarait muet un écran que l'utilisateur voyait. Après
    /// `dismount()`, plus de fenêtre : la descente retombe sur `root`.
    private var racine: UIView { window ?? root }

    /// Monte `vue` dans une fenêtre RÉELLE et rend la main quand l'arbre parle.
    ///
    /// La fenêtre n'est pas une précaution, c'est une CONDITION : hors fenêtre,
    /// `UIHostingController` ne matérialise pas toute sa hiérarchie et l'arbre
    /// parcouru serait muet — vert par omission garanti. Elle se rattache à la
    /// `UIWindowScene` active quand il y en a une, une fenêtre sans scène se
    /// matérialisant inégalement selon la version d'iOS.
    ///
    /// - Parameter borne: temps maximal accordé à SwiftUI pour parler. Dépassée,
    ///   le montage échoue explicitement plutôt que de rendre un arbre muet.
    /// - Parameter hostSafeArea: `false` pour un écran émulé (un SE de
    ///   375 × 667) qui ne doit pas hériter de la bande haute du simulateur
    ///   hôte — 62 pt de Dynamic Island sur la CI (#16246).
    /// **L'arbre d'accessibilité n'existe que si un CLIENT le réclame.**
    ///
    /// UIKit ne le construit pas tant qu'aucun client d'accessibilité n'est
    /// actif : `accessibilityElementCount()` rend alors `0` sur une hiérarchie
    /// pourtant ENTIÈREMENT rendue. Mesuré sur un simulateur iOS 18.2 créé à
    /// neuf, la racine faisait ses 402 × 874 avec ses huit sous-vues, et l'arbre
    /// d'accessibilité était vide.
    ///
    /// C'est ce qui séparait la CI d'une machine de développement, et rien
    /// d'autre : un simulateur `simctl create` neuf n'a jamais eu de client
    /// a11y, tandis qu'un simulateur de travail en a gardé un d'un passage de
    /// l'Accessibility Inspector ou d'un test UI — un réglage qui PERSISTE dans
    /// l'appareil. Sept témoins étaient donc verts chez tout le monde et rouges
    /// chez le seul hôte qui n'avait pas ce passé.
    ///
    /// Le harnais pose la condition LUI-MÊME, dans son propre processus, plutôt
    /// que de l'hériter de l'état de l'appareil : un témoin qui dépend d'un
    /// réglage que personne ne déclare n'est pas reproductible, et il ment dans
    /// le sens le plus coûteux — vert là où on le regarde, rouge là où on ne
    /// regarde pas.
    ///
    /// `_AXSSetAutomationEnabled` est le levier qu'XCUITest actionne pour la
    /// même raison ; on l'atteint par `dlsym` parce qu'il n'a pas d'en-tête
    /// public. Un échec est SILENCIEUX à dessein — sur un hôte où l'arbre existe
    /// déjà, il n'y a rien à activer, et l'attente conditionnelle du montage
    /// dira de toute façon si l'arbre parle.
    private static let arbreAccessibiliteActive: Bool = {
        guard let handle = dlopen("/usr/lib/libAccessibility.dylib", RTLD_NOW) else { return false }
        defer { dlclose(handle) }
        guard let symbole = dlsym(handle, "_AXSSetAutomationEnabled") else { return false }
        typealias Bascule = @convention(c) (Bool) -> Void
        unsafeBitCast(symbole, to: Bascule.self)(true)
        return true
    }()

    private static var processusPret = false

    /// **Le PREMIER écran monté dans un processus reste incomplet (#25765).**
    ///
    /// L'arbre d'accessibilité vient d'être activé quand il se monte : son en-tête parle, le contenu de son
    /// `ScrollView` jamais, même après vingt secondes. Le même écran monté ensuite est complet. Le premier témoin
    /// d'un run ciblé tombait donc, et passait dans la suite entière où un autre écran l'avait précédé.
    ///
    /// Le harnais sacrifie une SONDE à ce premier montage, et recommence tant que le contenu défilant de la sonde
    /// ne parle pas. Un échec reste silencieux : l'attente du vrai montage dira si l'arbre est muet.
    private static func preparerLeProcessus() {
        guard !processusPret else { return }
        processusPret = true
        _ = arbreAccessibiliteActive
        _ = sondeParle()
        for _ in 0..<5 {
            if sondeParle() { return }
        }
    }

    /// Monte une sonde défilante dans sa propre fenêtre, dit si son contenu parle, puis la retire.
    private static func sondeParle() -> Bool {
        let identifiant = "rendered-screen.probe"
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        let fenetre = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: .zero)
        fenetre.frame = CGRect(x: 0, y: 0, width: 402, height: 874)
        fenetre.rootViewController = UIHostingController(
            rootView: ScrollView { Button("probe") {}.accessibilityIdentifier(identifiant) }
        )
        fenetre.makeKeyAndVisible()
        fenetre.layoutIfNeeded()
        defer {
            fenetre.rootViewController = nil
            fenetre.isHidden = true
        }
        return attendre(borne: 1) { noeuds(fenetre).contains { $0.identifier == identifiant } }
    }

    init(
        _ vue: some View,
        size: CGSize = CGSize(width: 402, height: 874),
        borne: TimeInterval = 10,
        hostSafeArea: Bool = true,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        RenderedScreen.preparerLeProcessus()
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        let window = scene.map { UIWindow(windowScene: $0) } ?? UIWindow(frame: .zero)
        window.frame = CGRect(origin: .zero, size: size)

        let host = UIHostingController(rootView: vue)
        if !hostSafeArea, #available(iOS 16.4, *) { host.safeAreaRegions = [] }
        window.rootViewController = host
        window.isHidden = false
        window.makeKeyAndVisible()
        host.view.frame = CGRect(origin: .zero, size: size)
        window.setNeedsLayout()
        window.layoutIfNeeded()
        host.view.setNeedsLayout()
        host.view.layoutIfNeeded()

        self.window = window
        self.root = host.view

        let aParle = RenderedScreen.attendre(borne: borne) {
            RenderedScreen.noeuds(window).contains { $0.label != nil || $0.identifier != nil }
        }
        if !aParle {
            let etats = scenes.map { "\($0.activationState.rawValue)" }.joined(separator: ",")
            XCTFail(
                """
                L'arbre rendu est resté MUET \(borne) s après le montage : ni libellé ni \
                identifiant. Tout témoin d'absence serait vert par omission.
                Ce que le harnais a vu — scènes: \(scenes.count) [états \(etats)] · \
                fenêtre rattachée: \(scene != nil) · clé: \(window.isKeyWindow) · \
                racine \(host.view.bounds.size) · \
                sous-vues: \(host.view.subviews.count) · \
                éléments a11y: \(host.view.accessibilityElementCount())
                """,
                file: file,
                line: line
            )
        }
    }

    /// L'écran tel qu'il est peint, pour la recette visuelle d'un témoin.
    func snapshotPNG() -> Data? {
        guard let window else { return nil }
        return UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }.pngData()
    }

    /// À appeler depuis `tearDown` : une fenêtre laissée clé retient son hôte.
    func dismount() {
        window?.rootViewController = nil
        window?.isHidden = true
        window = nil
    }

    // MARK: - Ce que l'écran dit

    /// Tout ce que l'écran ANNONCE, dans l'ordre de l'arbre.
    var labels: [String] { RenderedScreen.noeuds(racine).compactMap(\.label) }

    /// Tous les identifiants POSÉS, dans l'ordre de l'arbre.
    var identifiers: [String] { RenderedScreen.noeuds(racine).compactMap(\.identifier) }

    /// Tout l'arbre rendu, cadres compris, dans l'ordre de l'arbre — pour les
    /// témoins qui retrouvent un élément par son LIBELLÉ (une vignette annonce
    /// sa position, elle ne porte pas d'identifiant).
    var nodes: [Node] { RenderedScreen.noeuds(racine) }

    /// Le nœud portant cet identifiant, s'il est rendu.
    func node(_ identifier: String) -> Node? {
        RenderedScreen.noeuds(racine).first { $0.identifier == identifier }
    }

    /// Le cadre ANNONCÉ du nœud portant cet identifiant, attendu jusqu'à `borne`.
    ///
    /// Un écran qui charge d'abord (la configuration 2FA interroge son service
    /// à l'apparition) ou qui s'anime à l'entrée (la connexion fait monter ses
    /// champs depuis l'opacité nulle) ne pose son contenu qu'après quelques
    /// tours : lire l'arbre une seule fois rendrait `nil` sur un écran juste.
    /// Un cadre de largeur nulle n'est pas encore posé — il ne compte pas, et
    /// le nœud POSÉ qui porte le même identifiant gagne : un `ScrollView`
    /// SwiftUI annonce son identifiant deux fois, par l'élément de son
    /// conteneur (cadre nul) puis par sa `UIScrollView` (#16246).
    ///
    /// La borne est un PLAFOND, jamais une durée : l'attente s'arrête dès que
    /// le nœud est posé. 5 s ne suffisaient pas sur un runner CI chargé — la
    /// configuration 2FA y a rendu « non posé » puis posé au run suivant, sur
    /// le même code (#7940). Tous les appelants cherchent une PRÉSENCE : un
    /// plafond haut ne coûte rien à un écran juste.
    func frame(of identifier: String, borne: TimeInterval = 20) -> CGRect? {
        var pose: CGRect?
        _ = RenderedScreen.attendre(borne: borne) {
            pose = RenderedScreen.noeuds(racine)
                .first { $0.identifier == identifier && $0.frame.width > 0 }?
                .frame
                ?? RenderedScreen.vue(portant: identifier, dans: racine)
                    .map { $0.convert($0.bounds, to: nil) }
                    .flatMap { $0.width > 0 ? $0 : nil }
            return pose != nil
        }
        return pose
    }

    /// La `UIView` qui porte l'identifiant, cherchée dans les SOUS-VUES : la
    /// `UIScrollView` d'un `ScrollView` SwiftUI qui déborde le porte sans être
    /// un élément d'accessibilité, et l'arbre d'accessibilité ne la rend pas
    /// toujours (#16246).
    private static func vue(portant identifier: String, dans vue: UIView) -> UIView? {
        if vue.accessibilityIdentifier == identifier, !vue.isHidden, vue.window != nil { return vue }
        return vue.subviews.lazy.compactMap { Self.vue(portant: identifier, dans: $0) }.first
    }

    /// Le cadre ANNONCÉ du premier nœud posé dont le libellé COMMENCE par
    /// `prefixe` — pour les éléments que SwiftUI ne marque d'aucun identifiant
    /// (une tuile de scène, un bouton du composer), et dont le libellé porte un
    /// suffixe variable (« Scène 1, vidéo »).
    func frame(labeledPrefix prefixe: String) -> CGRect? {
        RenderedScreen.noeuds(racine)
            .first { ($0.label ?? "").hasPrefix(prefixe) && $0.frame.width > 0 }?
            .frame
    }

    /// Le cadre ANNONCÉ du premier nœud posé dont le libellé est EXACTEMENT celui-ci : un titre peut commencer comme un
    /// bouton (« Faire sonner le téléphone de… » et « Faire sonner »).
    func frame(labeled libelle: String) -> CGRect? {
        RenderedScreen.noeuds(racine).first { $0.label == libelle && $0.frame.width > 0 }?.frame
    }

    /// L'écran prononce-t-il ce fragment, où que ce soit ?
    func says(_ fragment: String) -> Bool {
        labels.contains { $0.contains(fragment) }
    }

    /// Attend que l'écran remplisse `condition`, au plus `borne` secondes, en laissant tourner les tâches de l'acteur principal.
    /// Une feuille qui s'ouvre ou se ferme prend le temps de la machine : un délai fixe échoue sur un Mac chargé.
    func waitUntil(borne: TimeInterval = 10, _ condition: @MainActor () -> Bool) async -> Bool {
        let echeance = Date().addingTimeInterval(borne)
        while Date() < echeance {
            if condition() { return true }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return condition()
    }

    /// Active le premier élément posé qui ANNONCE exactement ce libellé, comme
    /// le double toucher de VoiceOver : le bouton joue son action, sans
    /// coordonnées d'écran. Un bouton désactivé refuse sans rien jouer : il se
    /// réessaie jusqu'à `borne`, car l'écran qui vient de répondre ne le rend
    /// qu'à l'image suivante. `false` si rien ne répond avant `borne`.
    @discardableResult
    func activate(labeled libelle: String, borne: TimeInterval = 5) -> Bool {
        RenderedScreen.attendre(borne: borne) {
            RenderedScreen.objets(racine)
                .first { $0.accessibilityLabel == libelle && !$0.accessibilityFrame.isEmpty }?
                .accessibilityActivate() ?? false
        }
    }

    /// Touche un bouton d'une barre de navigation. UIKit le pose, et il ne s'active pas par `accessibilityActivate()` : VoiceOver y
    /// simule un toucher. Ici, l'action que la barre tient se joue, une fois l'écran posé : UIKit ignore un renvoi demandé pendant une
    /// présentation. `false` : aucun bouton actif de ce nom avant `borne`.
    @discardableResult
    func pressBarButton(labeled libelle: String, borne: TimeInterval = 10) -> Bool {
        var toucher: (@MainActor () -> Bool)?
        _ = RenderedScreen.attendre(borne: borne) {
            let bouge = RenderedScreen.controleurs(window?.rootViewController).contains { $0.isBeingPresented || $0.isBeingDismissed }
            toucher = bouge ? nil : boutonDeBarre(libelle)
            return toucher != nil
        }
        return toucher?() ?? false
    }

    private func boutonDeBarre(_ libelle: String) -> (@MainActor () -> Bool)? {
        let boutons = RenderedScreen.controleurs(window?.rootViewController).flatMap { (controleur: UIViewController) -> [UIBarButtonItem] in
            let barre = controleur.navigationItem
            let groupes = barre.leadingItemGroups + barre.trailingItemGroups
            return (barre.leftBarButtonItems ?? []) + (barre.rightBarButtonItems ?? []) + groupes.flatMap { $0.barButtonItems }
        }
        let nomme = boutons.first { $0.isEnabled && ($0.title == libelle || $0.accessibilityLabel == libelle) }
        if let nomme, let action = nomme.primaryAction {
            return { action.performWithSender(nomme, target: nil); return true }
        }
        if let nomme, let action = nomme.action {
            return { UIApplication.shared.sendAction(action, to: nomme.target, from: nomme, for: nil) }
        }
        let annonces = RenderedScreen.objets(racine).filter { $0.accessibilityLabel == libelle }
        if let controle = annonces.compactMap({ RenderedScreen.controle(portant: $0) }).first(where: { $0.isEnabled }) {
            return { controle.sendActions(for: [.touchUpInside, .primaryActionTriggered]); return true }
        }
        // Un bouton au style propre reste dessiné par SwiftUI : lui s'active par l'accessibilité.
        guard let heberge = annonces.first(where: { !($0 is UIView) && !$0.accessibilityFrame.isEmpty }) else { return nil }
        return { heberge.accessibilityActivate() }
    }

    private static func controleurs(_ depart: UIViewController?) -> [UIViewController] {
        guard let depart else { return [] }
        var suivants = depart.children
        if let presente = depart.presentedViewController { suivants.append(presente) }
        return [depart] + suivants.flatMap { controleurs($0) }
    }

    /// Le contrôle UIKit qui affiche cet élément : lui-même, ou celui qui le contient.
    private static func controle(portant objet: NSObject) -> UIControl? {
        var vue = objet as? UIView
        while let courante = vue {
            if let controle = courante as? UIControl { return controle }
            vue = courante.superview
        }
        return nil
    }

    /// Joue l'action nommée de l'élément qui annonce ce libellé, comme le rotor « Actions » de VoiceOver.
    @discardableResult
    func perform(action nom: String, on libelle: String) -> Bool {
        let cible = RenderedScreen.objets(racine).first { $0.accessibilityLabel == libelle && !$0.accessibilityFrame.isEmpty }
        return cible.flatMap { Self.action(nom, de: $0) }.map(Self.joue) ?? false
    }

    /// La même chose sur le premier élément qui OFFRE cette action et dont le libellé contient `fragment` ; `nil` : le
    /// premier qui l'offre. Un nom se lit souvent deux fois, sur la vignette et dessous : seule la vignette a l'action.
    @discardableResult
    func perform(action nom: String, onLabelContaining fragment: String? = nil, borne: TimeInterval = 10) -> Bool {
        var trouvee: UIAccessibilityCustomAction?
        _ = RenderedScreen.attendre(borne: borne) {
            trouvee = RenderedScreen.objets(racine)
                .first { objet in
                    Self.action(nom, de: objet) != nil && (fragment.map { (objet.accessibilityLabel ?? "").contains($0) } ?? true)
                }
                .flatMap { Self.action(nom, de: $0) }
            return trouvee != nil
        }
        return trouvee.map(Self.joue) ?? false
    }

    /// Un élément de l'écran offre-t-il cette action nommée ?
    func offers(action nom: String) -> Bool {
        RenderedScreen.objets(racine).contains { Self.action(nom, de: $0) != nil }
    }

    private static func action(_ nom: String, de objet: NSObject) -> UIAccessibilityCustomAction? {
        objet.accessibilityCustomActions?.first { $0.name == nom }
    }

    private static func joue(_ action: UIAccessibilityCustomAction) -> Bool {
        if let joue = action.actionHandler { return joue(action) }
        guard let porteur = action.target as? NSObject else { return false }
        porteur.perform(action.selector, with: action)
        return true
    }

    // MARK: - La descente

    /// Les éléments d'accessibilité d'un objet — la liste explicite quand elle
    /// existe, sinon l'API indexée que SwiftUI implémente réellement.
    private static func elements(de objet: NSObject) -> [NSObject] {
        if let listes = objet.accessibilityElements as? [NSObject], !listes.isEmpty { return listes }
        let compte = objet.accessibilityElementCount()
        guard compte != NSNotFound, compte > 0 else { return [] }
        return (0..<compte).compactMap { objet.accessibilityElement(at: $0) as? NSObject }
    }

    /// Tous les objets de l'arbre, éléments d'accessibilité et sous-vues, dans l'ordre de l'arbre.
    private static func objets(_ objet: NSObject, profondeur: Int = 0) -> [NSObject] {
        guard profondeur < 60 else { return [] }
        var trouves = [objet]
        for element in elements(de: objet) {
            trouves.append(contentsOf: objets(element, profondeur: profondeur + 1))
        }
        if let vue = objet as? UIView {
            for sous in vue.subviews {
                trouves.append(contentsOf: objets(sous, profondeur: profondeur + 1))
            }
        }
        return trouves
    }

    private static func noeuds(_ objet: NSObject) -> [Node] {
        objets(objet).map(noeud(de:))
    }

    private static func noeud(de objet: NSObject) -> Node {
        // Les éléments que SwiftUI synthétise ne DÉCLARENT pas
        // `UIAccessibilityIdentification` : le cast échouait en silence et rendait
        // `nil` pour tout l'arbre, alors que les objets répondent bien au
        // sélecteur. On interroge donc la réponse, pas le type.
        // Une `UIView` qui porte l'identifiant sans être un élément (la
        // `UIScrollView` d'un `ScrollView` SwiftUI, #16246) le DÉCLARE par le
        // protocole, et son cadre d'accessibilité est nul : on lit alors son
        // cadre dans la fenêtre.
        let identifier: String? = (objet as? UIAccessibilityIdentification)?.accessibilityIdentifier
            ?? (objet.responds(to: Selector(("accessibilityIdentifier")))
                ? objet.value(forKey: "accessibilityIdentifier") as? String
                : nil)
        return Node(identifier: identifier, label: objet.accessibilityLabel, frame: cadre(de: objet))
    }

    private static func cadre(de objet: NSObject) -> CGRect {
        let annonce = objet.accessibilityFrame
        guard annonce.isEmpty, let vue = objet as? UIView, vue.window != nil else { return annonce }
        return vue.convert(vue.bounds, to: nil)
    }

    /// Attend une CONDITION plutôt qu'une durée — voir le doc-comment du type.
    ///
    /// Le pas de 0,05 s laisse le RunLoop principal traiter le layout et la
    /// construction de l'arbre d'accessibilité entre deux vérifications ; la
    /// condition est réévaluée une dernière fois à l'échéance, pour qu'un arbre
    /// qui parle à la toute fin ne soit pas déclaré muet.
    private static func attendre(borne: TimeInterval, _ condition: () -> Bool) -> Bool {
        let echeance = Date().addingTimeInterval(borne)
        while Date() < echeance {
            if condition() { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.05))
        }
        return condition()
    }
}
