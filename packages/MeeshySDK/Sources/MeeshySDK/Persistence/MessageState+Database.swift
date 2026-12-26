import Foundation
import GRDB
import os

/// #25049 — la colonne `messages.state` est le SEUL enum persisté non optionnel
/// de `MessageRecord`, et `MessagePersistenceActor.messages(for:…)` la relit par
/// `fetchAll`. Sans cette conformance, une valeur que ce build ne connaît pas
/// ferait LEVER la lecture — et ce n'est pas la bulle fautive qui disparaîtrait,
/// c'est **le fil entier de la conversation**.
///
/// ## Pourquoi un repli, et pas une purge
///
/// `OutboxKind` résout le même risque en JETANT la ligne (#24931) : une ligne
/// d'outbox dont le genre est inconnu ne peut de toute façon être dépêchée par
/// personne, donc elle ne vaut rien. **Un message, lui, porte le texte de
/// l'utilisateur** : son état de remise n'est qu'une décoration de sa bulle, et
/// jeter la ligne pour une décoration illisible coûterait le contenu. Ici la
/// lecture se REPLIE, elle ne purge pas.
///
/// ## Pourquoi `.sent`
///
/// Le repli doit être neutre dans les deux sens que l'interface SAIT rendre :
///
/// - `.draft` / `.queued` / `.sending` sont les états d'un envoi EN COURS
///   (`MessageSendLanding.inFlightStates`, côté app) : la bulle y tournerait
///   indéfiniment, pour un envoi que personne ne reprendra.
/// - `.failed` afficherait une erreur sur un message probablement remis, et
///   inviterait à le RENVOYER — un doublon payé pour une décoration.
///
/// `.sent` sous-déclare au pire (une coche au lieu de deux) et ne ment sur
/// aucune action à reprendre.
///
/// ## Ce que le repli ne touche pas
///
/// `fromDatabaseValue` ne RÉÉCRIT rien : la valeur inconnue reste sur le disque.
/// Réinstaller le build qui la connaît la retrouve intacte — un repli de LECTURE
/// n'est pas une migration. Seule une écriture ultérieure de cette ligne
/// (`applyEvent`, upsert) la remplacera par l'état qu'elle calcule.
///
/// ## Retirer un cas de `MessageState`
///
/// C'est une MIGRATION, jamais un `sed` : les appareils qui ont gravé le cas
/// partant le relisent par ce repli, donc leur bulle change d'apparence en
/// silence. Un retrait se fait en reprenant les lignes concernées
/// (`UPDATE messages SET state = …`) dans une migration qui le dit.
extension MessageState: DatabaseValueConvertible {

    /// L'état que rend une valeur gravée par un build plus récent que celui-ci.
    public static let unknownValueFallback: MessageState = .sent

    public var databaseValue: DatabaseValue { rawValue.databaseValue }

    public static func fromDatabaseValue(_ dbValue: DatabaseValue) -> MessageState? {
        guard let raw = String.fromDatabaseValue(dbValue) else { return nil }
        if let known = MessageState(rawValue: raw) { return known }
        Logger.messages.warning(
            "messages.state carries '\(raw, privacy: .public)', unknown to this build — read as \(unknownValueFallback.rawValue, privacy: .public) (#25049)"
        )
        return unknownValueFallback
    }
}

/// Le MÊME repli sur l'autre chemin de décodage.
///
/// `MessageRecord` est un record GRDB **et** `Codable` : selon la forme de la
/// colonne et la version de GRDB, une ligne se décode par
/// `DatabaseValueConvertible` (ci-dessus) ou par `Decodable`. La propriété « un
/// état inconnu ne gèle pas le fil » ne doit dépendre d'AUCUN de ces deux
/// choix — sans quoi elle tiendrait par la cuisine interne d'une dépendance,
/// que rien ici ne garde.
extension MessageState {
    public init(from decoder: any Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = MessageState(rawValue: raw) ?? MessageState.unknownValueFallback
    }
}
