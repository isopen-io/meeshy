## Les packs d'exemple quittent la boutique : plus aucun registre d'exemple n'est lu, et le pack de stickers d'exemple n'est plus listé qu'à qui l'a installé (2026-12-24, #26352)

**Statut** : adoptée. Décision du porteur du 2026-12-24 : « on n'a pas besoin de boutique d'exemple, on a la boutique Meeshy et c'est suffisant ».

**Contexte.** Trois packs « Exemple · … » existaient, sur le staging seulement (#10157) : `exemple-savane` (cadres) et `exemple-prestige` (fonds, payant), lus dans `packages/shared/design/packs/samples/` sous `PACK_SAMPLES=1` ; et `exemple-meeshy` (stickers), une ligne `StickerPack` approuvée, écrite par un script lancé à la main contre le staging. La production n'en a jamais servi aucun.

**Décision.**

- **L'interrupteur `PACK_SAMPLES` quitte le dépôt des deux côtés** : la composition de staging ne le pose plus, et `loadPackIndex` ne lit que `REGISTRY_FILES`. Aucune variable ne peut plus armer un registre d'exemple. Témoin : `__tests__/unit/config/pack-samples-staging-only.test.ts` (aucune composition, aucune source servie, aucun slug d'exemple au registre du dépôt).
- **Les deux fichiers de `packs/samples/` restent, comme jeux d'essai.** Ils portent deux formes qu'aucun registre réel ne porte : un contrat de cadres de schéma 1 et le seul pack à prix du dépôt. Les suites les posent à la place du registre de leur domaine (`__tests__/helpers/pack-sample-index.ts`). Leurs fichiers restent dans le magasin, hors de toute liste blanche : `/pack-assets` ne les sert pas.
- **Le pack de stickers d'exemple quitte le dépôt** : `samplePackPublisher.ts`, son script, son témoin et ses quatre images.
- **Sa ligne en base ne se supprime pas** : aucune route ne retire un pack de tiers approuvé, et des stickers en ont été envoyés. Le retrait est une règle de LECTURE, `services/packs/retiredStickerPacks.ts`, consultée par deux sites seulement :
  - la boutique des packs publiés (`prismaStickerPackStore.catalogue`), seul endroit qui les LISTE, donc `/sticker-packs`, `/packs/shop`, `/publishers/:slug/shops` et le compte de « Mes packs » : un pack retiré n'y paraît qu'à qui l'a installé. C'est la loi d'un pack du registre sorti de sa fenêtre (`isPackShelved` : offert maintenant, ou déjà tenu) ;
  - le dépôt d'une proposition (`PackSubmissions.submit`) : le slug est refusé (`reserved-slug`), pour qu'un pack neuf ne naisse pas sous un nom que la boutique ne montre plus.

**Rétrocompatibilité.** Aucune route, aucun événement, aucune forme de réponse ne change : une liste perd une entrée. Détail, installés, installation, retrait, versions et fichiers d'`exemple-meeshy` répondent par son slug comme avant : un sticker déjà envoyé reste lisible, et qui l'a installé le garde dans ses onglets et dans « Mes packs », d'où il peut le retirer. `/sticker-packs` reste figée à l'octet (`sticker-packs-frozen-responses`, inchangé).

**Ce qui est perdu, en connaissance de cause.** Sur le staging, un fond `exemple-prestige` ou un cadre `exemple-savane` déjà choisi n'a plus de pack ni de fichier servi après le déploiement. Et plus aucun pack OFFICIEL n'a de prix (mesuré : aucun registre de `packages/shared/design` ne porte `price`) : l'achat d'un pack du registre en Meeshes ne se recette plus à la main sur le staging, seulement par ses suites. Un pack d'apparence de tiers peut toujours en porter un.

**Alternatives écartées.** Supprimer la ligne `exemple-meeshy` en base : casse les stickers déjà envoyés et les installations. La masquer pour tous, installés compris : « Mes packs » lit la même boutique, le pack y disparaîtrait chez qui le tient, sans autre endroit d'où le retirer sur un client livré. Garder `PACK_SAMPLES` éteint : un interrupteur que plus rien n'arme reste une porte.
