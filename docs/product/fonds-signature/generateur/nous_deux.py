"""« Nous deux » (#26002) : un couple, en contre-jour, dans une quinzaine de décors.

    python3 nous_deux.py /tmp/nous-deux            # puis : cd packages/shared && bun scripts/compose-nous-deux-wallpapers.ts /tmp/nous-deux

écrit `<clé>.json` (le modèle COMPLET, profondeur comprise) dans le dossier donné ;
`packages/shared/scripts/compose-nous-deux-wallpapers.ts` les valide et les pose dans le pack SERVI `nous-deux`, que la
passerelle publie sans qu'aucun client ne l'embarque. Tout est déterministe.

Lui : 35 à 40 ans ; elle : 20 à 25 ans ; sveltes et sculptés, peau noir ébène, vêtus de blanc doré, bagues, anneaux
d'oreille et piercing d'arcade. La peau est MATE (encre pleine), relevée de reflets BRILLANTS (lumière de contour, or des
bijoux). Couleurs par rôle : `ink` la peau et les silhouettes, `soft` le blanc doré, `accent` l'or (fixé par la palette,
jamais l'accent du lecteur), `base` le ciel.
"""
import json
import os
import sys

from nous_deux_decors import SCENES

W, H = 600, 1000
MAX_SCENE_PATHS, MAX_PATH, MAX_TOTAL = 48, 4000, 24000


def design(key, palettes, paths, depth):
    return {'key': key, 'style': 'illustration', 'palettes': palettes, 'scene': {'viewBox': [0, 0, W, H], 'anchor': 'bottom', 'paths': paths},
            'fit': 'fill'}, depth


def check(key, scene_paths, depth):
    assert 1 <= len(scene_paths) <= MAX_SCENE_PATHS, f'{key} : {len(scene_paths)} chemins'
    total = 0
    for p in scene_paths:
        assert len(p['d']) <= MAX_PATH, f'{key} : chemin de {len(p["d"])} car.'
        assert p['d'], f'{key} : chemin vide'
        total += len(p['d'])
    assert total <= MAX_TOTAL, f'{key} : {total} car.'
    return total


def build_all(only=None):
    out = []
    errors = []
    for key, make in SCENES.items():
        if only and only not in key:
            continue
        palettes, paths, depth = make()
        paths = [p for p in paths if p['d']]
        try:
            total = check(key, paths, depth)
        except AssertionError as e:
            errors.append(str(e))
            continue
        model, depth = design(key, palettes, paths, depth)
        out.append((model, depth, total))
    assert not errors, ' · '.join(errors)
    return out


if __name__ == '__main__':
    out_dir = sys.argv[1]
    only = sys.argv[2] if len(sys.argv) > 2 else None
    os.makedirs(out_dir, exist_ok=True)
    for model, depth, total in build_all(only):
        with open(os.path.join(out_dir, model['key'] + '.json'), 'w') as f:
            f.write(json.dumps({**model, 'depth': depth}, ensure_ascii=False, separators=(',', ':')) + '\n')
        print(f"{model['key']:28} {len(model['scene']['paths']):3} chemins {total:7} car.")
