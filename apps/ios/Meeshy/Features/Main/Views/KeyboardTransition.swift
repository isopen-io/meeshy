// apps/ios/Meeshy/Features/Main/Views/KeyboardTransition.swift

import UIKit

/// L'animation que le clavier système est en train de jouer — telle qu'il
/// l'annonce LUI-MÊME (#4949).
///
/// `keyboardWillShow` / `keyboardWillHide` arrivent AVANT le mouvement et
/// portent trois faits : la frame d'arrivée, la durée et la courbe. La
/// conversation n'en lisait qu'un — la frame — et jetait les deux autres. Tout
/// ce qui doit bouger AVEC le clavier sans être animé par SwiftUI (la réserve
/// basse du fil, posée en `contentInset` sur une `UICollectionView`) était donc
/// posé en un pas SEC pendant que la barre de composition, elle, glissait sur
/// la courbe système : deux mouvements pour un seul événement, ce que l'œil lit
/// comme un à-coup.
///
/// Value type, et décodage séparé de toute vue : la règle se vérifie sur un
/// `userInfo` synthétique, sans clavier ni fenêtre (doctrine
/// `ConversationView.resolvedComposerHeight`).
struct KeyboardTransition: Equatable {

    /// Durée servie quand la notification n'annonce pas la sienne (clavier
    /// matériel, `userInfo` amputé) : la cote historique d'UIKit.
    static let fallbackDuration: TimeInterval = 0.25

    /// Une passe de layout de marge après la fin annoncée. Le pas de
    /// `safeAreaBottom` (~34 pt, la fenêtre les perd clavier levé et les
    /// reprend au masquage) n'est pas lu réactivement : il atterrit dans une
    /// passe ULTÉRIEURE à la notification — pendant le mouvement, jamais
    /// longtemps après — et c'est précisément lui que #4949 empêche de se
    /// téléporter.
    static let liveSlack: TimeInterval = 0.1

    /// Hauteur occupée par le clavier à la FIN du mouvement — 0 au masquage.
    let height: CGFloat
    /// Ce que le clavier COUVRE du bas de la fenêtre (#26168) : 0 pour un clavier masqué, flottant ou détaché.
    /// Le fil passe derrière lui et réserve exactement cette place.
    let cover: CGFloat
    let duration: TimeInterval
    let curve: UIView.AnimationOptions
    /// L'instant de l'annonce. La transition n'a de sens que PENDANT le
    /// mouvement qu'elle décrit : servie après, elle animerait sur la courbe
    /// du clavier des pas qui ne lui appartiennent pas — la croissance du
    /// composeur clavier BAISSÉ (tiroir de pièces jointes, bandeau de réponse,
    /// tuile de lieu), que SwiftUI anime déjà image par image et que l'inset
    /// doit SUIVRE, pas doubler d'une animation UIKit de 0,25 s qui le fait
    /// traîner.
    let announcedAt: Date

    init(height: CGFloat, cover: CGFloat? = nil, duration: TimeInterval, curve: UIView.AnimationOptions, announcedAt: Date = Date()) {
        self.height = height
        self.cover = cover ?? height
        self.duration = duration
        self.curve = curve
        self.announcedAt = announcedAt
    }

    /// Ce que le clavier vient d'annoncer.
    ///
    /// - Parameters:
    ///   - userInfo: le `userInfo` de la notification reçue.
    ///   - isPresenting: `true` pour `keyboardWillShow`.
    ///   - window: la fenêtre, dans le repère de l'ÉCRAN comme la frame annoncée ; sans elle, la hauteur fait foi.
    ///
    /// Rend `nil` pour une PRÉSENTATION sans frame d'arrivée : la hauteur y
    /// serait inventée, et une hauteur inventée dégèlerait la mesure du
    /// composeur au pire moment. L'appelant garde alors la transition qu'il
    /// connaît — exactement ce que faisait le `return` sec d'avant.
    ///
    /// Au MASQUAGE la frame annoncée reste celle du clavier PLEIN (il descend,
    /// il ne rétrécit pas) : la hauteur qui nous intéresse y vaut 0, jamais
    /// celle de la frame. La durée et la courbe, elles, sont bien celles de la
    /// descente — c'est tout l'intérêt de lire aussi cette notification-là.
    init?(userInfo: [AnyHashable: Any]?, isPresenting: Bool, window: CGRect? = nil) {
        if isPresenting {
            guard let frame = userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return nil }
            self.height = frame.height
            self.cover = window.map {
                ComposerPanelHeightLaw.keyboardHeight(endFrame: frame.offsetBy(dx: 0, dy: -$0.minY), windowHeight: $0.height) ?? 0
            } ?? frame.height
        } else {
            self.height = 0
            self.cover = 0
        }
        self.duration = (userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double)
            ?? Self.fallbackDuration
        self.curve = Self.animationOptions(
            rawCurve: userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? Int
        )
        self.announcedAt = Date()
    }

    /// La transition est VIVANTE tant que le mouvement annoncé dure — plus la
    /// passe de marge. Après, elle ne décrit plus rien : la hauteur reste
    /// vraie (le clavier est là), le TEMPO ne l'est plus.
    func isLive(at now: Date = Date()) -> Bool {
        now.timeIntervalSince(announcedAt) <= duration + Self.liveSlack
    }

    /// La courbe annoncée n'est PAS une `UIView.AnimationOptions` : c'est un
    /// `UIView.AnimationCurve` brut, qu'UIKit attend décalé de 16 bits dans le
    /// masque d'options. Le clavier annonce couramment la courbe **7**, privée
    /// et absente de `AnimationCurve` — la transporter telle quelle, sans
    /// tenter de la traduire en cas connu, est ce qui fait que le fil suit
    /// EXACTEMENT la barre plutôt que « à peu près ».
    ///
    /// Une valeur négative retomberait sur `UInt(-1)`, qui piège à l'exécution :
    /// elle rejoint la courbe neutre.
    private static func animationOptions(rawCurve: Int?) -> UIView.AnimationOptions {
        guard let rawCurve, rawCurve >= 0 else { return .curveEaseInOut }
        return UIView.AnimationOptions(rawValue: UInt(rawCurve) << 16)
    }

    /// Projection vers la transition d'inset de la liste : le TIMING. La place
    /// du clavier, elle, voyage par `cover` (#26168).
    var listInset: ListInsetTransition {
        ListInsetTransition(duration: duration, curve: curve)
    }
}
