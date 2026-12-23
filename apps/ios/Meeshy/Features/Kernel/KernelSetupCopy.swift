import Foundation
import MeeshySDK

/// Les textes de l'assistant de création du Kernel (#22450) : courts, sans jargon,
/// jamais « OPAQUE » ni « clé dérivée » hors des (i).
enum KernelSetupCopy {
    static var close: String { String(localized: "kernel.setup.close", defaultValue: "Fermer") }
    static var back: String { String(localized: "kernel.setup.back", defaultValue: "Retour") }
    static var info: String { String(localized: "kernel.setup.info", defaultValue: "Explication") }
    static var createTitle: String { String(localized: "kernel.setup.title", defaultValue: "Créer le Kernel") }
    static var createMine: String { String(localized: "kernel.setup.createMine", defaultValue: "Créer mon Kernel") }
    static var continueLabel: String { String(localized: "kernel.setup.continue", defaultValue: "Continuer") }
    static var welcomeTitle: String { String(localized: "kernel.setup.welcome.title", defaultValue: "Un coffre que toi seul peux ouvrir") }
    static var welcomeBody: String { String(localized: "kernel.setup.welcome.body", defaultValue: "Garde tes images, vidéos, documents et musiques sans les publier.") }
    static var kindTitle: String { String(localized: "kernel.setup.kind.title", defaultValue: "Quel type de code ?") }
    static var alphanumeric: String { String(localized: "kernel.setup.kind.alphanumeric", defaultValue: "Code alphanumérique") }
    static var alphanumericDetail: String { String(localized: "kernel.setup.kind.alphanumeric.detail", defaultValue: "Lettres et chiffres, 8 caractères ou plus.") }
    static var digits: String { String(localized: "kernel.setup.kind.digits", defaultValue: "Code à 6 chiffres") }
    static var digitsDetail: String { String(localized: "kernel.setup.kind.digits.detail", defaultValue: "Plus rapide à taper, moins robuste.") }
    static var kindSentence: String { String(localized: "kernel.setup.kind.sentence", defaultValue: "Tu pourras en changer plus tard.") }

    static func kindName(_ kind: KernelCodeKind) -> String { kind == .alphanumeric ? alphanumeric : digits }

    static func kindDetail(_ kind: KernelCodeKind) -> String { kind == .alphanumeric ? alphanumericDetail : digitsDetail }

    /// Sous le nombre compté : un minimum pour l'alphanumérique (il peut être plus long), un plafond pour les chiffres.
    static func kindCombinations(_ kind: KernelCodeKind) -> String {
        kind == .alphanumeric
            ? String(localized: "kernel.setup.kind.combinations.min", defaultValue: "codes possibles, au minimum")
            : String(localized: "kernel.setup.kind.combinations.max", defaultValue: "codes possibles, au maximum")
    }

    static func kindSpeed(_ kind: KernelCodeKind) -> String {
        kind == .alphanumeric
            ? String(localized: "kernel.setup.kind.speed.keyboard", defaultValue: "\(kind.minimumLength) touches au moins, au clavier")
            : String(localized: "kernel.setup.kind.speed.pad", defaultValue: "\(kind.minimumLength) touches, sur un pavé de chiffres")
    }

    /// La carte entière, lue d'un bloc par VoiceOver.
    static func kindSpoken(_ kind: KernelCodeKind) -> String {
        [kindName(kind), kind == .alphanumeric ? recommended : nil, kindDetail(kind),
         "\(kind.announcedCombinations.formatted()) \(kindCombinations(kind))",
         "\(strength), \(strengthLabel(kind.sampleStrength))", kindSpeed(kind)]
            .compactMap { $0 }.joined(separator: ". ")
    }

    static var recommended: String { String(localized: "kernel.setup.recommended", defaultValue: "Recommandé") }
    static var createCode: String { String(localized: "kernel.setup.code.title", defaultValue: "Crée ton code") }
    static var codePlaceholder: String { String(localized: "kernel.setup.code.placeholder", defaultValue: "Code") }
    static var digitsHint: String { String(localized: "kernel.setup.code.digitsHint", defaultValue: "6 chiffres, ni une suite ni une date.") }
    static var codeSentence: String { String(localized: "kernel.setup.code.sentence", defaultValue: "C'est la seule clé de ton coffre : choisis un code que tu retiendras.") }
    static var creatingSentence: String { String(localized: "kernel.setup.creating.sentence", defaultValue: "Tes clés se fabriquent sur ton téléphone.") }
    static var ruleLength: String { String(localized: "kernel.setup.rule.length", defaultValue: "8 caractères ou plus") }
    static var ruleMix: String { String(localized: "kernel.setup.rule.mix", defaultValue: "Lettres et chiffres") }
    static var ruleSequence: String { String(localized: "kernel.setup.rule.sequence", defaultValue: "Pas une suite (123456, azerty)") }
    static var rulePersonal: String { String(localized: "kernel.setup.rule.personal", defaultValue: "Ni ta date de naissance, ni ton nom") }
    static var ruleMet: String { String(localized: "kernel.setup.rule.met", defaultValue: "respectée") }
    static var ruleUnmet: String { String(localized: "kernel.setup.rule.unmet", defaultValue: "à respecter") }
    static var strength: String { String(localized: "kernel.setup.strength", defaultValue: "Solidité") }
    static var switchToDigits: String { String(localized: "kernel.setup.switchToDigits", defaultValue: "Passer en 6 chiffres") }
    static var confirmCode: String { String(localized: "kernel.setup.confirm.title", defaultValue: "Confirme ton code") }
    static var confirmHint: String { String(localized: "kernel.setup.confirm.hint", defaultValue: "Tape-le une seconde fois.") }
    static var mismatch: String { String(localized: "kernel.setup.mismatch", defaultValue: "Les deux codes ne correspondent pas") }
    static var restart: String { String(localized: "kernel.setup.restart", defaultValue: "Recommencer depuis le début") }
    static var forgotTitle: String { String(localized: "kernel.setup.forgot.title", defaultValue: "Si tu oublies ton code") }
    static var forgotDetail: String { String(localized: "kernel.setup.forgot.detail", defaultValue: "Ton Kernel ne pourra pas être ouvert. Tu pourras le détruire puis en recréer un vide.") }
    static var attemptsTitle: String { String(localized: "kernel.setup.attempts.title", defaultValue: "Si quelqu'un essaie") }
    static var attemptsMail: String { String(localized: "kernel.setup.attempts.mail", defaultValue: "Un mail part à chaque pause, avec l'heure, le lieu et l'appareil.") }
    static var destroyed: String { String(localized: "kernel.setup.destroyed", defaultValue: "détruit") }
    static var alertsTo: String { String(localized: "kernel.setup.alertsTo", defaultValue: "Alertes envoyées à") }
    static var noRecoveryConsent: String { String(localized: "kernel.setup.noRecovery", defaultValue: "J'ai compris que personne ne peut récupérer mon code.") }
    static var consentRequired: String { String(localized: "kernel.setup.consent.required", defaultValue: "Coche la case pour continuer") }
    static var categoriesTitle: String { String(localized: "kernel.setup.categories.title", defaultValue: "Tes catégories") }
    static var categoriesBody: String { String(localized: "kernel.setup.categories.body", defaultValue: "Elles s'ouvrent avec le code du Kernel. Tu peux en protéger une par un second code.") }
    static var kernelCode: String { String(localized: "kernel.setup.categories.kernelCode", defaultValue: "Code du Kernel") }
    static var ownCode: String { String(localized: "kernel.setup.categories.ownCode", defaultValue: "Code propre") }
    static var ownCodeNext: String { String(localized: "kernel.setup.categories.next", defaultValue: "Leur code se crée à l'étape suivante.") }
    static var skipCategories: String { String(localized: "kernel.setup.categories.skip", defaultValue: "Passer, tout hérite du code du Kernel") }
    static var categoryCodeHint: String { String(localized: "kernel.setup.categoryCode.hint", defaultValue: "6 caractères au moins. Il peut être identique à celui du Kernel.") }
    static var creating: String { String(localized: "kernel.setup.creating", defaultValue: "Création de ton Kernel…") }
    static var readyTitle: String { String(localized: "kernel.setup.ready.title", defaultValue: "Ton Kernel est prêt") }
    static var readyBody: String { String(localized: "kernel.setup.ready.body", defaultValue: "Il se verrouille dès que tu en sors.") }
    static var readyKey: String { String(localized: "kernel.setup.ready.key", defaultValue: "Clé maîtresse créée sur ton téléphone") }
    static var readyCode: String { String(localized: "kernel.setup.ready.code", defaultValue: "Code enregistré sans être envoyé") }
    static var openKernel: String { String(localized: "kernel.setup.ready.open", defaultValue: "Ouvrir mon Kernel") }
    static var interruptedTitle: String { String(localized: "kernel.setup.interrupted.stopped", defaultValue: "Création interrompue") }
    static var interruptedBody: String { String(localized: "kernel.setup.interrupted.check", defaultValue: "Rien n'a été créé, et ton code n'est enregistré nulle part. Vérifie ta connexion, puis réessaie.") }
    static var retry: String { String(localized: "kernel.setup.retry", defaultValue: "Réessayer") }
    static var resumeLater: String { String(localized: "kernel.setup.resumeLater", defaultValue: "Reprendre plus tard") }

    static var pendingTitle: String { String(localized: "kernel.setup.pending.title", defaultValue: "Code de dossier pas encore posé") }
    static var pendingUnlock: String { String(localized: "kernel.setup.pending.unlock", defaultValue: "Ouvre ton Kernel pour poser leur code") }
    static var pendingKeep: String { String(localized: "kernel.setup.pending.keep", defaultValue: "Garder le code du Kernel") }

    static func pendingBody(_ categories: [KernelCategory]) -> String {
        let names = ListFormatter.localizedString(byJoining: categories.map(KernelCategoryLabel.title))
        return String(localized: "kernel.setup.pending.body", defaultValue: "\(names) s'ouvrent encore avec le code du Kernel.")
    }

    static func stepOf(_ step: Int) -> String {
        String(localized: "kernel.setup.step", defaultValue: "Étape \(step) sur \(KernelSetupFlow.totalSteps)")
    }

    static func categoryCode(_ category: KernelCategory) -> String {
        String(localized: "kernel.setup.categoryCode", defaultValue: "Code de \(KernelCategoryLabel.title(category))")
    }

    static func categoryConfirm(_ category: KernelCategory) -> String {
        String(localized: "kernel.setup.categoryConfirm", defaultValue: "Confirme le code de \(KernelCategoryLabel.title(category))")
    }

    static func readyCategories(_ count: Int, own: Int) -> String {
        own == 0
            ? String(localized: "kernel.setup.ready.categoriesInherited", defaultValue: "\(count) catégories, toutes avec le code du Kernel")
            : String(localized: "kernel.setup.ready.categories", defaultValue: "\(count) catégories, dont \(own) à code propre")
    }

    static func strengthLabel(_ strength: Int) -> String {
        switch strength {
        case 4: return String(localized: "kernel.setup.strength.great", defaultValue: "Excellent")
        case 3: return String(localized: "kernel.setup.strength.good", defaultValue: "Bon")
        case 2: return String(localized: "kernel.setup.strength.fair", defaultValue: "Moyen")
        default: return String(localized: "kernel.setup.strength.weak", defaultValue: "Faible")
        }
    }

    /// La première règle que le code ne respecte pas : dite là où on tape.
    static func firstBrokenRule(_ checklist: KernelCodeChecklist) -> String? {
        if !checklist.longEnough { return checklist.kind == .digits ? digitsHint : ruleLength }
        if checklist.kind == .alphanumeric, !checklist.mixesLettersAndDigits { return ruleMix }
        if !checklist.notASequence { return ruleSequence }
        if !checklist.notPersonal { return rulePersonal }
        return nil
    }

    static func explanation(_ step: KernelSetupFlow.Step) -> String {
        switch step {
        case .welcome: return String(localized: "kernel.setup.info.welcome", defaultValue: "Le Kernel est un coffre chiffré sur ton téléphone. Meeshy n'en reçoit que des fichiers illisibles. Rien n'est créé avant la dernière étape.")
        case .codeKind: return String(localized: "kernel.setup.info.kind", defaultValue: "Un code alphanumérique est bien plus difficile à deviner. Tu pourras changer de type plus tard dans les réglages du Kernel.")
        case .createCode, .categoryCode: return String(localized: "kernel.setup.info.code", defaultValue: "Ton code ne quitte jamais ton téléphone : il sert à fabriquer la clé qui ouvre le coffre. Évite ce qu'un proche devinerait.")
        case .confirmCode, .categoryConfirm: return String(localized: "kernel.setup.info.confirm", defaultValue: "On vérifie que tu l'as bien en tête. Une erreur ici ne compte pas : le Kernel n'existe pas encore.")
        case .consent: return String(localized: "kernel.setup.info.consent", defaultValue: "Au 3e, 5e et 7e échec de suite, le Kernel se met en pause et un mail t'avertit. Au 10e, il est détruit pour protéger ton contenu.")
        case .categories: return String(localized: "kernel.setup.info.categories", defaultValue: "Une catégorie à code propre demande un second code, même identique à celui du Kernel. Tu peux le régler maintenant ou plus tard.")
        case .creating, .ready: return String(localized: "kernel.setup.info.ready", defaultValue: "Le Kernel se referme dès que tu le quittes : autre onglet, panneau fermé, app en arrière-plan.")
        case .ownCodesPending: return String(localized: "kernel.setup.info.pending", defaultValue: "Tant que leur code n'est pas posé, ces dossiers s'ouvrent avec celui du Kernel. Les codes choisis restent en mémoire, jamais sur ton téléphone.")
        case .interrupted: return String(localized: "kernel.setup.info.interrupted", defaultValue: "La création se fait en une fois : sans réseau, rien n'est créé. Ton code reste en mémoire le temps que tu réessaies.")
        }
    }
}
