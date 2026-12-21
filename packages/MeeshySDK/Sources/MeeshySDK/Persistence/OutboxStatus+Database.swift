import Foundation
import GRDB
import os

/// #25058 — `outbox.status` est la **troisième** colonne d'enum non optionnelle
/// d'un record GRDB du SDK, et la seule que ni #24931 (`outbox.kind`, purge) ni
/// #25049 (`messages.state`, repli) n'avait fermée. Elle a été trouvée par un
/// relevé DÉRIVÉ (`scripts/check-grdb-enum-column-fallback.mjs`), pas par une
/// relecture : les deux lots précédents avaient chacun fermé une colonne nommée
/// à la main, ce qui fait une liste de deux, jamais une propriété.
///
/// ## Ce qui partait avec la ligne
///
/// `UnsentPublication.fetchAll` lit les lignes `.createPost` **sans filtre de
/// statut** — `kind == createPost`, `cancelRequestedAt == nil` — donc il décode
/// le statut de CHACUNE. Une seule valeur inconnue faisait lever le `fetchAll` ;
/// `unsentPublications()` attrape, journalise et rend `[]`. L'écran
/// « Publications non envoyées » devenait **vide alors que les brouillons
/// étaient là**, et l'auteur ne voyait plus ce qu'il n'avait pas publié. Les
/// `OutboxRecord.fetchOne(db, key:)` des chemins de reprise (relance,
/// annulation, progression de média) décodent eux aussi sans filtre.
///
/// Le fichier qui portait le défaut avait pourtant le bon réflexe une couche
/// plus bas : `RecoveredOfflinePost(record:)` décode la charge en `try?`, donc
/// une charge illisible ne coûte QUE sa ligne. Le statut, lui, se décodait un
/// cran plus haut — dans le `fetchAll`, où la tolérance par ligne n'existe pas.
///
/// ## Pourquoi un repli, et pas une purge
///
/// Le remède juste dépend de ce que vaut la ligne sans son enum — c'est l'ADR
/// de #25049, « une valeur d'enum persisté inconnue se replie à la lecture,
/// elle ne purge pas » (`packages/MeeshySDK/decisions/`).
/// Une ligne `.createPost` porte **le post que l'utilisateur n'a pas publié** —
/// son texte, ses médias locaux : la purge de #24931 y coûterait ce contenu.
/// Elle se replie donc, comme `messages.state`.
///
/// ## Pourquoi `.failed`, là où `messages.state` se replie sur `.sent`
///
/// Les deux replis sont « neutres », et pourtant opposés — parce que les deux
/// enums ne gouvernent pas la même chose :
///
/// > **`MessageState` DÉCORE une bulle ; `OutboxStatus` GOUVERNE un envoi.** Le
/// > repli neutre d'un enum qui décore est celui qui affirme le MOINS ; celui
/// > d'un enum qui gouverne une action est celui qui ne prend AUCUNE
/// > initiative — et laisse la décision à l'utilisateur.
///
/// - `.pending` rendrait la ligne éligible au drain : un statut ajouté par une
///   version plus récente (une attente, une annulation en cours) se mettrait à
///   **partir tout seul**, publiant au nom de l'auteur ce qu'il n'a pas demandé.
/// - `.inflight` dirait « en cours » pour un envoi que plus personne ne porte.
/// - `.exhausted` rangerait la ligne parmi les mortes, que la rétention finit
///   par balayer — c'est-à-dire la purge, par un autre chemin.
///
/// `.failed` laisse la ligne en place, la montre à l'auteur, et n'avance que
/// sur SON geste (« Réessayer »). C'est exactement le choix déjà fait pour une
/// ligne `.inflight` orpheline (#13824).
///
/// ## Ce que le repli ne touche pas
///
/// `fromDatabaseValue` ne RÉÉCRIT rien : la valeur inconnue reste sur le disque,
/// donc réinstaller le build qui la connaît la retrouve intacte — un repli de
/// LECTURE n'est pas une migration. Et comme le drain (`status = 'pending'`) et
/// la rétention des lignes terminales (`status IN ('failed','exhausted')`)
/// élisent leurs lignes par un filtre SQL sur la colonne BRUTE, la valeur
/// inconnue ne répond à aucun des deux : le repli rend la ligne **lisible**, il
/// ne la rend ni envoyable ni balayable.
///
/// ## Retirer un cas d'`OutboxStatus`
///
/// C'est une MIGRATION, jamais un `sed` : les appareils qui ont gravé le cas
/// partant le reliront par ce repli, et une ligne qui attendait se montrera en
/// échec. Un retrait se fait en reprenant les lignes concernées
/// (`UPDATE outbox SET status = …`) dans une migration qui le dit.
extension OutboxStatus: DatabaseValueConvertible {

    /// L'état que rend une valeur gravée par un build que celui-ci ne connaît
    /// pas. Voir le doc-comment ci-dessus pour le pourquoi de `.failed`.
    public static let unknownValueFallback: OutboxStatus = .failed

    public var databaseValue: DatabaseValue { rawValue.databaseValue }

    public static func fromDatabaseValue(_ dbValue: DatabaseValue) -> OutboxStatus? {
        guard let raw = String.fromDatabaseValue(dbValue) else { return nil }
        if let known = OutboxStatus(rawValue: raw) { return known }
        Logger.messages.warning(
            "outbox.status carries '\(raw, privacy: .public)', unknown to this build — read as \(unknownValueFallback.rawValue, privacy: .public) (#25058)"
        )
        return unknownValueFallback
    }
}

/// Le MÊME repli sur l'autre chemin de décodage.
///
/// `OutboxRecord` est un record GRDB **et** `Codable` : selon la forme de la
/// colonne et la version de GRDB, une ligne se décode par
/// `DatabaseValueConvertible` (ci-dessus) ou par `Decodable`. La propriété « un
/// statut inconnu n'emporte pas ses voisines » ne doit dépendre d'AUCUN de ces
/// deux choix — sans quoi elle tiendrait par la cuisine interne d'une
/// dépendance, que rien ici ne garde, et le témoin passerait au vert selon la
/// version que SPM a résolue ce jour-là (#25049).
extension OutboxStatus {
    public init(from decoder: any Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = OutboxStatus(rawValue: raw) ?? OutboxStatus.unknownValueFallback
    }
}
