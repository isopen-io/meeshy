/**
 * Le cliquet de #23894 — chaque site CAPABLE de déclarer l'adresse de son
 * émission vivante la déclare.
 *
 * Le détail de la règle, de ses quatre limites et de la réparation attendue vit
 * dans `live-audience-declaration-sweep.ts`. Ce fichier gèle les inventaires, et
 * prouve d'abord que le balayage BALAIE — une garde négative dont le relevé rend
 * `[]` reste verte, et c'est le piège exact de cette famille de cliquets.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';

import {
  ADRESSE_DECIDEE_ROOM_ONLY,
  GATEWAY_SRC,
  NON_INSTRUIT,
  RELAIS_RESOLUS,
  siteKey,
  sweepEnqueueSites,
  sweepReach,
} from './live-audience-declaration-sweep';

describe("#23894 — l'adresse de l'émission vivante se DÉCLARE à chaque site capable de le faire", () => {
  it('le balayage ATTEINT la famille — mesuré par le balayage LUI-MÊME', () => {
    const reach = sweepReach(GATEWAY_SRC);

    // Des planchers volontairement BAS : un plancher qui suit la valeur du jour
    // se casse au premier lot qui ajoute un enfilage, et ce n'est pas ce qu'on
    // garde ici — on garde « la chaîne de dérivation rend encore quelque chose
    // à chacun de ses trois maillons ».
    expect(reach.paramsTypes).toBeGreaterThanOrEqual(3);
    expect(reach.entryPoints).toBeGreaterThanOrEqual(5);
    expect(reach.sites).toBeGreaterThanOrEqual(12);

    // Et le maillon que les trois premiers ne gardent pas : un balayage qui
    // trouve ses sites mais ne reconnaît plus AUCUNE déclaration rendrait un
    // inventaire de dette maximal, donc un rouge qui accuse le dépôt au lieu de
    // l'instrument.
    expect(reach.declaring).toBeGreaterThanOrEqual(10);
  });

  it("aucun site NU hors des deux inventaires, et chacun des deux dit sa propre phrase", () => {
    const nus = sweepEnqueueSites(GATEWAY_SRC)
      .filter((site) => site.verdict === 'nu')
      .map((site) => `${siteKey(site)} « ${site.call} »`);

    const inventories = [...ADRESSE_DECIDEE_ROOM_ONLY, ...NON_INSTRUIT].map((entry) => entry.key);

    // Un message d'échec qui NOMME le site : sans lui, le cliquet dit « 1 au
    // lieu de 0 » et laisse chercher dans vingt sites.
    expect(nus.filter((site) => !inventories.some((key) => site.startsWith(`${key} `)))).toEqual([]);

    // Les deux inventaires sont VIDES au 2026-12-14, et c'est un état à
    // défendre : les 14 sites capables déclarent tous.
    expect(ADRESSE_DECIDEE_ROOM_ONLY).toEqual([]);
    expect(NON_INSTRUIT).toEqual([]);
  });

  it("un INDÉCIDABLE rougit tant qu'il n'a pas sa résolution écrite", () => {
    const undecidable = sweepEnqueueSites(GATEWAY_SRC)
      .filter((site) => site.verdict === 'indécidable')
      .map(siteKey);

    // Les deux sens comptent, et aucun ne subsume l'autre. Un site indécidable
    // ABSENT de la liste est un relais qu'il faut lire ; une entrée EN TROP est
    // un site devenu lisible — retirer sa ligne fait partie du correctif, sans
    // quoi l'inventaire se fossilise et cesse de dire quoi que ce soit.
    expect(undecidable.filter((key) => !RELAIS_RESOLUS.some((entry) => entry.key === key))).toEqual([]);
    expect(RELAIS_RESOLUS.filter((entry) => !undecidable.includes(entry.key)).map((e) => e.key)).toEqual([]);

    // Et une résolution est une PHRASE, pas une case cochée : elle doit nommer
    // d'où vient la déclaration, sans quoi l'inventaire certifie ce que
    // l'instrument refusait précisément de certifier.
    for (const entry of RELAIS_RESOLUS) expect(entry.resolution.length).toBeGreaterThan(40);
  });
});
