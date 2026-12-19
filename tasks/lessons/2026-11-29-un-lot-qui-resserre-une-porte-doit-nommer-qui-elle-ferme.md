## Un lot qui resserre une porte doit nommer QUI elle ferme, pas seulement QUOI

**Mesuré le 2026-11-29**, audit adversarial de #20906, constat C5. Le lot se
croyait explicitement neutre sur ce point : il écrivait « ce lot ferme les PORTES
qu'il franchit ; il ne décide pas s'il faut le déconnecter ». **Il décidait
davantage, et dans le sens qui perd du contenu.**

La loi extraite — les quatre morts d'un lien de partage : échéance, fermeture,
ligne supprimée, révocation différée — est une propriété du **LIEN**. L'effet est
sur des **PERSONNES**, et derrière un même lien il y en a deux populations qui
n'ont ni le même chemin de révocation ni le même recours :

| population | qui la révoque | ce que les trois morts neuves lui font |
|---|---|---|
| invité **ANONYME** (`type: 'anonymous'`) | `revokeShareLinkGuests` — `shareLinkActiveGuestsWhere` porte `type: 'anonymous'` | un fail-closed sur une révocation manquée : rien de neuf, et c'est le bon sens d'erreur |
| **INSCRIT** entré par lien | **personne** (#20896) — `link-admission.ts` l'appelle « un membre à part entière » | l'expulsion, intégrale et silencieuse |

Les trois morts neuves ne frappaient donc, en pratique, **que la population que
personne n'avait décidé d'expulser** — et le prix n'était pas une remise
différée :

- plus de `message:edited` ni d'`attachment-updated` ;
- `excludedQueueKeys` ⇒ la file hors ligne fait `continue` ⇒ **aucune entrée
  créée**, donc le contenu n'est pas différé, il n'existe pas ;
- `403` sur les octets ⇒ images cassées ;
- pendant que `GET …/messages` continue de lui servir le fil, parce que cette
  porte-là ne lit que l'échéance (#20916).

Et la suppression de ligne n'est pas marginale : le nettoyage des liens échus
supprime la ligne après avoir révoqué les invités ANONYMES, et la purge d'un
compte supprime tous ses liens. **Purger un compte expulsait du temps réel chaque
inscrit entré par ses liens.**

### Ce qui rend l'angle mort structurel

Le lot a instruit la **loi** et pas sa **portée**. Les quatre morts se vérifient
en lisant `ConversationShareLink` colonne par colonne — c'est un travail fini,
qui a l'air complet, et qui l'est : l'audit n'a trouvé aucune cinquième mort. La
question « et sur qui ça tombe ? » ne se pose pas en lisant le modèle du lien ;
elle se pose en lisant **qui d'autre porte un `shareLinkId`**.

> Devant un resserrement de porte, demander : **quelles populations franchissent
> cette porte, et pour chacune, qu'est-ce qui la révoque PAR AILLEURS ?** Une
> population que rien d'autre ne révoque est une population dont ce lot décide le
> sort — donc une décision produit, pas une implémentation.

### La forme du correctif porte la rétrocompatibilité dans son ORDRE

```ts
if ('missing' in link) return guest.kind !== 'anonymous';
if (shareLinkHasExpired(link, now)) return false;   // les DEUX populations : l'état d'avant
if (guest.kind !== 'anonymous') return true;        // #20896 non tranché
```

L'échéance se juge **avant** le `kind`, les trois autres après. Inverser les deux
tests expulserait l'inscrit d'un lien ÉCHU — une régression que la seule lecture
du `kind` ne montre pas, et qu'un témoin gèle désormais.

Détail : `tasks/realtime-sync-audit-2026-11-29-20906.md` § Addendum.
