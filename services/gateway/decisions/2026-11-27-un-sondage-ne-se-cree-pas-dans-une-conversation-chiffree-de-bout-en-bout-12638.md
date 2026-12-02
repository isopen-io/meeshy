## 2026-11-27 : un sondage ne se crée pas dans une conversation chiffrée de bout en bout

*2026-11-27 — #12638 (décision porteur #11417), défaut proposé par l'issue.*

### Contexte

Un sondage est un message de type `poll` dont le texte est la question ; ses options, ses votes et son
échéance vivent dans `Poll` / `PollVote`, écrits par la passerelle seule. Pour compter les votes, refuser
une option inconnue et fermer à l'échéance, le serveur doit LIRE les options et les choix.

Dans une conversation `e2ee`, le serveur ne voit jamais le clair (directive #9224 / #9229). Ranger la
question chiffrée et les options en clair à côté ferait fuir l'essentiel du contenu ; tout chiffrer
retirerait au serveur ce qui fait le sondage (décompte, unicité du vote, échéance).

### Décision

- **Création refusée** dans une conversation `e2ee` : `409 POLL_E2EE_UNSUPPORTED`, avant tout envoi de
  message. Fail-closed : aucune ligne n'est écrite.
- **Vote et retrait refusés** (`409 POLL_E2EE_UNSUPPORTED`) sur un sondage créé avant le passage de la
  conversation en bout en bout (irréversible, #12949) : un vote est un signal en clair, comme une réaction
  (#13142).
- **Lecture des résultats permise** : ils ont été écrits en clair, avant le passage ; les servir n'en révèle
  pas davantage que l'historique en clair déjà lisible.
- Les refus se posent APRÈS le contrôle d'accès : un non-membre reçoit `403`, jamais un `409` qui lui
  dirait le régime.
- Modes `server` et `hybrid` : inchangés, le serveur lit le clair.

### Conséquences

- Les clients n'offrent pas « Sondage » dans une conversation chiffrée (l'interface le dit, comme pour les
  autres features serveur absentes en `e2ee`).
- Un sondage chiffré (décompte côté appareils par messages de contrôle) reste possible plus tard ; il se
  décidera dans sa propre issue.

### Fichiers

`packages/shared/types/poll.ts`, `services/gateway/src/services/polls/pollService.ts`,
`services/gateway/src/routes/conversations/polls.ts`.
