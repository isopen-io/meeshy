# Deux défauts de la même forme ont des réparations OPPOSÉES, et ce qui les sépare est ce que le reste du système sait LIRE

**Date** : 2026-11-28 · **Lot** : #20817 · **Jumelle** : #16687

## Le fait

Deux défauts énoncés dans les mêmes mots — « une room n'a pas pu être
rejointe, et la socket est inscrite quand même » — ont reçu deux réparations
inverses, à six semaines d'écart, et les deux sont justes :

| room | #16687 | #20817 |
|---|---|---|
| `conversation:<id>` | **inscrire**, et poser un MARQUEUR que la file hors ligne lit | — |
| `user:<id>` | — | **REFUSER la connexion** |

#16687 avait écrit sa raison, et elle est bonne : retenir l'inscription
« troquerait un défaut contre trois », parce que `connectedUsers` porte aussi la
présence, `user:status` et le nettoyage à la déconnexion.

Transposer cette phrase à la room personnelle était le piège, et il est
confortable : même fichier, même fonction, même symptôme, raison déjà écrite par
quelqu'un qui avait réfléchi.

## Ce qui les sépare

**Pas la gravité, pas la population, pas la fréquence.** Ce que le RESTE du
système sait lire :

- une room de conversation décide d'une **LIVRAISON**, et la file hors ligne
  peut la rattraper — à condition qu'on le lui DISE, ce qu'un marqueur fait ;
- une room personnelle décide d'une **EXCLUSION** (`exceptSeparated` porte sur
  les rooms `user:`), et **rien** ne peut la rattraper : `except()` opère sur des
  NOMS DE ROOM, donc un marqueur porté par la socket n'est lisible par aucune
  exclusion. Il n'y a rien à retirer d'une room qu'on n'a pas rejointe.

Le marqueur n'est pas « moins bon » ici : il est **impossible**. Et le refus
n'était pas « plus prudent » là-bas : il aurait coûté trois régressions.

## La question à poser

Devant un défaut dont la jumelle est déjà réparée, ne pas demander *« qu'a fait
la jumelle ? »* mais :

> **« qui LIT la réparation que la jumelle a choisie, et ce lecteur existe-t-il
> pour mon site ? »**

Un marqueur, un drapeau, un verdict n'ont de valeur que par leur lecteur. La
réparation d'une jumelle énonce un MÉCANISME ; elle ne dit jamais si le
mécanisme est branché chez vous. C'est la leçon « qui AFFICHE ce que le
résolveur élit ? » (cycle 122) déplacée d'un contenu servi vers une garde : un
correctif dont la valeur n'atteint aucun lecteur n'a corrigé personne.

## Le corollaire de coût

Choisir le refus a obligé à mesurer ce que le refus coûte, et la mesure a rendu
une dette que personne ne cherchait : **la loi « une coupure décidée par le
serveur se rattrape » existe en DEUX miroirs sur trois** — iOS et Android la
portent explicitement (`SocketDisconnectPolicy`), le web n'a rien, et
`reconnection: true` ne couvre pas une fermeture décidée par le serveur (#20823).

> **Une réparation fail-closed est un contrat avec le client.** Avant de fermer
> une porte, mesurer qui sait la rouvrir — et sur les trois plateformes, jamais
> sur celle qu'on a sous la main.
