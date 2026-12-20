## Cycle 317 — réservation (#25058)

**Date** : 2026-12-20 · **Branche** : `claude/exciting-planck-hc60es` ·
**Lot précédent de la routine** : cycle 316 (#25049), dont ce lot prend le suivi
qu'il a nommé.

Rapport en cours d'écriture — ce commit RÉSERVE le lot (#5243) avant la première
ligne de logique.

### Le constat d'entrée, déjà mesuré

`OutboxRecord.status: OutboxStatus` est la **troisième** colonne d'enum non
optionnelle d'un record GRDB, et elle ne tient **ni** le repli de #25049 **ni**
la purge de #24931.
