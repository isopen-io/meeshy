## Faire importer un module partagé par un module très importé hérite de TOUS les doubles partiels de ses importateurs

**2026-11-30** · mesuré en livrant #21078 · `services/gateway`

### Ce qui s'est passé

Le lot portait un compteur de débit depuis une `Map` d'instance de
`NotificationService` vers le limiteur partagé du dépôt
(`utils/rate-limiter.ts`). Un import de plus, dans un module de service : la
modification la plus anodine du lot.

**Dix-neuf suites se sont mises à échouer AVANT leur premier témoin**, sur :

```
TypeError: Cannot read properties of undefined (reading 'child')
  at Object.<anonymous> (src/utils/rate-limiter.ts:23:31)
  at Object.<anonymous> (src/services/notifications/pair-notification-budget.ts)
  at Object.<anonymous> (src/services/notifications/NotificationService.ts)
```

`rate-limiter.ts` construit son journal AU CHARGEMENT
(`const logger = enhancedLogger.child({ module: 'RateLimiter' })`). Or ces
suites REMPLACENT `logger-enhanced` par un double qui ne liste que les loggers
dont elles se croyaient clientes :

```ts
jest.mock('../../../utils/logger-enhanced', () => ({
  notificationLogger: { info: jest.fn(), /* … */ },
  securityLogger: { logViolation: jest.fn() },
}));          // ← pas d'`enhancedLogger` : il n'en fallait pas, hier
```

Aucune de ces suites ne parle de débit. Aucune n'avait tort à la date où elle a
été écrite. C'est la fermeture transitive de leurs imports qui a changé, pas
elles.

### Ce que la pile raconte, et pourquoi elle trompe

La pile accuse `rate-limiter.ts:23`, puis le module neuf du lot. Elle ne nomme
**jamais** le `jest.mock` fautif, qui est pourtant la cause : le double est un
argument de configuration, il n'apparaît dans aucune trame. Le réflexe est donc
d'accuser le module importé — ou, pire, de conclure que le portage est mauvais.

> C'est la forme bruyante du piège que le `CLAUDE.md` du paquet décrit déjà
> (« un double PARTIEL perd en silence tout ce que le module GAGNE »). Ici il ne
> cache rien : il casse. La version silencieuse est plus chère ; celle-ci est
> seulement déroutante.

### La règle

**Avant d'ajouter un import à un module que des dizaines de suites montent,
demander : ce que j'importe fait-il quelque chose AU CHARGEMENT ?** Un journal,
un client, un registre, un `setInterval` construits au niveau module sont autant
de préconditions imposées, en silence, à tous les harnais de tous les
importateurs — présents et futurs.

Deux réponses, et il faut les deux :

1. **Charger paresseusement ce dont on n'a pas besoin à l'import.** Le seau se
   construit au premier débit (`require` dans la fabrique), donc une suite qui
   ne débite rien ne paie pas la chaîne. C'est aussi la paresse qu'emploient
   déjà les deux autres budgets du dépôt.
2. **Prolonger les doubles au lieu de les remplacer**, ce que le `CLAUDE.md`
   prescrivait déjà : `...jest.requireActual('…/logger-enhanced')` puis la
   surcharge ciblée. Un double prolongé encaisse l'élargissement du module ; un
   double-liste ne l'encaisse jamais, et son échec arrive toujours dans le lot
   de quelqu'un d'autre.

### Le corollaire de mesure

**Un rouge qui nomme un module partagé dans sa pile ne dit pas que le module
partagé est en cause.** Avant d'y toucher, regarder ce que le TÉMOIN mocke : la
question n'est pas « ce module est-il importable ? » mais **« qu'est-ce que ce
harnais a promis de fournir, et le fournit-il encore ? »**.
