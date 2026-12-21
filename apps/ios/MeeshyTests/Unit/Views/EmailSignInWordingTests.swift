import XCTest

/// **Se connecter et s'inscrire se lisent en une ligne : « par e-mail », la
/// mécanique derrière un (i)** (#6626, directive porteur 2026-09-15).
///
/// « L'utilisateur a besoin de savoir qu'il va se connecter par e-mail et non
/// de savoir que c'est magic-mail… Garder la baguette magique mais être clair
/// et simple. »
///
/// Le mot « magique » ne décrit pas ce que la personne fait : elle tape son
/// adresse et ouvre un e-mail. Il décrit une TECHNIQUE, et la technique n'a rien
/// à faire dans un libellé. Ce qui explique le fonctionnement reste disponible,
/// mais REPLIÉ derrière le même (i) que les notes de l'inscription.
///
/// Le vocabulaire est IMPOSÉ et identique sur les trois clients : le web et
/// Android portent les mêmes phrases. Le témoin l'épingle en `fr` et en `en`
/// pour que la dérive d'un client se voie sans avoir à ouvrir les deux autres.
final class EmailSignInWordingTests: XCTestCase {

    private static let iosRoot = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()   // Views
        .deletingLastPathComponent()   // Unit
        .deletingLastPathComponent()   // MeeshyTests
        .deletingLastPathComponent()   // apps/ios

    private static let loginView = "Meeshy/Features/Auth/Views/LoginView.swift"
    private static let magicLinkView = "Meeshy/Features/Auth/Views/MagicLinkView.swift"
    private static let signupView = "Meeshy/Features/Auth/Signup/SignupView.swift"
    /// Descendu dans MeeshyUI au #6644 : « Mot de passe oublié », qui vit dans le
    /// SDK, monte le même (i) — et le SDK ne peut pas importer l'app.
    private static let infoHint = "../../packages/MeeshySDK/Sources/MeeshyUI/Auth/Components/AuthInfoHint.swift"
    private static let catalogPath = "Meeshy/Localizable.xcstrings"

    private static let shippedLocales: Set<String> = ["ar", "de", "en", "es", "fr", "it", "pt-BR"]

    private func source(_ relativePath: String) throws -> String {
        try String(contentsOf: Self.iosRoot.appendingPathComponent(relativePath), encoding: .utf8)
    }

    /// Source privée de ses lignes de commentaire : un doc-comment qui cite
    /// « lien magique » pour dire pourquoi il a disparu ne doit pas faire rougir
    /// la garde qui l'interdit dans ce que l'utilisateur LIT.
    private func code(_ relativePath: String) throws -> String {
        try source(relativePath)
            .split(separator: "\n", omittingEmptySubsequences: false)
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .joined(separator: "\n")
    }

    /// `clé → langue → valeur` pour les entrées à `stringUnit` plat.
    private func catalog() throws -> [String: [String: String]] {
        let data = try Data(contentsOf: Self.iosRoot.appendingPathComponent(Self.catalogPath))
        let root = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        let strings = try XCTUnwrap(root["strings"] as? [String: [String: Any]])
        return strings.mapValues { entry in
            let localizations = entry["localizations"] as? [String: [String: Any]] ?? [:]
            return localizations.compactMapValues { unit in
                (unit["stringUnit"] as? [String: Any])?["value"] as? String
            }
        }
    }

    private func matches(of pattern: String, in text: String) -> [String] {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
        let range = NSRange(text.startIndex..., in: text)
        return regex.matches(in: text, range: range).compactMap { match in
            Range(match.range(at: 1), in: text).map { String(text[$0]) }
        }
    }

    private func authKeys(in code: String) -> Set<String> {
        Set(matches(of: #"localized:\s*"(auth\.[A-Za-z0-9_.]+)""#, in: code))
    }

    private func defaultValues(in code: String) -> [String] {
        matches(of: #"defaultValue:\s*"((?:[^"\\]|\\.)*)""#, in: code)
    }

    private func occurrences(of needle: String, in haystack: String) -> Int {
        haystack.components(separatedBy: needle).count - 1
    }

    /// Le mot, dans les formes que le catalogue a réellement portées : « lien
    /// magique », « Magic Link », « enlace mágico », « link magico »,
    /// « الرابط السحري ».
    static func saysMagic(_ text: String) -> Bool {
        text.range(of: #"m[aá]gi[cq]|سحر"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    // MARK: - Le détecteur voit ce qu'il doit voir

    /// Sans ce témoin, un détecteur trop étroit rendrait la garde verte par
    /// omission — et « immagine » (italien) doit rester hors de sa portée.
    func test_magicDetector_recognizesEveryShippedFormAndNothingElse() {
        for form in ["Renvoyer le lien magique", "Magic Link senden", "Enviar el enlace mágico",
                     "Invia il link magico", "Send the magic link", "إرسال الرابط السحري"] {
            XCTAssertTrue(Self.saysMagic(form), "« \(form) » doit être reconnu")
        }
        for innocent in ["Immagine condivisa", "Imagine", "Se connecter par e-mail"] {
            XCTAssertFalse(Self.saysMagic(innocent), "« \(innocent) » n'est pas le mot visé")
        }
    }

    // MARK: - Aucun libellé visible ne dit « magique »

    /// Toutes les clés `auth.*` que les trois écrans RENDENT, dans les sept
    /// langues, plus les `defaultValue:` que le compilateur embarque.
    func test_authScreens_noVisibleLabelSaysMagic() throws {
        let catalog = try catalog()
        var offenders: [String] = []
        var scannedKeys = 0

        for path in [Self.loginView, Self.magicLinkView, Self.signupView] {
            let body = try code(path)
            let keys = authKeys(in: body)
            scannedKeys += keys.count
            for key in keys.sorted() {
                for (lang, value) in (catalog[key] ?? [:]).sorted(by: { $0.key < $1.key })
                where Self.saysMagic(value) {
                    offenders.append("\(key) [\(lang)] « \(value) »")
                }
            }
            for literal in defaultValues(in: body) where Self.saysMagic(literal) {
                offenders.append("\(path) defaultValue « \(literal) »")
            }
        }

        XCTAssertGreaterThan(scannedKeys, 30, "le balayage ne voit plus les écrans — il serait vert par omission")
        XCTAssertTrue(
            offenders.isEmpty,
            "L'utilisateur se connecte PAR E-MAIL ; la technique ne se nomme pas dans un libellé (#6626) :\n"
            + offenders.joined(separator: "\n")
        )
    }

    // MARK: - Le vocabulaire imposé, identique sur les trois clients

    private static let imposedVocabulary: [(key: String, fr: String, en: String)] = [
        ("auth.login.passwordless", "Se connecter par e-mail", "Sign in with email"),
        ("auth.magiclink.title", "Connexion par e-mail", "Email sign-in"),
        ("auth.magiclink.email.subtitle",
         "Pas de mot de passe : nous envoyons un lien par e-mail.",
         "No password: we email you a link."),
        ("auth.magiclink.send", "Recevoir le lien", "Get the link"),
        ("auth.magiclink.resendLabel", "Renvoyer le lien", "Resend the link"),
        ("auth.magiclink.sent.title", "E-mail envoyé", "Email sent"),
        ("auth.magiclink.sent.subtitle", "Ouvrez le lien reçu à", "Open the link sent to"),
    ]

    func test_imposedVocabulary_isServedInFrenchAndEnglish_andShippedInEveryLocale() throws {
        let catalog = try catalog()
        for entry in Self.imposedVocabulary {
            let values = catalog[entry.key] ?? [:]
            XCTAssertEqual(values["fr"], entry.fr, "\(entry.key) [fr]")
            XCTAssertEqual(values["en"], entry.en, "\(entry.key) [en]")
            XCTAssertEqual(Set(values.keys), Self.shippedLocales,
                           "\(entry.key) doit être traduite dans les sept langues livrées")
        }
    }

    /// La clé retirée de l'écran quitte aussi le catalogue : une entrée que
    /// rien ne rend est une traduction à tenir pour personne.
    func test_redundantInstructionsLine_isGoneFromScreenAndCatalog() throws {
        XCTAssertFalse(try code(Self.magicLinkView).contains("auth.magiclink.instructions"),
                       "« Ouvrez votre email et cliquez sur le lien » répétait le sous-titre")
        XCTAssertNil(try catalog()["auth.magiclink.instructions"])
    }

    // MARK: - La connexion par e-mail n'a plus d'entrée : une adresse sans mot de passe la demande (#23997)

    /// Un écran, un bouton : « Me connecter » décide de la porte (`LoginDoor`).
    /// Le lien « Se connecter par e-mail » quitte le repos, et l'écran du code
    /// s'ouvre DÉJÀ envoyé — il ne redemande pas l'adresse qu'on vient d'écrire.
    func test_loginEntry_hasNoSeparateEmailLink_continueOpensTheCodeAlreadySent() throws {
        let body = try code(Self.loginView)

        XCTAssertFalse(body.contains("showMagicLink"), "plus d'entrée séparée vers la connexion par e-mail")
        XCTAssertFalse(body.contains("auth.login.passwordless"), "le lien quitte le repos")
        XCTAssertTrue(body.contains("LoginDoor.resolve(identifier: username, password: password)"),
                      "la porte est décidée par la loi pure, la même sur les trois clients")
        XCTAssertTrue(body.contains("linkRequester.requestEmailCode(email:"),
                      "une adresse sans mot de passe demande le code et le lien")
        XCTAssertTrue(body.contains("alreadySent: sent"), "l'écran du code s'ouvre sur l'envoi déjà fait")
        XCTAssertTrue(try code(Self.magicLinkView).contains("\"wand.and.stars\""),
                      "la baguette reste le signe de la connexion par e-mail, sur son écran")
    }

    /// « Mot de passe oublié ? » ne se propose qu'APRÈS un refus du mot de passe.
    func test_loginForgotPassword_showsOnlyAfterAPasswordRefusal() throws {
        let body = try code(Self.loginView)
        let gate = try XCTUnwrap(body.range(of: "if passwordWasRefused {"), "le lien n'est plus conditionné au refus")
        let link = try XCTUnwrap(body.range(of: "auth.login.forgot_password", range: gate.upperBound..<body.endIndex))
        XCTAssertLessThan(body.distance(from: gate.upperBound, to: link.lowerBound), 900,
                          "le lien vit dans la branche du refus")
        XCTAssertTrue(body.contains("passwordWasRefused = true"))
    }

    /// Le code à deux facteurs se propose depuis le clavier (SMS, trousseau).
    func test_loginTwoFactorField_offersTheOneTimeCode() throws {
        XCTAssertTrue(try code(Self.loginView).contains(".textContentType(.oneTimeCode)"))
    }

    // MARK: - La phrase propre à Meeshy se lit au repos (épure #17671, règle 7)

    /// « Rien reçu ? » n'est plus un (i) : la ligne des spams se lit sans être
    /// cherchée, sous l'annonce de l'envoi (#16937, `EmailSpamFolderHintTests`).
    /// Et « Comment ça marche » n'est plus un (i) non plus : la connexion par
    /// lien est propre à Meeshy, sa phrase d'orientation se lit sans cliquer.
    func test_magicLinkView_saysHowItWorksAtRest_notBehindAnInfoHint() throws {
        let body = try code(Self.magicLinkView)

        XCTAssertEqual(occurrences(of: "AuthInfoHintButton(", in: body), 0)
        XCTAssertEqual(occurrences(of: "AuthInfoHintText(", in: body), 0)
        XCTAssertTrue(body.contains("auth.magiclink.email.subtitle"))
        XCTAssertTrue(body.contains("EmailSpamFolderHint()"))
        XCTAssertTrue(body.contains("\"wand.and.stars\""), "le héros de l'écran reste la baguette")
    }

    // MARK: - Le (i) partagé vit dans MeeshyUI, l'inscription ne le monte plus

    func test_infoHint_isOneSharedComponent_theSignupDoesNotMountAnymore() throws {
        let hint = try code(Self.infoHint)
        XCTAssertTrue(hint.contains("\"info.circle\""))
        XCTAssertFalse(hint.contains("HapticFeedback."), "déplier un (i) ne vibre pas : le texte qui paraît est le retour")
        XCTAssertTrue(hint.contains("meeshyTapTarget()"), "le (i) est un glyphe : sa cible ne peut pas être son dessin")
        XCTAssertTrue(hint.contains("accessibilityLabel(hint.buttonLabel)"),
                      "plusieurs (i) sur un écran ne se distinguent que par ce qu'ils annoncent")
        XCTAssertTrue(hint.contains("accessibilityValue(hint.text)"))

        let body = try code(Self.signupView)
        XCTAssertFalse(body.contains("AuthInfoHintButton("), "l'inscription dit sa phrase au repos (#17671)")
        XCTAssertFalse(body.contains("Image(systemName: \"info.circle\")"),
                       "un (i) recopié sur place est une jumelle qui divergera")
    }
}
