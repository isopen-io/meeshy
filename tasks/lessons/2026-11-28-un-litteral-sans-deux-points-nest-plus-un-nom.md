# Un littéral sans deux-points n'est plus un nom (2026-11-28, #20808)

## La leçon

**Le deux-points de `entity:action` n'est pas une convention de forme : c'est ce
qui rend un littéral AUTO-IDENTIFIANT comme nom d'événement.**

Un relevé qui cherche `['"]entity:action['"]` mesure « un client cite cet
événement ». Le même relevé privé du deux-points mesure « ce mot apparaît chez le
client » — et ce n'est pas une version dégradée de la première question, c'est une
autre question.

## Comment on l'a payée

#20791 a trouvé que son relevé partagé était aveugle aux noms sans deux-points
(`authenticate`, `heartbeat`, `error`, et un quatrième qu'il n'avait pas vu,
`authenticated`). Il a posé le remède évident : balayer la sous-chaîne pour ces
noms-là.

Les quatre noms sont des mots ORDINAIRES. Le vocabulaire produit les emploie
déjà : `glyph: 'heartbeat'` (icône d'admin), `StickerAnimation.HEARTBEAT`
(autocollants), `tone: 'error'`, `response["error"]`,
`session.status === 'authenticated'`, une colonne SQLite `"authenticated"`.

**Résultat mesuré** : on retire les DEUX émetteurs réels du battement applicatif,
et la garde écrite la veille pour attraper « un canal montant qu'aucun client
n'émet » reste **VERTE** — l'icône d'admin du web la crédite. Son propre témoin
(`expect(colonless.has('heartbeat')).toBe(true)`) passait dessus.

## La règle

**Dans un cliquet, un faux POSITIF est pire qu'un faux NÉGATIF.** Un instrument
qui crie à tort finit désarmé (cycle 107) ; un instrument vert pour la mauvaise
raison est pire — on compte sur lui, et il couvre exactement la classe de défauts
qu'il prétend garder.

Donc : quand une forme reconnaissable disparaît, **on la remplace par une
POSITION, jamais par une recherche plus large.** Ici : argument d'un verbe de
socket, ou valeur d'une constante de nom d'événement.

Et la position se vérifie par un **témoin de LEURRE** : des mots présents dans
les sources pour une autre raison, qui voyagent avec le vrai nom dans le même
appel, pour que le témoin compare l'ensemble RENDU. Un relevé devenu universel ne
peut alors pas passer en rendant le vrai nom juste.

## Le corollaire de forme

**Un verbe se reconnaît sur l'identifiant ENTIER ou son suffixe camelCase, jamais
sur une sous-chaîne.** `section('monitoring', …)` compte comme un `on(` si on
cherche `\w*on\s*\(` : « secti-**on** ». Le même piège vaut pour `off`, `once`,
`emit`.

## Le corollaire de mesure

Un relevé étendu coûte. Le premier jet construisait dix regexes et les éprouvait
une par une par fichier : le balayage partagé doublait. **C'est un témoin de
STRUCTURE qui l'a dit** (« le relevé global est exactement l'UNION des relevés par
plateforme »), en dépassant le délai de vitest — il ne mesurait pas le temps, mais
le délai a transformé le coût en rouge. Une alternance unique par forme rend le
même verdict pour le prix d'un passage.

> Avant de conclure qu'un témoin rouge accuse la logique, lire son message : un
> `Test timed out` n'est pas un désaccord de verdict.

## Voir aussi

- `tasks/realtime-sync-audit-2026-11-28-20808.md` — le relevé et les trois mutations
- `tasks/realtime-sync-audit-2026-11-28-20791.md` — la garde dont ce lot solde l'angle mort
- leçon 261 — une énumération porte deux affirmations, y compris quand elle
  énumère la limite d'un instrument
