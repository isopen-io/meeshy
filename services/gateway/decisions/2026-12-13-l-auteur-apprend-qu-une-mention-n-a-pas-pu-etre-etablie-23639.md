## L'auteur apprend qu'une mention n'a pas pu être établie (#23639)

> **SQUELETTE — lot en cours.** Ce fichier réserve le lot et instruit les quatre
> questions que #23639 demande de trancher AVANT d'écrire. Il est poussé avant
> la première ligne de logique (§ « La branche poussée tôt »).

### Le défaut

#23587 a fermé le côté serveur : une liste de mentionnables illisible n'établit
plus rien et ne détruit plus les mentions d'un message édité. **L'abstention est
SILENCIEUSE** : l'auteur voit son message partir, et rien ne lui dit que son
`@Alice Dupont` n'a atteint personne. Le seul signal est une ABSENCE de
surlignage — et une absence n'est pas un message, surtout sur un client qui met
la réponse en cache (`staleTime: Infinity` côté web).

Et le défaut n'est pas seulement sur l'édition : `messageNewPayload.ts` sert
`validatedMentions: message.validatedMentions ?? []`, donc une résolution non
établie part sur le fil comme **« aucune mention »**.

### Les quatre questions, tranchées

**1. Qui est le destinataire du signal ? — L'AUTEUR SEUL.** Le canal est donc
l'ACCUSÉ (réponse REST et ack socket), jamais la diffusion. Un lecteur tiers n'a
rien à faire d'une mention non résolue, et la diffuser la lui apprendrait.

**2. Que fait le client ? — (b) il le DIT à l'auteur.** L'issue note que « (a)
réessayer en déclarant les ids explicitement est la seule qui répare » — vrai, et
c'est la raison pour laquelle (a) n'est pas ce lot : une mention tapée en texte
brut (`@alice`) n'a **aucun id** à redéclarer, donc (a) ne couvre que les
mentions issues du sélecteur et laisse l'autre moitié silencieuse. Le milestone
promet « ou son auteur l'apprend », pas « le serveur répare » : (b) le tient pour
TOUTES les mentions. (a) devient une issue de suite, et le champ posé ici est
exactement ce dont elle aura besoin.

**3. Rétrocompatibilité — le champ est ADDITIF et son ABSENCE ne dit rien.**

| ce que l'accusé porte | phrase | le client |
|---|---|---|
| `validatedMentions: [...]`, pas de marqueur | j'ai calculé : voici | écrit |
| `validatedMentions: []`, pas de marqueur | j'ai calculé : aucune | efface |
| **`mentionsUnresolved: true`** | **je n'ai pas pu calculer** | **garde, et le dit à l'auteur** |
| ni l'un ni l'autre (serveur d'avant ce lot) | muet | garde — le comportement d'aujourd'hui |

Changer la FORME de `validatedMentions` (un type somme) était l'autre option :
rejetée, parce qu'un client livré le décoderait en échec — le dépôt a déjà payé
ce prix (un décodeur strict rend l'élargissement plus cher que le nom neuf,
cycle 128). Un champ neuf est ignoré par les clients livrés : aucune bascule
(#9223).

**4. Les trois clients — ce lot en sert UN, et le dit.** Le critère de fin
demande « au moins un client l'honore ». C'est le **web**, dont la suite tourne
en local. iOS et Android reçoivent chacun leur issue de suite : le champ étant
additif, leur silence actuel reste le comportement d'aujourd'hui, jamais une
régression.

### La forme : un seul site écrit le champ

Deux helpers, sur le patron de `bridgeComputed` / `bridgeNotComputed`
(`unreadBridgeField.ts`) : **le seul état qui EFFACE est celui qu'on écrit en
connaissance de cause**, et un émetteur futur qui ne sait rien des mentions ne
peut pas détruire par omission.

### Ce qui reste à écrire

- les deux helpers et leur site unique ;
- les accusés d'ENVOI et d'ÉDITION, REST et socket ;
- le web : l'auteur l'apprend ;
- les témoins de contrat, partant de la charge RÉELLE et traversant la
  (dé)sérialisation des deux côtés.
