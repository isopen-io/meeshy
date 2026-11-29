## Un type qui sert de CONTRAT se place par son GRAPHE D'IMPORT, pas par son lieu de naissance

**Date** : 2026-11-29 · **Mesuré pendant** : #20825 · **Famille** : modules, harnais de test

### Ce qui s'est passé

Un type de verdict — la valeur qui dit « j'ai mesuré » ou « je n'ai pas
mesuré » — a été déclaré dans le module où le défaut vivait,
`services/unreadCountsCore.ts`. C'était le lieu naturel : le type y naît, et son
unique producteur est là.

Une dizaine de sites le LISENT (les émetteurs de pastille, la pastille d'app
APNs, les lectures REST). `unreadCountsCore.ts`, lui, tire le graphe du
comptage — visibilité des avis de capture, masquage personnel, journalisation
enrichie, et les échéances de lecture éphémère qui en dépendent.

`services/notifications/conversationUnreadBadge.ts` pose exprès un import
**PARESSEUX** de `MessageReadStatusService`, avec sa raison écrite : « un
producteur de notification n'a aucune raison de charger ce graphe avant d'en
avoir besoin ». Un `import { isUnreadCountKnown } from '../unreadCountsCore'`
posé en tête de ce fichier a annulé cette précaution.

**Mesuré : 39 suites ont cessé de se charger**, sur
`TypeError: Cannot read properties of undefined (reading 'child')` —
`enhancedLogger.child`, dans `routes/conversations/ephemeralReaderDeadlines.ts`,
**à cinq modules de distance du lot**, dans des suites qui doublent
partiellement `logger-enhanced` et n'ont rien à voir avec le non-lu.

### La règle

**Un type qui sert de contrat entre plusieurs sites se place par son graphe
d'import, pas par son lieu de naissance.** Il va dans un module FEUILLE, sans
aucun import, que le producteur ré-exporte si l'adresse historique compte.

Un contrat ne doit rien coûter à qui le lit : son prix n'est pas le type, c'est
tout ce que son fichier entraîne.

### Le discriminant, et pourquoi le symptôme ne le donne pas

Le symptôme ne nomme **ni le type, ni le lot, ni un fichier touché** : il nomme
un module tiers jamais modifié, dans une suite sans rapport. On cherche donc le
défaut là où la lumière est meilleure — dans le module nommé.

La question qui l'attrape : **« ce fichier, qui l'importe DÉJÀ, et que tire-t-il
derrière lui ? »** — posée avant d'y ajouter un export destiné à d'autres
couches. Un `import type` pur ne coûte rien (il s'effface à la compilation) ;
une CONSTANTE ou une FONCTION, si — et un discriminant de type (`isXKnown`,
`xComputed`) est une fonction.

### Corollaire de harnais, mesuré dans le même lot

Les quatre doubles de `MessageReadStatusService` du dépôt rendaient
`new Map()` VIDE là où le vrai service rend **une entrée par clé demandée**.
Tant que l'appelant lisait `?? 0`, la divergence était invisible : le zéro était
**FABRIQUÉ PAR LE DOUBLE**, et trois témoins de pastille passaient pour cette
raison. Le lot a rendu l'absence SIGNIFIANTE, et les trois sont tombés — c'est
le double qu'on corrige, pas le témoin.

> **Un double partiel ne se signale qu'au moment où le contrat devient plus
> précis.** Jusque-là, il est d'accord avec tout le monde.

### Voisines

- `tasks/lessons.md` § 261 — une énumération porte deux affirmations.
- Cycles 86, 91, 93, 104 — un double PARTIEL d'un module perd en silence tout ce
  que le module GAGNE.
