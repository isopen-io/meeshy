## 2026-11-17 : Mon profil se synchronise entre mes appareils — `profile:updated`, sur `user:<moi>` seulement, porte l'instantané de mes langues, de mon nom, de ma photo et de ma bannière

**Issue** : #18924 (revue des caches du 2026-11-17, #18909).

### Contexte

Changer sa langue, son nom ou sa photo sur un appareil ne se voyait pas sur les
autres. `user:updated` part vers les rooms PERSONNELLES des partenaires
(`getDistinctConversationPartnerUserIds`, `userId: { not: userId }`) et exclut
l'auteur ; sa charge est filtrée sur le profil PUBLIC (`publicProfileChanges`),
où les langues n'ont pas leur place. `announceConversationLanguageChange` est un
bus interne, pas un événement socket. Un iPhone et un Android connectés
gardaient donc le Prisme `fr` d'un compte passé en `en` sur le web jusqu'à la
prochaine lecture de `GET /me` (jusqu'à 30 min) ou une reconnexion.

### Décision

**1. Un événement NEUF, `profile:updated`, sur `user:<moi>` seulement.** Pas un
élargissement de `user:updated` : ses deux audiences (mes partenaires, mes
appareils) n'ont pas droit à la même charge, et la confondre ferait voyager mes
langues vers des tiers. Le nom suit `profile:decor-updated` (#10632), l'autre
moitié de mon profil synchronisée entre mes appareils. Un ancien client ne
l'écoute pas, et rien ne change pour lui ; `user:updated` ne perd aucun champ.

**2. Sa charge est un INSTANTANÉ, pas un delta.** Les dix champs
(`OWN_PROFILE_FIELDS` : les trois langues du Prisme, les quatre composants du
nom, la photo, la bannière) tels que la ligne les porte après l'écriture, plus
`userId` et `updatedAt` (`User.updatedAt`, le même instant que sert `GET /me`).
Un événement perdu est réparé par le suivant ; deux événements reçus dans le
désordre, ou un événement plus ancien qu'une relecture de `GET /me`,
s'arbitrent par `updatedAt` : `ownProfileSnapshotIsStale` (`packages/shared`)
n'écarte que ce qu'il PROUVE plus ancien.

**3. La charge se compose chez l'émetteur, champ par champ, et passe par le
schéma du contrat avant de partir** (`routes/users/own-profile-sync.ts`). Une
ligne qui ne le satisfait pas ne diffuse rien : on n'invente pas l'instant sur
lequel les clients arbitrent.

**4. Seules les écritures qui CHANGENT un champ de l'instantané diffusent** —
`PATCH /users/me` quand une langue ou un nom change, `PATCH /users/me/avatar`,
`PATCH /users/me/banner`, `PATCH /users/me/username` (le pseudo est l'un des
quatre composants du nom ; son `select` lit désormais l'instantané entier).
Une bio, une ville ou un réglage seuls ne diffusent rien : un « rien n'a
changé » enverrait mes autres appareils réconcilier un non-événement. Les
écrivains se cherchent par CHAMP de l'instantané, pas par route : c'est en
énumérant ceux du pseudo que le quatrième a été trouvé.

Sur `PATCH /users/me`, « change » se mesure contre la ligne lue AVANT
l'écriture (`ownProfileSnapshotChanged`, sur les dix champs), jamais par la
PRÉSENCE d'un champ dans le corps : l'iOS publié renvoie prénom, nom et nom
affiché inchangés à chaque enregistrement (#13825), et une langue se réécrit à
l'identique. Mesurer la présence diffusait donc à chaque enregistrement d'une
bio (constat de l'audit adversarial). Une écriture de langue seule ouvre une
lecture de la ligne de plus, par clé primaire ; les colonnes lues
(`OWN_PROFILE_SELECT`) sont tenues égales à `OWN_PROFILE_FIELDS` par le
compilateur.

**Seuls les champs qui DIFFÈRENT de la ligne lue s'écrivent** (#19352,
`omitUnchangedSnapshotFields`). La comparaison « avant / après » ne dit vrai que
si l'écriture n'a rien posé d'autre que ce qu'elle compare : un nom renvoyé à
l'identique, écrit tel quel, écraserait un renommage fait par un autre appareil
entre la lecture et l'écriture, et rien ne partirait (la base et les partenaires
porteraient l'ancien nom, mes autres appareils le nouveau). Une valeur égale à la
ligne lue n'est pas une écriture.

**5. La diffusion est un canal LATÉRAL** : rien dans `announceOwnProfileUpdated`
ne lève, et une écriture faite ne se rapporte jamais comme un échec.

Sur `PATCH /users/me`, elle part DANS l'op journalisée, juste après l'écriture
du profil et avant les écritures voisines (préférence de traduction automatique,
profil vocal). Un rejeu ne rejoue pas l'op : « jamais sur un rejeu » tient sans
test de verdict, et une conclusion du journal qui lève après une écriture faite
(500) ne perd plus l'annonce (#19352). La fenêtre d'un processus mort entre
l'écriture et l'annonce se ferme par `reclaimed` (`withMutationVerdict`) : quand
l'op est rejouée sur une réservation ABANDONNÉE, la route annonce sans comparer —
l'instantané est absolu et arbitré par `updatedAt`, le refaire ne coûte qu'un
message.
Une écriture APPLIQUÉE dont la réponse se perd (`user.update` écrit puis lève)
supprime la réservation, et sa reprise ne voit plus aucun changement : avant que
l'erreur remonte, la route relit la ligne au mieux et annonce si l'instantané a
changé (`announceIfWrittenDespiteFailure`, F1 de l'audit du lot). **Résidu
assumé** : un processus mort entre l'écriture et l'annonce d'un geste SANS
`X-Client-Mutation-Id` (le web) n'a aucune réservation à reprendre ; mes autres
appareils restent sur l'ancien instantané jusqu'au prochain `GET /me` ou au
prochain vrai changement.
Une voisine qui lève répond 500 sur une ligne DÉJÀ écrite : diffusée après
elles, l'annonce était perdue, et la reprise du client — qui ne change plus rien
(§ 4) — ne la rattrapait jamais. Le reste de la suite (écritures voisines,
`user:updated` vers les partenaires) se rejoue sur un rejeu, par décision : c'est
ce qu'une reprise doit refaire.

### Ce que les clients font

Chacun écoute `profile:updated`, valide la charge à sa frontière, écarte un
instantané périmé (`ownProfileSnapshotIsStale` contre le `updatedAt` du profil
tenu), puis PROJETTE les dix champs sur la session sans relecture réseau — le
Prisme (`preferredLanguages`) se recalcule depuis les trois langues.

### Conséquences

- L'appareil qui a écrit reçoit l'écho de son écriture : c'est l'instantané
  qu'il tient déjà, appliqué sans effet.
- `socket-event-orphan-gate` porte `profile:updated` dans `SANS_LECTEUR` jusqu'à
  ce que le premier client le cite ; l'entrée en sort dans le lot qui l'écrit, et
  `socket-event-platform-parity-gate` prend le relais tant qu'un des trois manque.
- Un changement fait par l'ADMINISTRATION (`user-management.service.ts`) ne
  passe pas par ces routes et ne diffuse pas : hors du périmètre de #18924, qui
  vise les gestes du compte lui-même.
