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
    /// La section « Position partagée avec vos amis » dit ce que garde l'appareil d'un ami après un partage (#24976).
    /// La section « Cercle de Sang » dit que le mode fantôme n'y retient aucune trace (#25220).
    /// La section « My Kernel », au mot près sur les trois plateformes, dit ce que la feuille « Ajouter au Kernel » ne répète plus (#26100).
    /// La section « Vocaux et voix » dit ce qu'accepte une personne qui transmet un audio (#26309).
    /// La section « Appels » dit où vit la transcription d'un appel et ce que change le masquage de l'adresse IP (#26346).
    static let sections: [String: [(title: String, content: String)]] = [
        "fr": [
            ("Acceptation des conditions",
             "En utilisant Meeshy, vous acceptez ces conditions d'utilisation. Si vous n'acceptez pas ces conditions, veuillez ne pas utiliser notre service."),
            ("Inscription et connexion",
             "À l'inscription, nous vous demandons votre numéro de téléphone : il sert à vous connecter, à permettre aux personnes qui ont déjà votre numéro de vous retrouver sur Meeshy, et à récupérer votre compte. Votre adresse e-mail doit être prouvée par le code ou le lien que nous vous envoyons. Tant qu'elle ne l'est pas, votre compte fonctionne normalement pendant 7 jours ; Meeshy vous invite ensuite à la confirmer, et au bout de 28 jours la connexion exige le code. Un compte qui porte un numéro de téléphone n'est jamais bloqué. Le mot de passe est facultatif : sans lui, vous vous connectez par un code ou un lien reçu par e-mail. Si vous saisissez, à la connexion, une adresse e-mail qui n'a pas encore de compte, un compte est créé pour cette adresse, qui reçoit le code et le lien. Créer un compte, par l'inscription ou de cette façon, vaut acceptation des présentes conditions. Votre session reste ouverte sur l'appareil tant que vous vous en servez. Elle se ferme d'elle-même après une longue période sans utilisation : 365 jours dans l'application, 30 à 365 jours dans un navigateur selon que vous y restez connecté ou non. Vous pouvez voir vos sessions et les fermer dans vos réglages de sécurité. Un compte garde au plus 10 sessions à la fois, et un appareil jusqu'à 7 comptes connectés."),
            ("Mineurs",
             "Meeshy est réservé aux personnes de 13 ans et plus. De 13 à 17 ans, vous utilisez Meeshy avec l'accord de l'un de vos parents ou de votre représentant légal. Meeshy ne contrôle pas l'âge à l'inscription : en créant un compte, vous déclarez avoir au moins 13 ans et, si vous êtes mineur, avoir cet accord. Déclarer votre date de naissance est facultatif ; si vous la déclarez, Meeshy Global reste en lecture seule jusqu'à vos 18 ans. N'envoyez pas de contenu intime, ne donnez pas d'informations personnelles à une personne rencontrée en ligne et n'acceptez en contact que des personnes que vous connaissez. Si quelqu'un vous met mal à l'aise, bloquez-le et signalez-le depuis l'application, ou écrivez à safety@meeshy.me. Vos données sont traitées comme celles de tous les utilisateurs : Meeshy ne les vend pas et ne s'en sert pas pour de la publicité. Un parent ou un représentant légal peut demander la fermeture du compte d'un mineur en écrivant à privacy@meeshy.me. Les règles complètes sont sur meeshy.me/minors."),
            ("Licence d'utilisation",
             "Nous vous accordons une licence limitee, non exclusive et revocable pour utiliser Meeshy conformement a ces conditions. Vous ne pouvez pas copier, modifier ou distribuer l'application."),
            ("Conduite de l'utilisateur",
             "Vous vous engagez a ne pas utiliser Meeshy pour envoyer du spam, du contenu illegal, harcelant ou portant atteinte aux droits d'autrui. Tout abus sera sanctionne par la suspension ou la fermeture de votre compte."),
            ("Contenu",
             "Vous conservez la propriete de votre contenu. En utilisant Meeshy, vous nous accordez une licence limitee pour transmettre et stocker votre contenu afin de fournir nos services. En contrepartie, nous nous engageons a crediter l'auteur de tout contenu publie, y compris lorsqu'il est transfere ou republie, partout ou son origine peut etre tracee. Cet engagement est de moyens : la mention peut etre absente ou incomplete si nos systemes ne conservent pas ce lien, ou si les reglages de confidentialite des personnes concernees, y compris ceux de l'auteur, s'y opposent."),
            ("Position partagée avec vos amis",
             "Quand vous arrêtez de partager votre position en direct avec un ami, il garde sur sa carte la dernière position qu'il a reçue de vous, à la précision que vous lui aviez donnée : sur son appareil seulement, pendant la durée de son cache local, soit 7 jours. Meeshy ne la garde pas sur ses serveurs. Rien n'est gardé si vous retirez la personne du partage. Cette position est effacée de sa carte si vous passez en mode fantôme, si vous la bloquez, si vous n'êtes plus amis ou si vous la faites descendre de cercle, de Proche à Ami par exemple ; elle ne revient qu'avec un nouveau partage, même après la fin du mode fantôme."),
            ("Cercle de Sang",
             "Le Sang est le cercle le plus proche de Meeshy. Vous y entrez à deux, par un accord que chacun donne. Entrer dans un cercle de Sang implique d'accepter toute ouverture et tout partage avec les personnes de ce cercle. Les paragraphes ci-dessous disent ce que cela change, et chaque partage que Meeshy ajoute au Sang est nommé dans ces conditions avant de s'appliquer.\n\nLe mode fantôme ne retient aucune de vos traces dans votre cercle de Sang. Même si vous les avez coupées, une personne de votre Sang reçoit vos accusés de remise, vos accusés de lecture, vos vues de stories, votre présence dans la conversation, votre indicateur de frappe et les médias que vous avez consultés, et vous recevez les siens. Cela vaut quel que soit votre âge.\n\nSi vous masquez votre position, elle est coupée pour tout le monde. Une personne de votre cercle de Sang ne continue de la recevoir que si vous avez accepté, pour elle, tout ce que le Sang ouvre.\n\nSi vous ne voulez pas de ce partage avec une personne, ne rejoignez pas de cercle de Sang avec elle, ou faites-la redescendre de cercle, de Sang à Proche par exemple : vos réglages s'appliquent de nouveau à elle. La bloquer ferme tout.\n\nPersonne ne doit vous obliger à entrer dans un cercle de Sang ni à y rester. Si quelqu'un vous y pousse, ou se sert de ce partage pour vous surveiller, faites-le redescendre de cercle et signalez-le. Le Sang n'est pas un lien de parenté : Meeshy ne vérifie ni l'identité des personnes ni le lien entre elles."),
            ("My Kernel",
             "My Kernel est votre coffre privé. Ce que vous y ajoutez est chiffré sur votre appareil avant l'envoi. Ajouter un élément y dépose une copie : l'original reste où il était, avec la protection qu'il avait. Si Meeshy pouvait déjà lire l'original, il le peut toujours.\n\nMeeshy ne reçoit pas votre code et ne peut pas vous le rendre. Si vous l'oubliez, vous ne pourrez plus récupérer le contenu du Kernel. Meeshy voit tout de même que vous avez un Kernel, le nombre d'éléments, leur taille, leur date d'ajout et le dossier où ils sont rangés. Il enregistre aussi les ouvertures et les codes faux, avec l'appareil, l'adresse IP et le lieu approximatif qu'elle indique.\n\nVous pouvez y garder un média ou, selon votre version de l'application, un message envoyé par quelqu'un d'autre. Cette copie reste dans votre Kernel même si l'original est supprimé ensuite.\n\nEffacer tout le Kernel demande le mot de passe de votre compte et est définitif. Des codes faux répétés mettent le Kernel en pause. Au dixième d'affilée, il est effacé définitivement, sans demander ce mot de passe. Une ouverture interrompue ne compte pas comme un code faux ; des interruptions répétées peuvent imposer une pause."),
            ("Vocaux et voix",
             "En transmettant un audio à une personne, vous lui donnez le droit d'en demander la transcription et la traduction. Meeshy ne vous redemande pas votre accord à chaque demande.\n\nSi vous avez accepté le clonage de votre voix, vous acceptez aussi que vos audios soient traduits avec votre voix, à la demande des personnes à qui vous les transmettez. Sans cet accord, votre voix n'est jamais reproduite.\n\nVous pouvez retirer l'accord de clonage à tout moment dans les réglages de votre voix ; le retrait vaut pour les traductions demandées ensuite.\n\nDans une conversation chiffrée de bout en bout, Meeshy ne peut pas lire vos audios : ses serveurs ne les transcrivent pas et ne les traduisent pas."),
            ("Appels",
             "Quand les sous-titres d'un appel sont activés, Meeshy garde sur ses serveurs le texte de ce qui a été dit, y compris par les autres personnes de l'appel. Seules les personnes qui ont participé à cet appel peuvent le relire. Sur un téléphone, une copie chiffrée reste aussi sur l'appareil ; elle peut se trouver dans la sauvegarde de l'appareil.\n\nSupprimer la transcription depuis la fiche de l'appel efface la copie de votre appareil, pas celle des serveurs de Meeshy.\n\nDans une conversation chiffrée de bout en bout, Meeshy ne reçoit pas ce texte : il reste sur votre appareil.\n\nUn appel relie directement les appareils quand c'est possible : les personnes de l'appel peuvent alors connaître votre adresse IP. Quand vous choisissez de masquer votre adresse IP, vos appels passent par un relais de Meeshy ; si aucun relais n'est disponible, l'appel n'a pas lieu."),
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
            ("Minors",
             "Meeshy is for people aged 13 and over. From 13 to 17, you use Meeshy with the agreement of a parent or legal guardian. Meeshy does not check age at sign-up: by creating an account, you declare that you are at least 13 and, if you are a minor, that you have this agreement. Declaring your date of birth is optional; if you declare it, Meeshy Global stays read-only until you turn 18. Do not send intimate content, do not give personal information to someone you met online, and only accept contacts from people you know. If someone makes you uncomfortable, block and report them from the app, or write to safety@meeshy.me. Your data is handled like every user's: Meeshy does not sell it and does not use it for advertising. A parent or legal guardian can ask for a minor's account to be closed by writing to privacy@meeshy.me. The full rules are at meeshy.me/minors."),
            ("License to Use",
             "We grant you a limited, non-exclusive, revocable license to use Meeshy in accordance with these terms. You may not copy, modify, or distribute the application."),
            ("User Conduct",
             "You agree not to use Meeshy to send spam, illegal content, harassment, or content that infringes on others' rights. Any abuse will result in account suspension or termination."),
            ("Content",
             "You retain ownership of your content. By using Meeshy, you grant us a limited license to transmit and store your content to provide our services. In return, we undertake to credit the author of any published content, including content that is forwarded or reshared, wherever its origin can be traced. This is a best-efforts commitment: the credit may be missing or incomplete where our systems do not retain that link, or where the privacy settings of the people concerned, including the author's, prevent it."),
            ("Location Shared with Your Friends",
             "When you stop sharing your live location with a friend, they keep on their map the last location they received from you, at the precision you gave them: on their device only, for the duration of its local cache, that is 7 days. Meeshy does not keep it on its servers. Nothing is kept if you remove the person from the share. That location is erased from their map if you switch to ghost mode, block them, are no longer friends, or move them down a circle, from Close to Friend for example; it only comes back with a new share, even after ghost mode ends."),
            ("Blood Circle",
             "Blood is the closest circle on Meeshy. Two people enter it together, by an agreement each of them gives. Entering a Blood circle means accepting every opening and every sharing with the people in that circle. The paragraphs below say what this changes, and every sharing Meeshy adds to Blood is named in these terms before it applies.\n\nGhost mode holds back none of your traces within your Blood circle. Even if you have turned them off, a person in your Blood receives your delivery receipts, your read receipts, your story views, your presence in the conversation, your typing indicator and the media you have viewed, and you receive theirs. This applies whatever your age.\n\nIf you hide your location, it is cut off for everyone. A person in your Blood circle keeps receiving it only if you have accepted, for them, everything Blood opens.\n\nIf you do not want this sharing with a person, do not join a Blood circle with them, or move them down a circle, from Blood to Close for example: your settings apply to them again. Blocking them closes everything.\n\nNo one may force you to enter a Blood circle or to stay in one. If someone pushes you into it, or uses this sharing to monitor you, move them down a circle and report them. Blood is not a family tie: Meeshy verifies neither people's identity nor the tie between them."),
            ("My Kernel",
             "My Kernel is your private vault. What you add to it is encrypted on your device before it is sent. Adding an item stores a copy: the original stays where it was, with the protection it had. If Meeshy could already read the original, it still can.\n\nMeeshy does not receive your code and cannot give it back to you. If you forget it, you will no longer be able to recover what is in the Kernel. Meeshy can still see that you have a Kernel, the number of items, their size, the date they were added and the folder they are in. It also records openings and wrong codes, with the device, the IP address and the approximate location it indicates.\n\nYou can keep media or, depending on your version of the app, a message sent by someone else. That copy stays in your Kernel even if the original is later deleted.\n\nErasing the whole Kernel requires your account password and is permanent. Repeated wrong codes pause the Kernel. After the tenth in a row, it is permanently erased, without asking for that password. An interrupted opening does not count as a wrong code; repeated interruptions may lead to a pause."),
            ("Voice Messages and Voice",
             "When you send an audio to someone, you give them the right to request its transcription and translation. Meeshy does not ask for your agreement again for each request.\n\nIf you have accepted the cloning of your voice, you also accept that your audios are translated with your voice, at the request of the people you send them to. Without this agreement, your voice is never reproduced.\n\nYou can withdraw the cloning agreement at any time in your voice settings; the withdrawal applies to translations requested afterwards.\n\nIn an end-to-end encrypted conversation, Meeshy cannot read your audios: its servers neither transcribe nor translate them."),
            ("Calls",
             "When captions are turned on during a call, Meeshy keeps on its servers the text of what was said, including by the other people on the call. Only the people who took part in that call can read it again. On a phone, an encrypted copy also stays on the device; it may be included in the device's backup.\n\nDeleting the transcript from the call details erases the copy on your device, not the one on Meeshy's servers.\n\nIn an end-to-end encrypted conversation, Meeshy does not receive this text: it stays on your device.\n\nA call connects the devices directly when possible: the people on the call may then learn your IP address. When you choose to hide your IP address, your calls go through a Meeshy relay; if no relay is available, the call does not take place."),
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
        Text(selectedLanguage == "fr" ? String(localized: "legal.terms.lastUpdated.fr", defaultValue: "Dernière mise à jour : 24 décembre 2026", bundle: .main) : String(localized: "legal.terms.lastUpdated.en", defaultValue: "Dernière mise à jour : 24 décembre 2026", bundle: .main))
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
