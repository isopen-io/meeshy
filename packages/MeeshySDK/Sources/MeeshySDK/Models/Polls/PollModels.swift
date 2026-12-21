import Foundation

// Le sondage dans un message (#12640), miroir de `packages/shared/types/poll.ts`.
// Un sondage est un message de type `poll` dont le texte est la question ; ses
// options, ses décomptes et son échéance se lisent ici, clés par `messageId`.

/// Une option et son décompte. `voterParticipantIds` est ABSENT d'un sondage
/// anonyme : la clé n'existe pas, elle n'est pas vide.
public struct PollOptionResult: Codable, Hashable, Sendable, Identifiable {
    public let id: String
    public let text: String
    public let votes: Int
    public let voterParticipantIds: [String]?

    public init(id: String, text: String, votes: Int, voterParticipantIds: [String]? = nil) {
        self.id = id
        self.text = text
        self.votes = votes
        self.voterParticipantIds = voterParticipantIds
    }
}

/// Les décomptes d'un sondage, tels que `GET …/poll` les sert et que
/// `poll:voted` / `poll:closed` les poussent à la room de la conversation.
public struct PollResults: Codable, Hashable, Sendable {
    public let pollId: String
    public let messageId: String
    public let conversationId: String
    public let question: String
    public let multipleChoice: Bool
    public let anonymous: Bool
    public let closesAt: Date?
    public let closedAt: Date?
    public let totalVoters: Int
    public let options: [PollOptionResult]

    public init(
        pollId: String,
        messageId: String,
        conversationId: String,
        question: String,
        multipleChoice: Bool,
        anonymous: Bool,
        closesAt: Date? = nil,
        closedAt: Date? = nil,
        totalVoters: Int,
        options: [PollOptionResult]
    ) {
        self.pollId = pollId
        self.messageId = messageId
        self.conversationId = conversationId
        self.question = question
        self.multipleChoice = multipleChoice
        self.anonymous = anonymous
        self.closesAt = closesAt
        self.closedAt = closedAt
        self.totalVoters = totalVoters
        self.options = options
    }

    /// Fermé par son auteur, ou échéance atteinte — `pollIsClosed` côté passerelle.
    public func isClosed(now: Date) -> Bool {
        if closedAt != nil { return true }
        guard let closesAt else { return false }
        return closesAt <= now
    }

    /// La part d'une option parmi les VOTANTS, en pour cent arrondi ; aucun votant ⇒ 0.
    public func share(of option: PollOptionResult) -> Int {
        guard totalVoters > 0 else { return 0 }
        return (max(0, option.votes) * 200 + totalVoters) / (2 * totalVoters)
    }
}

/// Les décomptes vus par un membre : les mêmes, avec SON choix — qu'il retrouve
/// même dans un sondage anonyme. Sur le fil, `myOptionIds` est à plat à côté des
/// décomptes ; une charge qui ne le porte pas (une diffusion) le lit vide.
public struct PollViewerResults: Codable, Hashable, Sendable {
    public let results: PollResults
    public let myOptionIds: [String]

    public init(results: PollResults, myOptionIds: [String] = []) {
        self.results = results
        self.myOptionIds = myOptionIds
    }

    private enum CodingKeys: String, CodingKey {
        case myOptionIds
    }

    public init(from decoder: Decoder) throws {
        results = try PollResults(from: decoder)
        let container = try decoder.container(keyedBy: CodingKeys.self)
        myOptionIds = try container.decodeIfPresent([String].self, forKey: .myOptionIds) ?? []
    }

    public func encode(to encoder: Encoder) throws {
        try results.encode(to: encoder)
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(myOptionIds, forKey: .myOptionIds)
    }
}

/// Le corps de `POST /conversations/:id/polls`. Le schéma de la passerelle est
/// STRICT : une clé facultative absente ne s'écrit pas, jamais `null`.
public struct PollCreateRequest: Codable, Hashable, Sendable {
    public let question: String
    public let options: [String]
    public let multipleChoice: Bool
    public let anonymous: Bool
    public let closesAt: Date?
    public let clientMessageId: String?
    public let originalLanguage: String?

    public init(
        question: String,
        options: [String],
        multipleChoice: Bool = false,
        anonymous: Bool = false,
        closesAt: Date? = nil,
        clientMessageId: String? = nil,
        originalLanguage: String? = nil
    ) {
        self.question = question
        self.options = options
        self.multipleChoice = multipleChoice
        self.anonymous = anonymous
        self.closesAt = closesAt
        self.clientMessageId = clientMessageId
        self.originalLanguage = originalLanguage
    }

    private enum CodingKeys: String, CodingKey {
        case question, options, multipleChoice, anonymous, closesAt, clientMessageId, originalLanguage
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        question = try container.decode(String.self, forKey: .question)
        options = try container.decode([String].self, forKey: .options)
        multipleChoice = try container.decodeIfPresent(Bool.self, forKey: .multipleChoice) ?? false
        anonymous = try container.decodeIfPresent(Bool.self, forKey: .anonymous) ?? false
        closesAt = try container.decodeIfPresent(String.self, forKey: .closesAt).flatMap(WireDate.date(from:))
        clientMessageId = try container.decodeIfPresent(String.self, forKey: .clientMessageId)
        originalLanguage = try container.decodeIfPresent(String.self, forKey: .originalLanguage)
    }

    /// L'échéance s'écrit ICI en date-heure ISO 8601, quel que soit l'encodeur :
    /// la passerelle refuse toute autre forme.
    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(question, forKey: .question)
        try container.encode(options, forKey: .options)
        try container.encode(multipleChoice, forKey: .multipleChoice)
        try container.encode(anonymous, forKey: .anonymous)
        try container.encodeIfPresent(closesAt.map(WireDate.string(from:)), forKey: .closesAt)
        try container.encodeIfPresent(clientMessageId, forKey: .clientMessageId)
        try container.encodeIfPresent(originalLanguage, forKey: .originalLanguage)
    }
}

/// Le corps de `PUT …/poll/vote` : le choix ENTIER du membre, qui remplace le précédent.
public struct PollVoteRequest: Codable, Hashable, Sendable {
    public let optionIds: [String]

    public init(optionIds: [String]) {
        self.optionIds = optionIds
    }
}

/// Ce que rend la création : le message `poll` et son sondage, vu par son auteur.
/// Un message illisible n'emporte pas le sondage : il arrive aussi par `message:new`.
public struct PollCreation: Decodable, Sendable {
    public let message: APIMessage?
    public let poll: PollViewerResults

    public init(message: APIMessage?, poll: PollViewerResults) {
        self.message = message
        self.poll = poll
    }

    private enum CodingKeys: String, CodingKey {
        case message, poll
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        message = try? container.decodeIfPresent(APIMessage.self, forKey: .message)
        poll = try container.decode(PollViewerResults.self, forKey: .poll)
    }
}
