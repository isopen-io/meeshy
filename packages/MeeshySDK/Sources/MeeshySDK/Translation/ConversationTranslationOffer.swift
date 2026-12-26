import Foundation

/// L'offre « Toujours traduire cette conversation » (loi 5, #26427), et ce qu'elle devient.
///
/// Miroir de `packages/shared/utils/conversation-translation-offer.ts`, qui fait foi ;
/// vecteurs `fixtures/reading-modes/conversation-translation-offer.vectors.json`. Elle
/// paraît UNE fois par conversation, dans la bande au-dessus du champ de saisie, quand
/// tout est vrai : une deuxième suite vient d'être traduite à la demande pendant la
/// visite, la conversation hérite et le compte ne traduit pas déjà, elle n'y a jamais
/// paru, et un moteur a le droit de traduire. Un refus du moteur ne la marque pas comme
/// montrée.
///
/// La loi ne garde aucune mémoire et ne lit aucune horloge : l'hôte lui remet le compte
/// des suites, la mémoire « déjà montrée » de la conversation et l'instant de chaque
/// geste. Aucun écran ne décide lui-même.
public enum ConversationTranslationOffer: Equatable, Sendable {
    case none
    case offer
    /// « Cette conversation est traduite · Annuler », jusqu'à `until` exclu.
    case confirmation(until: Date)

    public static let minimumSuites = 2
    public static let confirmationDuration: TimeInterval = 5

    public struct Input: Equatable, Sendable {
        /// Les suites DISTINCTES traduites par un geste du lecteur pendant cette visite ; revenir à l'original ne décompte pas.
        public var translatedSuites: Int
        public var conversationDisplay: TranslationDisplay.Setting
        public var accountDisplay: TranslationDisplay.Setting
        /// La mémoire de l'hôte, par conversation : l'offre y a déjà paru.
        public var wasShown: Bool
        /// Ce que la loi du moteur rend pour une langue PAS ENCORE disponible.
        public var engine: TranslationEngineDecision

        public init(
            translatedSuites: Int, conversationDisplay: TranslationDisplay.Setting, accountDisplay: TranslationDisplay.Setting,
            wasShown: Bool, engine: TranslationEngineDecision
        ) {
            self.translatedSuites = translatedSuites
            self.conversationDisplay = conversationDisplay
            self.accountDisplay = accountDisplay
            self.wasShown = wasShown
            self.engine = engine
        }
    }

    public enum Event: Equatable, Sendable {
        /// Une suite vient d'être traduite à la demande.
        case suiteTranslated(Input)
        /// Le réglage de la conversation ou du compte a changé, ici ou ailleurs.
        case settingsChanged(conversationDisplay: TranslationDisplay.Setting, accountDisplay: TranslationDisplay.Setting)
        case activate(at: Date)
        case undo(at: Date)
        /// On écrit, on envoie, on quitte le fil, on ferme la bande.
        case typed, sent, left, closed
        case tick(at: Date)
    }

    public struct Step: Equatable, Sendable {
        public let state: ConversationTranslationOffer
        /// Ce que l'hôte applique tel quel (`ConversationStore.apply`), avec retour immédiat ; `nil` : rien.
        public let write: UserStateMutation?
        /// L'offre vient de paraître : l'hôte la retient pour cette conversation, elle n'y reviendra pas.
        public let marksShown: Bool

        public init(state: ConversationTranslationOffer, write: UserStateMutation? = nil, marksShown: Bool = false) {
            self.state = state
            self.write = write
            self.marksShown = marksShown
        }
    }

    public static func offers(_ input: Input) -> Bool {
        guard !input.wasShown, input.translatedSuites >= minimumSuites else { return false }
        return leavesRoom(conversationDisplay: input.conversationDisplay, accountDisplay: input.accountDisplay) && input.engine.mayRequest
    }

    /// Ce que devient l'offre après un événement. Un événement qu'un état n'attend pas le
    /// laisse tel quel. « Annuler » ne vaut que pendant la confirmation : à l'échéance,
    /// elle est déjà partie et le réglage reste.
    public func step(_ event: Event) -> Step {
        switch event {
        case .typed, .sent, .left, .closed:
            return Step(state: .none)
        case .suiteTranslated(let input):
            guard case .none = self, Self.offers(input) else { return Step(state: self) }
            return Step(state: .offer, marksShown: true)
        case .settingsChanged(let conversationDisplay, let accountDisplay):
            guard case .offer = self,
                  !Self.leavesRoom(conversationDisplay: conversationDisplay, accountDisplay: accountDisplay) else { return Step(state: self) }
            return Step(state: .none)
        case .activate(let at):
            guard case .offer = self else { return Step(state: self) }
            let until = at.addingTimeInterval(Self.confirmationDuration)
            return Step(state: .confirmation(until: until), write: UserStateMutation.setTranslationDisplay("translated"))
        case .undo(let at):
            guard case .confirmation(let until) = self else { return Step(state: self) }
            return Step(state: .none, write: at < until ? UserStateMutation.setTranslationDisplay("inherit") : nil)
        case .tick(let at):
            guard case .confirmation(let until) = self, at >= until else { return Step(state: self) }
            return Step(state: .none)
        }
    }

    private static func leavesRoom(conversationDisplay: TranslationDisplay.Setting, accountDisplay: TranslationDisplay.Setting) -> Bool {
        let (mode, reason) = TranslationDisplay.mode(conversationDisplay: conversationDisplay, accountDisplay: accountDisplay)
        return reason != .conversation && mode != .translated
    }
}
