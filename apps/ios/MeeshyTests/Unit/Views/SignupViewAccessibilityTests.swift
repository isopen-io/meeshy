import XCTest
@testable import Meeshy

/// **Ce que l'écran d'inscription DOIT tenir, mesuré sur sa source.**
///
/// Six suites gardaient le wizard en huit étapes qu'il remplace (#5218) : les
/// haptiques du design system, la pastille de langue sélectionnée, les cibles
/// tactiles, la localisation des étapes, la case des CGU, la barre de
/// progression. Cinq de leurs sujets n'existent plus. Ce qui RESTE vrai — et qui
/// vaut pour n'importe quel écran de formulaire — est repris ici sur le nouvel
/// écran, plus deux règles qui lui sont propres et qui sont la RAISON du lot :
/// aucune attente artificielle, et aucune vérification réseau avant l'envoi.
///
/// Une garde de SOURCE et non de rendu : `SignupView` est un `View` SwiftUI que
/// l'on ne peut pas interroger sans hôte, et les propriétés visées (l'absence
/// d'un `asyncAfter`, le nombre d'haptiques) sont structurelles.
@MainActor
final class SignupViewAccessibilityTests: XCTestCase {

    private static let appRoot = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()   // Views
        .deletingLastPathComponent()   // Unit
        .deletingLastPathComponent()   // MeeshyTests
        .deletingLastPathComponent()   // apps/ios

    private static let signupView = "Meeshy/Features/Auth/Signup/SignupView.swift"
    /// #8288 — l'écran se découpe par PHASE : le téléphone, la carte, le
    /// sélecteur de pays vivent dans leurs fichiers. Les gardes de cet écran
    /// lisent donc l'ÉCRAN, pas un fichier — sinon un extrait les rendrait
    /// vertes par omission.
    private static let signupViewFiles = [
        signupView,
        "Meeshy/Features/Auth/Signup/SignupView+Phone.swift",
        "Meeshy/Features/Auth/Signup/SignupView+Card.swift",
        "Meeshy/Features/Auth/Signup/SignupCountrySheet.swift",
    ]
    private static let signupViewModel = "Meeshy/Features/Auth/Signup/SignupViewModel.swift"
    private static let welcomeView = "Meeshy/Features/Auth/Views/WelcomeView.swift"
    /// Descendu dans MeeshyUI au #6644 : « Mot de passe oublié », qui vit dans le
    /// SDK, monte le même (i) — et le SDK ne peut pas importer l'app.
    private static let infoHint = "../../packages/MeeshySDK/Sources/MeeshyUI/Auth/Components/AuthInfoHint.swift"

    private func source(_ relativePath: String) throws -> String {
        try String(contentsOf: Self.appRoot.appendingPathComponent(relativePath), encoding: .utf8)
    }

    /// Source privée de ses lignes de commentaire : l'ABSENCE d'une API ne doit
    /// pas être démentie par le commentaire qui explique pourquoi elle est
    /// absente — le mode de panne exact que ce lot a rencontré, ses doc-comments
    /// nommant `asyncAfter` et `debounce` pour dire qu'il n'y en a pas.
    private func code(_ relativePath: String) throws -> String {
        try source(relativePath)
            .split(separator: "\n", omittingEmptySubsequences: false)
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .joined(separator: "\n")
    }

    /// Le code de TOUT l'écran d'inscription, ses extensions de phase comprises.
    private func signupViewCode() throws -> String {
        try Self.signupViewFiles.map { try code($0) }.joined(separator: "\n")
    }

    private func occurrences(of needle: String, in haystack: String) -> Int {
        guard !needle.isEmpty else { return 0 }
        var count = 0
        var index = haystack.startIndex
        while let found = haystack.range(of: needle, range: index..<haystack.endIndex) {
            count += 1
            index = found.upperBound
        }
        return count
    }

    // MARK: - Aucune attente artificielle (la raison du lot)

    /// Le wizard s'accordait une seconde de félicitations entre le succès et
    /// l'entrée dans l'app (`DispatchQueue.main.asyncAfter(deadline: .now() + 1.0)`).
    /// Une pause posée sur un succès est une LENTEUR, donc un bug — pas un
    /// arbitrage de goût (`CLAUDE.md` § roadmap).
    func test_signup_neverDelaysTheUser() throws {
        for path in Self.signupViewFiles + [Self.signupViewModel, Self.welcomeView] {
            let body = try code(path)
            XCTAssertFalse(body.contains("asyncAfter"),
                           "\(path) : aucune pause ne se pose entre l'utilisateur et son compte")
            XCTAssertFalse(body.contains("Task.sleep"),
                           "\(path) : idem — une attente déguisée reste une attente")
            XCTAssertFalse(body.contains("debounce"),
                           "\(path) : le formulaire ne temporise rien, il n'interroge personne en frappant")
        }
    }

    /// **Aucun appel réseau ne précède l'envoi.** Le wizard en tenait trois, et
    /// depuis #4158 la passerelle ne répond plus « déjà pris » à un appelant
    /// anonyme : ils coûtaient trois attentes pour zéro information.
    func test_signup_neverProbesAvailabilityBeforeSubmitting() throws {
        let body = try code(Self.signupViewModel) + signupViewCode()
        XCTAssertFalse(body.contains("checkAvailability"),
                       "l'écran ne sonde plus la disponibilité : c'est la soumission qui tranche")
        XCTAssertFalse(body.contains("checkPhoneOwnership"),
                       "idem pour le numéro — le conflit se découvre à l'envoi, en 200 typé")
    }

    // MARK: - Haptiques du design system

    /// Un `UIImpactFeedbackGenerator` alloué et détruit dans une seule
    /// expression n'est jamais chaud : chaque tap est un premier tap, et la
    /// taptic arrive tard ou pas du tout. `HapticFeedback` (MeeshyUI) garde ses
    /// générateurs en singletons `@MainActor` et appelle `prepare()` avant
    /// chaque événement — c'est la seule voie autorisée.
    func test_signupAndWelcome_routeEveryHapticThroughTheDesignSystem() throws {
        for path in Self.signupViewFiles + [Self.welcomeView] {
            let body = try code(path)
            XCTAssertFalse(body.contains("UIImpactFeedbackGenerator("),
                           "\(path) : générateur monté à la main — il ne sera jamais chaud")
            XCTAssertFalse(body.contains("UINotificationFeedbackGenerator("),
                           "\(path) : même raison")
        }
    }

    /// Le COMPTE, pas la seule présence : c'est ce qui rend « j'ai supprimé
    /// l'haptique au lieu de la faire converger » rouge.
    ///
    /// **QUINZE depuis #9362** : « S'inscrire » touché INACTIF se sent comme un
    /// refus (`HapticFeedback.error()`) en disant le motif du numéro.
    ///
    /// **QUATORZE depuis #9343.** Les phases vivantes (#8288) en avaient porté
    /// quinze : aux onze d'avant — dont le crayon d'identité, retiré par #7897
    /// et remplacé par la ligne dépliable « Pourquoi mettre un mot de passe
    /// maintenant ? » — s'ajoutaient passer le numéro (« Plus tard »), la
    /// réussite et l'échec de « Valider mon compte maintenant », et le compte
    /// VALIDÉ (code juste ou lien ouvert), qui se sent avec son feu d'artifice.
    /// Le numéro requis par l'écran (#9343), « Plus tard » est parti avec son
    /// haptique.
    ///
    /// `SignupView` en porte ONZE — fermer, sous une adresse déjà utilisée
    /// « Recevoir un lien de connexion », « Mot de passe oublié ? » et « Ce
    /// n'est pas moi » (#8216, à la place de l'ancien « Se connecter »),
    /// ouvrir le sélecteur de pays, ouvrir la feuille de langue, le pied
    /// « Déjà un compte ? », **ouvrir le bloc d'identité** et **retenir un
    /// pseudo de rechange** (#6479), puis le succès et l'échec de l'envoi. Les
    /// deux derniers sont d'INTENSITÉS distinctes : un compte créé et un refus
    /// ne se sentent pas pareil, et c'est la seule information tactile de l'écran.
    ///
    /// La douzième — **déplier un (i)** (#6441) — vit dans `AuthInfoHint` depuis
    /// que la connexion par e-mail monte le même (i) (#6626). Elle se compte
    /// là-bas : un (i) qui la perdrait la perdrait sur les DEUX écrans. Il en a
    /// une parce que ses deux voisins d'usage en ont une : ouvrir le sélecteur
    /// de pays et ouvrir la feuille de langue. Un contrôle qui RÉVÈLE quelque
    /// chose se sent, sur cet écran, depuis #5555.
    ///
    /// **TREIZE depuis #23998.** « Valider mon compte maintenant » quitte
    /// l'écran avec sa réussite et son échec (moins deux), et la puce
    /// d'identité, qui RÉVÈLE l'éditeur, se sent comme ses deux voisines de
    /// révélation (plus un).
    func test_signupView_keepsItsThirteenHaptics_andTheInfoHintCarriesItsOwn() throws {
        let body = try signupViewCode()
        XCTAssertEqual(occurrences(of: "HapticFeedback.", in: body), 13)
        XCTAssertEqual(occurrences(of: "HapticFeedback.", in: try code(Self.infoHint)), 1,
                       "déplier un (i) se sent — et UNE fois, dans le composant partagé")
        XCTAssertTrue(body.contains("HapticFeedback.success()"),
                      "la création du compte se SENT — c'est le seul retour immédiat avant la bascule")
        XCTAssertTrue(body.contains("HapticFeedback.error()"),
                      "un refus aussi, et d'une autre intensité : les confondre annulerait l'information")
    }

    /// Deux boutons, deux haptiques, deux intensités : `medium` pour l'action
    /// principale (créer un compte), `light` pour la secondaire (se connecter).
    func test_welcomeView_distinguishesItsTwoButtonsByIntensity() throws {
        let body = try code(Self.welcomeView)
        XCTAssertEqual(occurrences(of: "HapticFeedback.", in: body), 2)
        XCTAssertTrue(body.contains("HapticFeedback.medium()"))
        XCTAssertTrue(body.contains("HapticFeedback.light()"))
    }

    // MARK: - La pastille de langue

    /// La pastille annonce un CHOIX en cours (« Vous lirez Meeshy en Français »)
    /// et l'ouvre au toucher. Sans `.isSelected`, VoiceOver la lit comme un
    /// bouton ordinaire : l'utilisateur entend l'action, jamais l'état — et
    /// c'est l'état qui porte le Prisme.
    func test_languageChip_announcesItsSelectedState() throws {
        let body = try signupViewCode()
        XCTAssertTrue(body.contains(".accessibilityAddTraits(.isSelected)"),
                      "la pastille de langue doit annoncer qu'elle porte une sélection")
        XCTAssertTrue(body.contains("accessibilityHint"),
                      "et dire ce que le toucher va faire — ouvrir le choix de langue")
    }

    /// Elle porte son propre libellé : sans `children: .ignore`, VoiceOver
    /// énumère le drapeau, la phrase et le mot « Changer » comme trois éléments.
    func test_languageChip_readsAsOneElement() throws {
        let body = try signupViewCode()
        XCTAssertTrue(body.contains(".accessibilityElement(children: .ignore)"))
    }

    // MARK: - Cibles tactiles

    /// Aucun contrôle de l'écran ne laisse son DESSIN faire sa cible. Les
    /// champs, le bouton pays et la pastille déclarent `minHeight: 48` ; les
    /// liens et les boutons de texte, `minHeight: 44` — le minimum de la HIG.
    /// La croix de fermeture passe par `meeshyTapTarget()`, qui pose 44×44
    /// autour d'un glyphe plus petit.
    func test_everyControl_declaresAHitRegionOfAtLeast44() throws {
        let body = try signupViewCode()
        XCTAssertTrue(body.contains("meeshyTapTarget()"),
                      "la croix de fermeture est un glyphe : sans cadre déclaré, sa cible EST son dessin")
        XCTAssertGreaterThanOrEqual(
            occurrences(of: "minHeight: 44", in: body)
                + occurrences(of: "minHeight: MeeshyControlSize.tapTarget", in: body), 4,
            "les boutons de texte (Se connecter ×2, conditions, confidentialité) portent chacun 44 pt"
        )
        XCTAssertFalse(body.contains("frame(height: 3"),
                       "aucun contrôle ne se laisse mesurer sous les 44 pt de la HIG")
    }

    /// La rangée du sélecteur de pays est une LISTE : chaque ligne doit être
    /// touchable sur 44 pt, et annoncer celle qui est retenue.
    func test_countrySheet_rowsAreTouchableAndAnnounceTheSelection() throws {
        let body = try signupViewCode()
        XCTAssertTrue(body.contains(".frame(minHeight: 44)") || body.contains(".frame(minHeight: MeeshyControlSize.tapTarget)"))
        XCTAssertTrue(body.contains("country.id == selection.id ? [.isSelected] : []"),
                      "le pays retenu doit s'entendre, pas seulement se voir")
    }

    // MARK: - Dynamic Type

    /// Aucune taille de police FIGÉE : l'écran neuf n'a pas de cadre fixe à
    /// protéger, donc pas d'exception à réclamer (doctrine 53i / 82i / 86i,
    /// mesurée par `FixedFontSizeGuardTests` sur tout le dépôt).
    func test_signupAndWelcome_haveNoFrozenFontSize() throws {
        for path in Self.signupViewFiles + [Self.welcomeView] {
            XCTAssertFalse(try code(path).contains(".font(.system(size:"),
                           "\(path) : une taille figée ignore Dynamic Type")
        }
    }

    // MARK: - Le refus se pose SOUS son champ

    /// Un message d'erreur muet ne corrige rien : VoiceOver doit le lire comme
    /// un texte à part entière, sous la saisie qu'il vise.
    func test_fieldErrors_areRenderedAsFootnotesWithTheirOwnLabel() throws {
        let body = try signupViewCode()
        XCTAssertTrue(body.contains(".font(.footnote)"),
                      "le refus se pose en `.footnote` sous son champ")
        XCTAssertTrue(body.contains(".accessibilityLabel(message)"),
                      "et il se LIT — un message d'erreur inaudible n'existe pas")
    }

    // MARK: - Le téléphone n'est pas annoncé facultatif

    /// Le bloc source d'un champ — de sa déclaration au champ suivant.
    ///
    /// Le témoin ci-dessous lisait le FICHIER ENTIER. Il portait le nom du
    /// téléphone, sa documentation parlait du téléphone, et il assérait une
    /// propriété de tout l'écran : la première fois qu'un AUTRE champ a eu une
    /// bonne raison de se dire facultatif (#6424, le mot de passe), il a rougi
    /// pour un champ dont il ne parle pas. Une garde nommée pour une chose et
    /// mesurée sur une autre finit toujours par accuser la mauvaise.
    private func fieldBody(_ name: String, in code: String) throws -> String {
        let start = try XCTUnwrap(code.range(of: "var \(name): some View {"),
                                  "champ `\(name)` introuvable dans SignupView")
        let rest = code[start.upperBound...]
        let end = [rest.range(of: "\n    private var "), rest.range(of: "\n    var "), rest.range(of: "\n    // MARK:")]
            .compactMap { $0 }
            .min { $0.lowerBound < $1.lowerBound }
        return String(end == nil ? rest : rest[..<end!.lowerBound])
    }

    /// Il n'est jamais présenté comme un choix : le NOMMER facultatif ferait
    /// croire qu'il y a une décision à prendre — et depuis #9343 il n'y en a
    /// plus, l'écran l'exige (la passerelle, elle, ne l'exige pas).
    ///
    /// **La règle ne vaut PAS pour le mot de passe** (#6424), et la différence
    /// est de nature : un numéro absent ne change rien à ce qui suit, un mot de
    /// passe absent décide de la SEULE porte du compte. Il y a donc une
    /// décision à prendre, et la taire laisserait la personne l'ignorer — le
    /// témoin jumeau ci-dessous exige qu'elle soit dite.
    func test_phoneField_isNeverAnnouncedAsOptional() throws {
        let body = try signupViewCode()
        let phone = try fieldBody("phoneField", in: body)
        XCTAssertFalse(phone.lowercased().contains("facultat"),
                       "aucun « facultatif » sur le champ téléphone")
        XCTAssertFalse(phone.lowercased().contains("optionnel"),
                       "ni sa variante — le champ vide se suffit")

        // L'astérisque se cherche dans ce que l'utilisateur LIT, pas dans le
        // fichier : un `*` de code (multiplication, commentaire de bloc) n'a
        // jamais marqué un champ comme requis, et une règle qui le compterait
        // rougirait pour une raison qui n'est pas la sienne.
        let starred = Self.copyLiterals(in: body).filter { $0.contains("*") }
        XCTAssertTrue(
            starred.isEmpty,
            "un astérisque dans la copie marquerait implicitement les AUTRES champs comme "
            + "requis, alors qu'aucun ne l'annonce : \(starred)"
        )
    }

    /// Le REVERS de la garde ci-dessus (#6441, retour porteur « récolter le
    /// téléphone serait bon »).
    ///
    /// Ne pas le dire facultatif empêche de le faire paraître sautable ; cela
    /// ne donne encore aucune RAISON de le remplir. Le seul levier honnête est
    /// de dire ce qu'il OUVRE — et les deux usages énoncés sont MESURÉS, pas
    /// promis : identifiant de connexion (`AuthService.ts:158`) et découverte
    /// par un contact qui l'a au carnet (`contacts-match.ts`).
    ///
    /// Sans ce témoin, la note disparaîtrait au premier remaniement d'écran
    /// sans que rien ne rougisse — un champ muet n'échoue jamais.
    ///
    /// **Retourné par #23998** (directive porteur du 2026-12-15 : « éviter trop
    /// d'information, les détails dans le contrat d'utilisation »). La phrase
    /// d'utilité quitte l'écran. Ce témoin garde désormais l'autre moitié : la
    /// phrase ne revient ni sous le champ ni en `accessibilityHint`, et le
    /// champ garde son nom accessible et son refus.
    func test_phoneField_carriesNoPermanentBenefit_andKeepsItsNameAndItsRefusal() throws {
        let body = try signupViewCode()
        XCTAssertFalse(body.contains("phoneBenefit"), "plus de phrase permanente sous le numéro")
        XCTAssertFalse(body.contains("auth.signup.phone.benefit"))
        let phone = try fieldBody("phoneField", in: body)
        XCTAssertTrue(phone.contains("errorRow(for: .phoneNumber)"), "le refus du numéro reste dit sous le champ")
        XCTAssertTrue(phone.contains(".accessibilityLabel("), "le champ garde son nom accessible")
    }

    // MARK: - Un détail REPLIÉ n'est pas un détail PERDU

    /// #6441, retour porteur « la page est trop surchargée ! mettez les (i)
    /// avec les détails ».
    ///
    /// Replier trois notes libère l'écran et fait courir UN risque précis :
    /// que le détail devienne inatteignable à qui ne voit pas le bouton. Ce
    /// témoin tient les trois pièces qui l'empêchent — sans elles, le
    /// dépliement serait la SEULE façon d'accéder au texte, et l'écran aurait
    /// troqué de la surcharge contre de l'inaccessibilité.
    ///
    /// La cible tactile compte double ici : le (i) vit DANS le cadre du champ,
    /// une rangée de 48 pt — `meeshyTapTarget()` y tient ses 44 pt sans ajouter
    /// la moindre hauteur, ce qui est exactement la raison de l'avoir mis là.
    ///
    /// **Retourné par #23998** : plus AUCUNE note permanente sous un champ.
    /// `fieldBlock` n'a plus de paramètre de note, donc aucun champ ne peut en
    /// reposer une par habitude ; le bloc libelle toujours son champ, et le
    /// refus reste la seule chose qui se pose sous lui.
    func test_fieldBlock_carriesNoPermanentNote_onlyTheLabelAndTheRefusal() throws {
        let body = try signupViewCode()

        XCTAssertTrue(body.contains("FieldBlockAccessibility(label: label, applies: labelsContent)"),
                      "le CHAMP porte son nom : VoiceOver l'énonce")
        XCTAssertTrue(body.contains("content.accessibilityLabel(label)"))
        XCTAssertFalse(body.contains("AuthInfoHintButton"), "aucun (i) dans l'inscription")
        XCTAssertFalse(body.contains("AuthInfoHintText"))
        let callSites = body.components(separatedBy: "fieldBlock(").dropFirst()
            .map { $0.components(separatedBy: ") {").first ?? "" }
        XCTAssertGreaterThanOrEqual(callSites.count, 2, "le balayage ne voit plus les champs — il serait vert par omission")
        XCTAssertFalse(callSites.contains { $0.contains("note:") }, "aucun champ ne pose de note permanente sous lui")
        XCTAssertTrue(body.contains("errorRow(for: field)"), "le refus d'un champ reste dit sous lui")
    }

    /// Le composant (i) partagé vit encore dans MeeshyUI (le mot de passe oublié
    /// le monte) : ses trois pièces d'accessibilité restent gardées.
    func test_infoHint_keepsItsThreeAccessibilityPieces() throws {
        let hint = try code(Self.infoHint)
        XCTAssertTrue(hint.contains("accessibilityValue(hint.text)"),
                      "le BOUTON porte la note — « en savoir plus » seul n'apprend rien")
        XCTAssertTrue(hint.contains("meeshyTapTarget()"),
                      "le (i) est un glyphe : sans cadre déclaré, sa cible EST son dessin")
        XCTAssertTrue(hint.contains("accessibilityLabel(hint.buttonLabel)"),
                      "trois (i) sur un écran ne se distinguent que par ce qu'ils ANNONCENT")
    }

    // MARK: - Le mot de passe dit sa conséquence, à la demande (#7897)

    /// Un compte peut naître sans mot de passe (#6424) : sa seule porte est
    /// alors le lien reçu par e-mail. Directive porteur 2026-09-25 : le dire
    /// « discrètement, moderne mais visible, à partir d'une ligne « Pourquoi
    /// mettre un mot de passe maintenant ? » qui se déplie ». Le libellé ne
    /// se dit plus « facultatif » (#6582, comme le web) : le bouton actif
    /// sans lui le prouve.
    ///
    /// **Retourné par #23998** : la conséquence se lit dans le contrat, plus
    /// sous le champ. Le champ reste un choix (jamais dit « facultatif »),
    /// rangé dans l'éditeur d'identité que la puce ouvre.
    func test_passwordField_carriesNoPermanentNote_andLivesInTheIdentityEditor() throws {
        let body = try signupViewCode()
        let password = try fieldBody("passwordField", in: body)

        XCTAssertFalse(password.lowercased().contains("facultatif"))
        XCTAssertFalse(body.contains("auth.signup.password.why"), "ni question à déplier, ni phrase sous le champ")
        XCTAssertFalse(body.contains("passwordWhyDetail"))
        XCTAssertFalse(password.contains("isPasswordWhyExpanded"), "plus de question à déplier")
        let editor = try fieldBody("identityEditor", in: body)
        XCTAssertTrue(editor.contains("passwordField"), "le mot de passe se saisit dans l'éditeur d'identité")
        XCTAssertTrue(editor.contains("derivedIdentityBlock"), "avec le nom affiché et le pseudo")
    }

    // MARK: - Le nom affiché aussi : facultatif, et sa conséquence dite

    /// TROISIÈME cas de la même règle, et il a manqué un cycle (#6441).
    ///
    /// #6424 a ouvert l'inscription par adresse seule et n'a relâché que le mot
    /// de passe : le nom affiché restait EXIGÉ par `canSubmit`, sans mention,
    /// en tête d'écran. L'écran promettait une chose et en refusait une autre —
    /// un défaut qu'aucune garde ne voyait, parce que la garde du mot de passe
    /// ne parle que du mot de passe.
    ///
    /// Comme lui, il est un CHOIX : vide, la passerelle dérive le nom de
    /// l'adresse. Donc les deux mêmes exigences, et la seconde compte plus —
    /// « facultatif » sans sa conséquence est une case qu'on saute.
    /// LE CHAMP A DISPARU, la règle non (#6479).
    ///
    /// #6441 exigeait que le nom affiché se dise « facultatif » et dise sa
    /// conséquence. La refonte va plus loin : il n'y a plus de champ « nom
    /// affiché » à annoncer — l'écran MONTRE le nom dérivé, et n'ouvre la
    /// saisie que si on la demande. Une promesse RENDUE vaut mieux qu'une
    /// promesse ANNONCÉE.
    ///
    /// #7897 va plus loin (retour porteur 2026-09-25 : « si on peut modifier
    /// le display name [et] le pseudo directement sans action supplémentaire
    /// c'est ok ») : deux SAISIES déjà remplies, sans bouton « Modifier ».
    func test_derivedIdentity_showsWhatWillBeCreated_asDirectInputs() throws {
        let body = try signupViewCode()
        let bloc = try fieldBody("derivedIdentityBlock", in: body)

        XCTAssertTrue(bloc.contains("effectiveUsername"), "le PSEUDO qui partira, déjà rempli")
        XCTAssertTrue(bloc.contains("effectiveDisplayName"), "le NOM AFFICHÉ qui partira, déjà rempli")
        XCTAssertTrue(bloc.contains("usernameSuggestions"),
                      "les pseudos libres d'un refus doivent atteindre un pixel, sinon le refus est un mur")
    }

    /// Aucun geste intermédiaire : ni état « en édition », ni bouton crayon,
    /// ni prénom / nom (ils se changent depuis l'espace de compte).
    ///
    /// **#23998** : au repos, l'identité est une PUCE (`@pseudo`) ; la toucher
    /// ouvre l'éditeur sur place. Ce n'est pas le retour du crayon : il n'y a
    /// toujours ni état « en édition » par champ, ni prénom / nom.
    func test_derivedIdentity_hasNoEditButton_andNoCivilNames() throws {
        let body = try signupViewCode()
        XCTAssertFalse(body.contains("isEditingIdentity"), "plus de bloc replié derrière « Modifier »")
        let bloc = try fieldBody("derivedIdentityBlock", in: body)
        XCTAssertFalse(bloc.contains("\"pencil\""), "plus de bouton crayon")
        XCTAssertFalse(bloc.contains("firstName"), "le prénom n'est pas saisi à l'inscription")
    }

    /// Au repos : deux puces et rien d'autre (#23998). La puce d'identité dit le
    /// pseudo qui partira et ouvre l'éditeur ; un refus (pseudo pris, nom ou mot
    /// de passe invalide) l'ouvre de lui-même, sinon le refus serait caché.
    func test_identityChip_opensTheEditor_andARefusalOpensItByItself() throws {
        let body = try signupViewCode()
        let chip = try fieldBody("identityChip", in: body)
        XCTAssertTrue(chip.contains("Text(verbatim: identityChipTitle)"), "la puce dit le PSEUDO qui partira")
        XCTAssertTrue(body.contains("let pseudo = viewModel.form.effectiveUsername"), "celui que l'envoi portera")
        XCTAssertTrue(chip.contains("isIdentityEditorOpen.toggle()"), "la toucher ouvre et referme l'éditeur")
        XCTAssertTrue(chip.contains("minHeight: MeeshyControlSize.tapTarget"), "cible de 44 pt")
        XCTAssertTrue(chip.contains(".accessibilityLabel("), "VoiceOver la nomme")
        XCTAssertTrue(chip.contains("auth.signup.identity.chip.hint"), "et dit ce que le toucher ouvre")
        XCTAssertTrue(body.contains("isIdentityEditorOpen || viewModel.identityNeedsAttention"),
                      "un refus d'identité ouvre l'éditeur sans geste")
        XCTAssertFalse(body.contains("validateNowButton"), "« Valider mon compte maintenant » a quitté l'écran")
        XCTAssertFalse(body.contains("auth.signup.card.validateNow"))
    }

    /// Le mot de passe paraît quand l'identité est DÉFINIE, avec sa conséquence
    /// lisible au repos (#7897, #17671).
    /// **Retourné par #23998** : le mot de passe ne paraît plus tout seul quand
    /// l'identité est définie ; il vit dans l'éditeur, qui ne se montre que si
    /// on l'ouvre ou si un refus l'exige. Plus d'état de révélation à part.
    func test_passwordField_showsWithTheIdentityEditor_notByItself() throws {
        let body = try signupViewCode()
        XCTAssertFalse(body.contains("isPasswordRevealed"), "plus de révélation séparée du mot de passe")
        XCTAssertTrue(body.contains("if showsIdentityEditor"), "l'éditeur ne se monte que demandé ou exigé")
    }

    /// L'AVERTISSEMENT DE VALIDATION passe derrière un (i) (#6626).
    ///
    /// #6479 le posait en clair — « une condition du compte, pas un détail
    /// qu'on consulte ». La directive porteur du 2026-09-15 tranche l'inverse :
    /// « moins de détails sur la page d'enregistrement, des (i) pour informer
    /// sur le mode de fonctionnement ». La condition n'est pas perdue pour
    /// autant : le champ la porte en `accessibilityHint`, et le (i) la déplie.
    ///
    /// Ce qui ne doit pas se perdre, c'est son TEXTE — d'où la seconde moitié :
    /// le (i) du champ e-mail déplie toujours la note de validation.
    ///
    /// **Retourné par #23998** : ni note ni (i). Le champ e-mail ne porte que
    /// son nom et son refus ; « adresse déjà prise » garde son bloc.
    func test_emailField_carriesNoNotice_theTakenAddressBlockStays() throws {
        let body = try signupViewCode()
        let email = try fieldBody("emailField", in: body)
        XCTAssertFalse(email.contains("note:"), "le champ e-mail ne pose plus de phrase sous lui")
        XCTAssertFalse(body.contains("emailNote"))
        XCTAssertFalse(body.contains("auth.signup.email.verificationNotice"))
        XCTAssertFalse(body.contains("auth.signup.email.hintLabel"), "la question « Pourquoi un lien » reste retirée")
        XCTAssertTrue(body.contains("emailTakenActions"), "« Est-ce vous ? » reste proposé sous une adresse déjà prise")
    }

    /// Les `defaultValue:` du fichier — la copie que l'utilisateur lit.
    private static func copyLiterals(in code: String) -> [String] {
        var literals: [String] = []
        var rest = Substring(code)
        while let start = rest.range(of: "defaultValue: \"") {
            rest = rest[start.upperBound...]
            guard let end = rest.firstIndex(of: "\"") else { break }
            literals.append(String(rest[..<end]))
            rest = rest[end...]
        }
        return literals
    }
}
