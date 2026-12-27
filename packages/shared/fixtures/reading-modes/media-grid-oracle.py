#!/usr/bin/env python3
"""L'ORACLE des vecteurs de la grille de médias (#25144).

Écrit depuis la DÉCISION du porteur (« les grilles de médias suivent les ratios
de leurs pièces ») et le doc-comment de `packages/shared/utils/media-grid.ts`,
PAS depuis son code : aucun `expected` de `media-grid.vectors.json` n'est le
résultat de la loi TS exécutée. Deux lectures indépendantes de la même phrase
se contrôlent l'une l'autre — c'est ce que les trois miroirs natifs rejouent.

Les `expected` se calculent sur les rapports TELS QU'ÉCRITS dans `input`
(1.333333, jamais 4/3) : le fichier se rejoue donc à 1e-6 près par n'importe
quelle arithmétique, sans compter sur la tolérance des rejeux (1e-4 en TS,
1e-3 en Swift et Kotlin).

Usage (depuis la racine du dépôt) :
    python3 packages/shared/fixtures/reading-modes/media-grid-oracle.py check
    python3 packages/shared/fixtures/reading-modes/media-grid-oracle.py write

  check  rejoue les vecteurs écrits, sort en code 1 au premier écart > 1e-6 ;
  write  réécrit chaque `expected` depuis son `input` (six décimales), en
         gardant `$format`, l'ordre des cas et leurs `_label` — pour ajouter
         un cas : l'écrire avec n'importe quel `expected`, lancer `write`,
         relire le résultat À LA MAIN contre la décision.
"""
import json
import math
import sys
from pathlib import Path

VECTORS = Path(__file__).with_name("media-grid.vectors.json")

RATIO_MIN, RATIO_MAX, RATIO_UNKNOWN = 0.6, 1.8, 4.0 / 3.0
DEFAULT_SPACING = 2.0
MAX_CELLS = 4
ROW_FLOOR = 0.3  # une rangée n'est jamais plus basse que 0,3 × largeur
QUAD_ROW_CEIL = 0.5  # une rangée de la grille à quatre : au plus 0,5 × largeur
HERO_SHARE = 0.6  # le héros d'un triplet : 60 % de la largeur utile
HERO_FLOOR = 0.55  # un triplet : au moins 0,55 × largeur de haut


def ratio_of(ratio):
    """Le rapport retenu pour une pièce : celui du média, borné ; 4/3 s'il est inconnu."""
    known = isinstance(ratio, (int, float)) and not isinstance(ratio, bool) and math.isfinite(ratio) and ratio > 0
    return min(max(ratio if known else RATIO_UNKNOWN, RATIO_MIN), RATIO_MAX)


def justified_row(first, second, width, spacing, ceiling):
    """Deux pièces sur une rangée : hauteur commune, largeurs au prorata des rapports."""
    usable = width - spacing
    height = max(usable / (first + second), ROW_FLOOR * width)
    if ceiling is not None:
        height = min(height, ceiling * width)
    first_width = usable * first / (first + second)
    return height, first_width, usable - first_width


def layout(width, ratios, spacing=DEFAULT_SPACING):
    """La grille d'une bulle de 2 pièces ou plus ; None sinon (le solo a ses lois)."""
    if not width > 0 or len(ratios) < 2:
        return None
    kept = [ratio_of(r) for r in ratios[:MAX_CELLS]]
    if len(kept) == 2:
        height, first_width, second_width = justified_row(kept[0], kept[1], width, spacing, None)
        return {"height": height, "cells": [
            {"x": 0, "y": 0, "width": first_width, "height": height},
            {"x": first_width + spacing, "y": 0, "width": second_width, "height": height},
        ]}
    if len(kept) == 3:
        usable = width - spacing
        hero_width = usable * HERO_SHARE
        height = max(hero_width / kept[0], HERO_FLOOR * width)
        cell_height = (height - spacing) / 2
        column_x = hero_width + spacing
        return {"height": height, "cells": [
            {"x": 0, "y": 0, "width": hero_width, "height": height},
            {"x": column_x, "y": 0, "width": usable - hero_width, "height": cell_height},
            {"x": column_x, "y": cell_height + spacing, "width": usable - hero_width, "height": cell_height},
        ]}
    top_h, top_a, top_b = justified_row(kept[0], kept[1], width, spacing, QUAD_ROW_CEIL)
    low_h, low_a, low_b = justified_row(kept[2], kept[3], width, spacing, QUAD_ROW_CEIL)
    low_y = top_h + spacing
    return {"height": low_y + low_h, "cells": [
        {"x": 0, "y": 0, "width": top_a, "height": top_h},
        {"x": top_a + spacing, "y": 0, "width": top_b, "height": top_h},
        {"x": 0, "y": low_y, "width": low_a, "height": low_h},
        {"x": low_a + spacing, "y": low_y, "width": low_b, "height": low_h},
    ]}


def rounded(value):
    if isinstance(value, dict):
        return {key: rounded(item) for key, item in value.items()}
    if isinstance(value, list):
        return [rounded(item) for item in value]
    return round(value, 6) if isinstance(value, float) else value


def oracle_expected(vector):
    given = vector["input"]
    return rounded(layout(given["width"], given["ratios"], given.get("spacing", DEFAULT_SPACING)))


def close(first, second, tolerance):
    if isinstance(first, dict) and isinstance(second, dict):
        return first.keys() == second.keys() and all(close(first[key], second[key], tolerance) for key in first)
    if isinstance(first, list) and isinstance(second, list):
        return len(first) == len(second) and all(close(a, b, tolerance) for a, b in zip(first, second))
    if isinstance(first, (int, float)) and isinstance(second, (int, float)):
        return abs(first - second) <= tolerance
    return first == second


def dump(document):
    """La mise en page du fichier : un cas par bloc, `input` et `expected` sur une ligne chacun."""
    blocks = [
        '    {\n'
        f'      "_label": {json.dumps(vector["_label"], ensure_ascii=False)},\n'
        f'      "input": {json.dumps(vector["input"], ensure_ascii=False)},\n'
        f'      "expected": {json.dumps(vector["expected"], ensure_ascii=False)}\n'
        '    }'
        for vector in document["vectors"]
    ]
    return '{\n  "$format": ' + json.dumps(document["$format"], ensure_ascii=False) + ',\n  "vectors": [\n' + ',\n'.join(blocks) + '\n  ]\n}\n'


def main(mode):
    document = json.loads(VECTORS.read_text(encoding="utf-8"))
    if mode == "write":
        for vector in document["vectors"]:
            vector["expected"] = oracle_expected(vector)
        VECTORS.write_text(dump(document), encoding="utf-8")
        print(f"{len(document['vectors'])} vecteurs réécrits")
        return 0
    gaps = [vector["_label"] for vector in document["vectors"] if not close(oracle_expected(vector), vector["expected"], 1e-6)]
    for label in gaps:
        print(f"ÉCART : {label}")
    print(f"{len(document['vectors'])} vecteurs, {len(gaps)} écart(s)")
    return 1 if gaps else 0


if __name__ == "__main__" and len(sys.argv) == 2 and sys.argv[1] in ("check", "write"):
    sys.exit(main(sys.argv[1]))
elif __name__ == "__main__":
    sys.exit(__doc__)
