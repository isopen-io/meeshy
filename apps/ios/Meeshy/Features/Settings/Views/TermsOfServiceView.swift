import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

struct TermsOfServiceView: View {
    @Environment(\.dismiss) private var dismiss
    private var theme: ThemeManager { ThemeManager.shared }

    @State private var selectedLanguage: String

    private let accentColor = MeeshyColors.brandPrimaryHex

    private static let supportedLanguages: Set<String> = ["fr", "en"]

    @MainActor
    init() {
        // Défaut de COMPOSITION (langue proposée, repli « fr ») — pas une lecture (#11875).
        let preferred = AuthManager.shared.currentUser?.preferredContentLanguages ?? []
        let deviceLocale = Locale.current.language.languageCode?.identifier
        _selectedLanguage = State(initialValue: InitialLanguageChoice.resolve(
            preferred: preferred, deviceLocale: deviceLocale, supported: Self.supportedLanguages, fallback: "fr"
        ))
    }

    /// Les sections par langue. La section « Services tiers intégrés » porte, une fois pour toutes, ce que
    /// l'app ne répète pas au moment de l'usage : ce qu'un service tiers comme KLIPY reçoit (#23190).
    /// La section « Inscription et connexion » porte de même ce que les écrans d'inscription et de connexion
    /// ne disent plus : le numéro, la preuve de l'adresse, le mot de passe facultatif, la session gardée (#24003).
    static let sections: [String: [(title: String, content: String)]] = [
        "fr": [
            ("Acceptation des conditions",
             "En utilisant Meeshy, vous acceptez ces conditions d'utilisation. Si vous n'acceptez pas ces conditions, veuillez ne pas utiliser notre service."),
            ("Inscription et connexion",
             "À l'inscription, nous vous demandons votre numéro de téléphone : il sert à vous connecter, à permettre aux personnes qui ont déjà votre numéro de vous retrouver sur Meeshy, et à récupérer votre compte. Votre adresse e-mail doit être prouvée par le code ou le lien que nous vous envoyons. Tant qu'elle ne l'est pas, votre compte fonctionne normalement pendant 7 jours ; Meeshy vous invite ensuite à la confirmer, et au bout de 28 jours la connexion exige le code. Un compte qui porte un numéro de téléphone n'est jamais bloqué. Le mot de passe est facultatif : sans lui, vous vous connectez par un code ou un lien reçu par e-mail. Si vous saisissez, à la connexion, une adresse e-mail qui n'a pas encore de compte, un compte est créé pour cette adresse, qui reçoit le code et le lien. Créer un compte, par l'inscription ou de cette façon, vaut acceptation des présentes conditions. Votre session reste ouverte sur l'appareil tant que vous vous en servez. Elle se ferme d'elle-même après une longue période sans utilisation : 365 jours dans l'application, 30 à 365 jours dans un navigateur selon que vous y restez connecté ou non. Vous pouvez voir vos sessions et les fermer dans vos réglages de sécurité. Un compte garde au plus 10 sessions à la fois, et un appareil jusqu'à 7 comptes connectés."),
            ("Licence d'utilisation",
             "Nous vous accordons une licence limitee, non exclusive et revocable pour utiliser Meeshy conformement a ces conditions. Vous ne pouvez pas copier, modifier ou distribuer l'application."),
            ("Conduite de l'utilisateur",
             "Vous vous engagez a ne pas utiliser Meeshy pour envoyer du spam, du contenu illegal, harcelant ou portant atteinte aux droits d'autrui. Tout abus sera sanctionne par la suspension ou la fermeture de votre compte."),
            ("Contenu",
             "Vous conservez la propriete de votre contenu. En utilisant Meeshy, vous nous accordez une licence limitee pour transmettre et stocker votre contenu afin de fournir nos services. En contrepartie, nous nous engageons a crediter l'auteur de tout contenu publie, y compris lorsqu'il est transfere ou republie, partout ou son origine peut etre tracee. Cet engagement est de moyens : la mention peut etre absente ou incomplete si nos systemes ne conservent pas ce lien, ou si les reglages de confidentialite des personnes concernees, y compris ceux de l'auteur, s'y opposent."),
            ("Services tiers intégrés",
             "Certaines fonctionnalités affichent un contenu que votre appareil va chercher directement chez un service tiers, qui reçoit alors l'adresse IP de votre appareil et la requête faite, et applique ses propres conditions. C'est le cas des GIF et des stickers animés de KLIPY : quand vous en cherchez, en envoyez ou en affichez un, KLIPY reçoit votre adresse IP, votre recherche, le média demandé et un identifiant tiré au hasard qui ne permet pas de vous identifier, y compris dans une conversation chiffrée de bout en bout, où vos messages restent chiffrés. Cette information vaut pour chaque utilisation : l'application ne la répète pas au moment de l'usage."),
            ("Resiliation du compte",
             "Vous pouvez supprimer votre compte a tout moment. Nous nous reservons le droit de suspendre ou fermer les comptes qui violent ces conditions."),
            ("Avertissement",
             "Meeshy est fourni tel quel, sans garantie expresse ou implicite. Nous ne garantissons pas un fonctionnement ininterrompu ou sans erreur du service."),
            ("Limitation de responsabilite",
             "Dans la mesure permise par la loi, Meeshy ne sera pas responsable des dommages indirects, accessoires ou consecutifs lies a l'utilisation de notre service."),
            ("Modifications des conditions",
             "Nous pouvons modifier ces conditions a tout moment. Les modifications prendront effet des leur publication dans l'application. L'utilisation continue constitue votre acceptation."),
            ("Contact",
             "Pour toute question concernant ces conditions, contactez-nous a legal@meeshy.me")
        ],
        "en": [
            ("Acceptance of Terms",
             "By using Meeshy, you agree to these terms of service. If you do not accept these terms, please do not use our service."),
            ("Sign-up and Sign-in",
             "When you sign up, we ask for your phone number: it is used to sign you in, to let people who already have your number find you on Meeshy, and to recover your account. Your email address must be proven with the code or the link we send you. Until it is, your account works normally for 7 days; Meeshy then invites you to confirm it, and after 28 days signing in requires the code. An account that has a phone number is never blocked. A password is optional: without one, you sign in with a code or a link received by email. If you enter, on the sign-in screen, an email address that has no account yet, an account is created for that address, which receives the code and the link. Creating an account, through sign-up or in this way, means you accept these terms. Your session stays open on the device as long as you use it. It closes by itself after a long period without use: 365 days in the app, 30 to 365 days in a browser depending on whether you stay signed in there. You can see your sessions and close them in your security settings. An account keeps at most 10 sessions at a time, and a device keeps up to 7 accounts signed in."),
            ("License to Use",
             "We grant you a limited, non-exclusive, revocable license to use Meeshy in accordance with these terms. You may not copy, modify, or distribute the application."),
            ("User Conduct",
             "You agree not to use Meeshy to send spam, illegal content, harassment, or content that infringes on others' rights. Any abuse will result in account suspension or termination."),
            ("Content",
             "You retain ownership of your content. By using Meeshy, you grant us a limited license to transmit and store your content to provide our services. In return, we undertake to credit the author of any published content, including content that is forwarded or reshared, wherever its origin can be traced. This is a best-efforts commitment: the credit may be missing or incomplete where our systems do not retain that link, or where the privacy settings of the people concerned, including the author's, prevent it."),
            ("Integrated Third-Party Services",
             "Some features display content that your device fetches directly from a third-party service, which then receives your device's IP address and the request made, and applies its own terms. This is the case for KLIPY GIFs and animated stickers: when you search for, send or display one, KLIPY receives your IP address, your search, the requested media and a random identifier that cannot identify you, including in an end-to-end encrypted conversation, where your messages stay encrypted. This information applies to every use: the app does not repeat it at the moment of use."),
            ("Account Termination",
             "You may delete your account at any time. We reserve the right to suspend or terminate accounts that violate these terms."),
            ("Disclaimer",
             "Meeshy is provided as-is, without express or implied warranty. We do not guarantee uninterrupted or error-free operation of the service."),
            ("Limitation of Liability",
             "To the extent permitted by law, Meeshy shall not be liable for indirect, incidental, or consequential damages arising from the use of our service."),
            ("Changes to Terms",
             "We may modify these terms at any time. Changes take effect upon publication in the application. Continued use constitutes your acceptance."),
            ("Contact",
             "For any questions about these terms, contact us at legal@meeshy.me")
        ]
    ]

    var body: some View {
        ZStack {
            theme.backgroundGradient.ignoresSafeArea()

            CollapsibleHeaderPage(
                title: String(localized: "legal.terms.title", defaultValue: "Conditions d'utilisation", bundle: .main),
                onBack: { dismiss() },
                titleColor: theme.textPrimary,
                backArrowColor: Color(hex: accentColor),
                backgroundColor: theme.backgroundPrimary,
                content: { pageContent }
            )
        }
    }

    // MARK: - Content

    private var pageContent: some View {
        VStack(spacing: MeeshySpacing.lg) {
            languagePicker

            lastUpdated

            if let currentSections = Self.sections[selectedLanguage] {
                ForEach(Array(currentSections.enumerated()), id: \.offset) { index, section in
                    termsSection(number: index + 1, title: section.title, content: section.content)
                }
            }

            Spacer().frame(height: 40)
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.sm)
    }

    // MARK: - Language Picker

    private var languagePicker: some View {
        Picker(String(localized: "legal.terms.language", defaultValue: "Langue", bundle: .main), selection: $selectedLanguage) {
            Text(String(localized: "legal.terms.language.fr", defaultValue: "Français", bundle: .main)).tag("fr")
            Text(String(localized: "legal.terms.language.en", defaultValue: "Anglais", bundle: .main)).tag("en")
        }
        .pickerStyle(.segmented)
        .accessibilityLabel(String(localized: "legal.terms.a11y.languagePicker", defaultValue: "Langue du document", bundle: .main))
    }

    // MARK: - Last Updated

    private var lastUpdated: some View {
        Text(selectedLanguage == "fr" ? String(localized: "legal.terms.lastUpdated.fr", defaultValue: "Dernière mise à jour : 15 décembre 2026", bundle: .main) : String(localized: "legal.terms.lastUpdated.en", defaultValue: "Dernière mise à jour : 15 décembre 2026", bundle: .main))
            .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .medium))
            .foregroundStyle(theme.textMuted)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.leading, MeeshySpacing.xs)
    }

    // MARK: - Terms Section

    private func termsSection(number: Int, title: String, content: String) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.smPlus) {
            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: "\(number).circle.fill")
                    .font(MeeshyFont.relative(MeeshyIconSize.lg, weight: .semibold))
                    .foregroundStyle(Color(hex: accentColor))

                Text(title)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .bold))
                    .foregroundStyle(theme.textPrimary)
            }

            Text(content)
                .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .regular))
                .foregroundStyle(theme.textSecondary)
                .lineSpacing(4)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(MeeshySpacing.mdPlus)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                .fill(theme.surfaceGradient(tint: accentColor))
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                        .stroke(theme.border(tint: accentColor), lineWidth: 1)
                )
        )
        .accessibilityElement(children: .combine)
    }
}
