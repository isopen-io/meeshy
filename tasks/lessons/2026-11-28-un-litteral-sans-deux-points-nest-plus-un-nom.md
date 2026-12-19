## Le deux-points rend un littéral AUTO-IDENTIFIANT, et le retirer troque un faux négatif contre un faux positif (2026-11-28, #20808)

Le relevé partagé des trois gardes de lecture socket (`client-event-readers.ts`)
reconnaît un nom d'événement par la forme `entity:action`. #20791 a trouvé que
QUATRE noms déclarés ne la suivent pas — `authenticate` et `heartbeat`
(`CLIENT_EVENTS`), `error` et `authenticated` (`SERVER_EVENTS`) — et il n'en
nommait que TROIS, `authenticated` vivant dans une carte de DOMAINE : **la leçon
261 vaut aussi quand l'énumération décrit la limite d'un instrument** et non le
dépôt.

Le remède évident, posé par #20791, balayait la SOUS-CHAÎNE : « ce nom apparaît-il
entre guillemets sous une racine cliente ? ». Les quatre noms sont des mots
ORDINAIRES, et le vocabulaire produit y répond oui sans qu'aucun socket soit en
jeu : `glyph: 'heartbeat'` (icône d'admin web), `StickerAnimation.HEARTBEAT`
(autocollants Android), `tone: 'error'`, `response["error"]` (clé de dictionnaire
iOS), `session.status === 'authenticated'`, une colonne SQLite `"authenticated"`.
Mesuré : on retire les DEUX émetteurs réels du battement applicatif, et la garde
écrite la veille pour attraper « un canal montant qu'aucun client n'émet » reste
**VERTE** — l'icône d'admin la crédite, et son propre témoin passait dessus.

> **Le deux-points n'est pas une convention de forme : c'est ce qui rend un
> littéral auto-identifiant comme nom d'événement.** Sans lui, un balayage de
> sous-chaîne ne mesure plus « un client cite cet événement » mais « ce mot
> apparaît chez le client ». Et **dans un cliquet, un faux POSITIF est pire qu'un
> faux négatif** : un outil qui crie à tort finit désarmé (cycle 107), mais un
> outil vert pour la mauvaise raison couvre exactement la classe qu'il prétend
> garder, et l'on compte sur lui.

La règle : **quand une forme reconnaissable disparaît, on la remplace par une
POSITION, jamais par une recherche plus large** — ici l'argument d'un verbe de
socket ou la valeur d'une constante de nom d'événement. Et la position se vérifie
par un témoin de LEURRE : des mots présents dans les sources pour une autre
raison, qui voyagent AVEC le vrai nom dans le même appel, pour que le témoin
compare l'ensemble RENDU ; un relevé devenu universel ne peut alors pas passer en
rendant le vrai nom juste. Corollaire de forme, payé : **un verbe se reconnaît sur
l'identifiant ENTIER ou son suffixe camelCase, jamais sur une sous-chaîne** —
`section('monitoring', …)` compte comme un `on(` si l'on cherche `\w*on\s*\(`,
« secti-**on** » finissant par `on`. Corollaire de coût, payé aussi : étendre un
relevé coûte, le premier jet construisait dix regexes éprouvées une par une par
fichier et doublait le balayage partagé — **c'est un témoin de STRUCTURE qui l'a
dit** (« le relevé global est exactement l'UNION des relevés par plateforme »), en
dépassant le délai de vitest, donc devant un rouge lire son message avant de
conclure à un désaccord de verdict : un `Test timed out` n'en est pas un. Ce que
l'angle mort cachait vraiment : le parity gate inventoriait `error` comme absent
d'Android quand `SocketManager.kt:265` y branche `socket.on(EVENT_ERROR)`, un
gestionnaire VIVANT, et les DEUX chemins du relevé manquaient le même site pour
deux raisons différentes (constante LOCALE au fichier Kotlin, valeur sans
deux-points) — **fermer un seul chemin n'aurait rien rendu, et c'est pourquoi
personne ne l'avait vu**. Enfin, ce lot a rougi en CI sur un gate qu'il n'avait
pas rejoué — `journal-one-file-per-entry-guard` de la PASSERELLE, qui juge
`tasks/` —, exactement le défaut dont la leçon du 2026-11-22 (#20438) existait
déjà : **la portée d'un gate n'est pas la portée du diff**, et avoir la leçon
écrite ne la fait pas appliquer. Ce qui l'applique est une commande : lister les
fichiers ÉCRITS, pas les répertoires de code touchés, puis chercher qui les JUGE.
