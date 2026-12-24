## 2026-12-24 : L'assistant ne reçoit aucun message à vue unique, flouté ou éphémère (#26387)

### Ce qui restait ouvert

La loi « un contenu qui disparaît ne sort pas de Meeshy » (#9572) gouverne le transfert, l'export, la publication et la traduction. L'assistant n'y était pas : la passerelle lui envoyait chaque message, protégé ou non, et `services/agent` le rangeait dans sa fenêtre puis le donnait au fournisseur du modèle. Une photo à vue unique avec une légende quittait donc Meeshy par ce chemin.

### Décision

- **Une question partagée** : `contentStaysInMeeshy(ligne)` (`packages/shared/utils/message-protection.ts`), vraie pour une vue unique, un flou, un éphémère, qu'ils soient dits par une colonne ou par le champ d'effets. `MESSAGE_PROTECTION_SELECT` nomme les colonnes à lire ensemble.
- **À l'envoi** : `notifyAgentOfMessage` reçoit la LIGNE écrite et la juge avant toute ouverture. Les deux transports passent par lui.
- **À la lecture** : l'assistant relit la base avant chaque usage (#26374). Il écarte aussi une ligne protégée, donc une fenêtre rangée avant ce lot se vide de ces messages, et une passerelle plus ancienne ne peut pas l'alimenter.
- **Le chiffrement n'entre pas dans cette question** : l'assistant lit une conversation chiffrée au repos, jamais une conversation de bout en bout (#11327, #11381). `messageProtection(...).encrypted` répond à autre chose et ne sert pas ici.

### Alternatives rejetées

- **Envoyer un texte de remplacement** (« photo à vue unique ») : l'assistant répondrait à un contenu qu'il n'a pas lu, et le fait même d'envoyer une vue unique sortirait.
- **Filtrer par une clause de requête** : un filtre négatif sur un champ absent écarte aussi les lignes anciennes. La loi se joue sur la ligne lue.
