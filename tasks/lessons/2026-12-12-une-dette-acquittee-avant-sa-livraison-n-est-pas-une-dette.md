## Une dette acquittée AVANT que sa livraison soit confirmée n'est pas une dette (2026-12-12, #23536)

*Relevé par l'audit adversarial du cycle 258, livré au cycle 260.*

### Ce qui s'est passé

Le registre des jointures d'appel savait exactement quand un `call:end` était dû, et le
disait au bon moment. Son appelant émettait `void request(event, { callId })` — et
`request` avale tout : transport absent, rejet, délai, il rend `null` dans les trois cas.
Or la dette avait déjà été **retirée du registre** par le règlement qui l'avait calculée.
Un départ perdu était donc définitif : ni file, ni réessai, ni trace.

Et le cas où il se perd est exactement celui qui a produit la dette : **une socket tombée
rend `NO_ACK`, donc une dette, donc un départ émis sur la socket qui vient de tomber.** Le
défaut que le lot précédent venait de fermer se rouvrait par le chemin même qui le crée.

### La règle

**Un effet de bord « au mieux » posé sur la sortie d'une loi lui retire sa garantie.** La
loi avait raison ; ce qui manquait est la question d'après — *est-ce arrivé ?* Et elle ne
se pose pas dans la loi, qui n'a pas d'yeux sur le transport, mais au site qui émet.

Le discriminant pratique : **chercher les `void` posés sur le résultat d'une décision que
quelque chose vient d'effacer.** Un `void p` sans `.catch` est déjà interdit ici (leçon
230) ; celui-ci était gardé contre le REJET et pas contre le SILENCE, parce que son
appelant avale le rejet et rend `null`. *Une garde contre l'exception n'est pas une garde
contre la perte.*

### Le corollaire qui décide du réessai

**N'importe quelle RÉPONSE paie la dette, y compris un refus** : `call:end` sur un appel
qu'on ne tient plus rend `NOT_A_PARTICIPANT`, ce qui PROUVE qu'il n'y a plus rien à
quitter. Seul le SILENCE la laisse. C'est la même asymétrie que le jeu de preuve des refus
de jointure, posée un étage plus bas — *une réponse est une preuve, un silence n'en est pas
une* — et elle évite de brûler, à chaque reconnexion et pour rien, un jeton d'un seau
partagé avec le geste nominal.

Et **une borne sans témoin est un piège armé dans l'autre sens** : la carte des dettes est
bornée (une anomalie de réseau n'est pas une file de travail), et son témoin a été prouvé
rouge en portant la constante à 99 — sans quoi la borne se retire en silence.
