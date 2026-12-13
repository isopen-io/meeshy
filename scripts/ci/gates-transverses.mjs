#!/usr/bin/env node
// SQUELETTE — en cours d'instruction (#23775).
//
// « Quels cliquets TRANSVERSES mon diff peut-il casser ? » se lit par une
// commande, jamais par une liste. Deux régressions du 2026-12-13 (#23701,
// #23722) ont rendu `dev` rouge sur des cliquets que les gates du lot ne
// contenaient pas, et le premier remède écrit — « jouer les trois cliquets de
// budget » — était lui-même une liste choisie à la main.
//
// À instruire : la DÉRIVATION. Un cliquet transverse est un test qui
// INVENTORIE le dépôt (parcours d'arborescence, `git ls-files`, lancement d'un
// compilateur) au lieu d'exercer une unité — et la mesure doit suivre les
// imports d'un cran, parce qu'« une loi portée par un helper devient illisible
// au balayage qui la garde ».
