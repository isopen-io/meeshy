# Une traduction freinée n'est pas un échec (2026-12-28, #26658)

**Décision.** Un 429 sur `POST /translation-requests` ne dit rien de la demande : `TranslationRequestsService` le rend comme un frein (`TranslationAskOutcome.Throttled`), à part d'un refus.
- La demande reste « à envoyer », l'écran la montre en cours, et `TranslationRequestCenter` la renvoie seul après une minute, la fenêtre que compte la passerelle. Rien d'autre ne la ferait repartir : ni le réseau ni l'app ne sont partis.
- **Une seule attente à la fois**, quel que soit le nombre de demandes freinées. Elle repart de rien à la déconnexion.
- Toujours freinée au bout d'une demi-heure, la demande se dit échouée, comme une demande sans nouvelle.
- **Le statut suffit** : le corps d'un 429 change selon qui freine, la passerelle ou un intermédiaire.
- Un refus (403, 404, 422) ou une panne (500) reste un échec, dit une fois. Une passerelle d'avant cette route répond 404 : elle n'est jamais relancée chaque minute.

Même règle que `TranslationRequestCenter.swift`.

**Preuve.** `TranslationRequestCenterTest` (`:sdk-core`).
