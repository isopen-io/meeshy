/**
 * LES JEUX D'ESSAI DE PACKS (#26352) — `packages/shared/design/packs/samples/`.
 *
 * Aucun registre servi ne lit ces fichiers depuis que la boutique d'exemple a
 * quitté le produit (décision porteur du 2026-12-24) : `loadPackIndex` ne
 * connaît que les registres de `REGISTRY_FILES`. Ils restent des jeux d'essai
 * de FORME — un pack de cadres au contrat de schéma 1, et le seul pack du dépôt
 * qui porte un prix — dont le contrat, la couverture et les libellés sont de
 * vrais fichiers du magasin.
 *
 * Une suite qui veut lire l'un d'eux par le VRAI `loadPackIndex` le pose donc à
 * la place du registre de son domaine, dans un dossier de design d'essai que
 * cette fonction crée, lit, puis retire : l'index rendu est tout en mémoire.
 */
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { loadPackIndex, type PackIndex } from '../../services/packs/PackIndex';

const REPO = resolve(__dirname, '../../../../..');

export const PACK_DESIGN_DIR = join(REPO, 'packages/shared/design');
export const PACK_STORE_DIR = join(REPO, 'services/gateway/assets/packs');
export const SAMPLE_GLORY_FRAME_REGISTRY = join(PACK_DESIGN_DIR, 'packs/samples/glory-frame.json');
export const SAMPLE_WALLPAPER_REGISTRY = join(PACK_DESIGN_DIR, 'packs/samples/wallpaper.json');

/** `registries` : pour chaque chemin de registre du dossier de design (`glory-frames/packs.json`), le fichier qui en tient lieu. */
export function loadPackIndexFrom(registries: Readonly<Record<string, string>>, assetsDir: string = PACK_STORE_DIR): PackIndex {
  const design = mkdtempSync(join(tmpdir(), 'meeshy-pack-sample-design-'));
  try {
    Object.entries(registries).forEach(([registry, source]) => {
      mkdirSync(dirname(join(design, registry)), { recursive: true });
      copyFileSync(source, join(design, registry));
    });
    return loadPackIndex([design], assetsDir);
  } finally {
    rmSync(design, { recursive: true, force: true });
  }
}
