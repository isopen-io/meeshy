"""La PROFONDEUR des 52 fonds de conversation (#25915).

Chaque fond du catalogue reçoit un bloc `depth` (contrat `AppearanceDesign`, `packages/shared/types/appearance-design.ts`) :
un dégradé de fond (`backdrop`, sauf sous un fond qui EST un dégradé) et deux couches qui dérivent plus lentement que la
tuile — une couche LOINTAINE (grands motifs pâles, dérive ~0,07) et une couche MÉDIANE (motifs du thème, dérive ~0,15).
La tuile d'origine reste intacte : un client qui ne connaît pas `depth` peint le fond tel qu'avant.

    python3 profondeur.py <designs.json> <dossier de sortie>

écrit un fichier `<clé>.json` par fond ; `packages/shared/scripts/compose-wallpaper-depth.ts` les pose dans le catalogue.
Tout est déterministe : la graine de chaque couche dérive de la clé du fond.
Les quinze fonds que la mesure du vide a trouvés clairsemés (#26001) ont une couche médiane plus serrée, parfois sur une
tuile plus petite (moins de caractères pour la même densité) : les mêmes motifs, plus nombreux.
"""
import json
import math
import os
import random
import sys

MAX_PATHS, MAX_PATH, MAX_TOTAL = 24, 4000, 24000
MIN_OPACITY, MAX_OPACITY = 0.06, 0.12


# ── Écriture des chemins ────────────────────────────────────────────────

# Les décimales gardées : le dixième pour les petits motifs, l'unité dès qu'un motif est assez grand pour que le
# demi-pixel ne se voie pas — la moitié du poids d'une couche lointaine, sans rien changer à ce qu'on voit.
DIGITS = [1]


def fmt(v):
    v = round(v, DIGITS[0])
    if v == int(v):
        return str(int(v))
    s = f'{v:.1f}'
    return s.replace('0.', '.', 1) if s.startswith('0.') else s.replace('-0.', '-.', 1)


def pair(dx, dy):
    a, b = fmt(dx), fmt(dy)
    return a + ('' if b.startswith('-') else ' ') + b


class Pen:
    """Un chemin en commandes RELATIVES au dixième ; le curseur suit les deltas ARRONDIS (aucune dérive cumulée)."""

    def __init__(self):
        self.out, self.cur, self.start = [], (0.0, 0.0), (0.0, 0.0)

    def _rel(self, p):
        dx, dy = round(p[0] - self.cur[0], DIGITS[0]), round(p[1] - self.cur[1], DIGITS[0])
        return dx, dy

    def _adv(self, d):
        self.cur = (self.cur[0] + d[0], self.cur[1] + d[1])

    def move(self, p):
        if not self.out:
            x, y = round(p[0], DIGITS[0]), round(p[1], DIGITS[0])
            self.out.append('M' + pair(x, y))
            self.cur = self.start = (x, y)
            return
        d = self._rel(p)
        self.out.append('m' + pair(*d))
        self._adv(d)
        self.start = self.cur

    def line(self, p):
        d = self._rel(p)
        self.out.append('l' + pair(*d))
        self._adv(d)

    def quad(self, c, p):
        dc, dp = self._rel(c), self._rel(p)
        self.out.append('q' + pair(*dc) + ('' if fmt(dp[0]).startswith('-') else ' ') + pair(*dp))
        self._adv(dp)

    def cubic(self, c1, c2, p):
        d1, d2, dp = self._rel(c1), self._rel(c2), self._rel(p)
        parts = [pair(*d1), pair(*d2), pair(*dp)]
        self.out.append('c' + ''.join(part if i == 0 or part.startswith('-') else ' ' + part for i, part in enumerate(parts)))
        self._adv(dp)

    def arc(self, r, large, sweep, p):
        d = self._rel(p)
        self.out.append(f'a{fmt(r)} {fmt(r)} 0 {large} {sweep}' + ('' if fmt(d[0]).startswith('-') else ' ') + pair(*d))
        self._adv(d)

    def close(self):
        self.out.append('z')
        self.cur = self.start

    def text(self):
        return ''.join(self.out)


# ── Les motifs, en coordonnées locales (unité 1, centrés) ───────────────
# Un motif est une liste de commandes absolues locales : ('M',x,y) ('L',x,y) ('Q',cx,cy,x,y) ('C',…) ('A',r,large,sweep,x,y) ('Z',).

def circle(r=0.5):
    return [('M', -r, 0), ('A', r, 1, 0, r, 0), ('A', r, 1, 0, -r, 0), ('Z',)]


def sparkle(k=0.14):
    return [('M', 0, -1), ('Q', k, -k, 1, 0), ('Q', k, k, 0, 1), ('Q', -k, k, -1, 0), ('Q', -k, -k, 0, -1), ('Z',)]


def star(points=5, inner=0.42):
    cmds = []
    for i in range(points * 2):
        a = -math.pi / 2 + i * math.pi / points
        r = 1 if i % 2 == 0 else inner
        cmds.append(('M' if i == 0 else 'L', r * math.cos(a), r * math.sin(a)))
    return cmds + [('Z',)]


def polygon(n, r=1.0, phase=0.0):
    cmds = [('M' if i == 0 else 'L', r * math.cos(phase + 2 * math.pi * i / n), r * math.sin(phase + 2 * math.pi * i / n)) for i in range(n)]
    return cmds + [('Z',)]


def plus():
    return [('M', -1, 0), ('L', 1, 0), ('M', 0, -1), ('L', 0, 1)]


def leaf():
    return [('M', 0, -1), ('Q', 0.75, 0, 0, 1), ('Q', -0.75, 0, 0, -1), ('Z',)]


def petal():
    return [('M', 0, -1), ('C', 0.65, -0.45, 0.5, 0.65, 0, 1), ('C', -0.5, 0.65, -0.65, -0.45, 0, -1), ('Z',)]


def snowflake():
    cmds = []
    for i in range(3):
        a = i * math.pi / 3
        c, s = math.cos(a), math.sin(a)
        cmds += [('M', -c, -s), ('L', c, s)]
        for sign in (1, -1):
            bx, by = 0.55 * c * sign, 0.55 * s * sign
            for turn in (0.5, -0.5):
                ang = a + (0 if sign > 0 else math.pi) + turn
                cmds += [('M', bx, by), ('L', bx + 0.28 * math.cos(ang), by + 0.28 * math.sin(ang))]
    return cmds


def confetti():
    return [('M', -1, -0.38), ('L', 1, -0.38), ('L', 1, 0.38), ('L', -1, 0.38), ('Z',)]


def diamond(w=0.62):
    return [('M', 0, -1), ('L', w, 0), ('L', 0, 1), ('L', -w, 0), ('Z',)]


def chevron():
    return [('M', -1, 0.35), ('L', 0, -0.35), ('L', 1, 0.35)]


def zigzag():
    return [('M', -1, 0.2), ('L', -0.5, -0.25), ('L', 0, 0.2), ('L', 0.5, -0.25), ('L', 1, 0.2)]


def scallop(rings=3):
    cmds = []
    for i in range(rings):
        r = 1 - i * (0.85 / rings)
        cmds += [('M', -r, 0), ('A', r, 0, 1, r, 0)]
    return cmds


def burst(rays=10, inner=0.32):
    cmds = []
    for i in range(rays):
        a = 2 * math.pi * i / rays
        cmds += [('M', inner * math.cos(a), inner * math.sin(a)), ('L', math.cos(a), math.sin(a))]
    return cmds


def crescent():
    return [('M', 0, -1), ('A', 1, 1, 0, 0, 1), ('A', 0.78, 1, 1, 0, -1), ('Z',)]


def bubble():
    return circle(1.0) + [('M', -0.55, -0.35), ('A', 0.65, 0, 1, -0.2, -0.62)]


def fan(rays=5):
    cmds = []
    for r in (1.0, 0.66, 0.33):
        cmds += [('M', -r, 0), ('A', r, 0, 1, r, 0)]
    for i in range(rays):
        a = math.pi + math.pi * (i + 0.5) / rays
        cmds += [('M', 0.33 * math.cos(a), 0.33 * math.sin(a)), ('L', math.cos(a), math.sin(a))]
    return cmds


def bulb():
    return [('M', 0, -0.55), ('C', 0.62, -0.5, 0.55, 0.65, 0, 1), ('C', -0.55, 0.65, -0.62, -0.5, 0, -0.55), ('Z',),
            ('M', -0.22, -0.95), ('L', 0.22, -0.95), ('L', 0.22, -0.6), ('L', -0.22, -0.6), ('Z',)]


def heart():
    return [('M', 0, 1), ('C', -1.2, 0.2, -0.7, -1.1, 0, -0.45), ('C', 0.7, -1.1, 1.2, 0.2, 0, 1), ('Z',)]


def shard(rng):
    pts = [(math.cos(a) * rng.uniform(0.55, 1), math.sin(a) * rng.uniform(0.55, 1)) for a in sorted(rng.uniform(0, 2 * math.pi) for _ in range(3))]
    return [('M', *pts[0]), ('L', *pts[1]), ('L', *pts[2]), ('Z',)]


def blob(rng, lobes=7, jitter=0.28):
    pts = []
    for i in range(lobes):
        a = 2 * math.pi * i / lobes
        r = 1 - jitter + rng.uniform(0, 2 * jitter)
        pts.append((r * math.cos(a), r * math.sin(a)))
    cmds = [('M', *pts[0])]
    for i in range(lobes):
        p0, p1, p2, p3 = pts[i - 1], pts[i], pts[(i + 1) % lobes], pts[(i + 2) % lobes]
        c1 = (p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6)
        cmds.append(('C', *c1, *c2, *p2))
    return cmds + [('Z',)]


def contour(rng, rings=3):
    base = blob(rng, lobes=8, jitter=0.22)
    cmds = []
    for i in range(rings):
        k = 1 - i * 0.28
        cmds += [scale_cmd(c, k) for c in base]
    return cmds


def scale_cmd(c, k):
    if c[0] == 'Z':
        return c
    if c[0] == 'A':
        return ('A', c[1] * k, c[2], c[3], c[4] * k, c[5] * k)
    return (c[0], *[v * k for v in c[1:]])


MOTIFS = {
    'dot': lambda rng: circle(),
    'ring': lambda rng: circle(),
    'sparkle': lambda rng: sparkle(),
    'star': lambda rng: star(),
    'star8': lambda rng: star(8, 0.62),
    'hexagon': lambda rng: polygon(6, 1.0, math.pi / 6),
    'plus': lambda rng: plus(),
    'leaf': lambda rng: leaf(),
    'petal': lambda rng: petal(),
    'snowflake': lambda rng: snowflake(),
    'confetti': lambda rng: confetti(),
    'diamond': lambda rng: diamond(),
    'chevron': lambda rng: chevron(),
    'zigzag': lambda rng: zigzag(),
    'scallop': lambda rng: scallop(),
    'burst': lambda rng: burst(),
    'crescent': lambda rng: crescent(),
    'bubble': lambda rng: bubble(),
    'fan': lambda rng: fan(),
    'bulb': lambda rng: bulb(),
    'heart': lambda rng: heart(),
    'shard': shard,
    'blob': blob,
    'contour': contour,
}

# Les motifs dont la forme se lit d'un trait (le reste se remplit).
STROKED = {'ring', 'plus', 'snowflake', 'chevron', 'zigzag', 'scallop', 'burst', 'bubble', 'fan', 'hexagon', 'star8', 'contour'}
# Au loin, une silhouette pleine pèse comme une tache : on n'en garde que le contour.
OUTLINED_FAR = {'leaf', 'petal', 'star', 'confetti', 'shard', 'heart'}
# La couche médiane porte le caractère du fond : elle se lit un cran plus haut que le lointain.
MID_LIFT = 0.02
# Les motifs que l'on ne fait pas tourner : leur sens se lit (lune, ampoule, éventail, vague).
UPRIGHT = {'scallop', 'fan', 'bulb', 'crescent', 'heart', 'diamond'}


def place(cmds, x, y, size, angle):
    c, s = math.cos(angle), math.sin(angle)

    def tr(px, py):
        return x + size * (px * c - py * s), y + size * (px * s + py * c)

    out = []
    for cmd in cmds:
        kind = cmd[0]
        if kind == 'Z':
            out.append(cmd)
        elif kind == 'A':
            _, r, large, sweep, px, py = cmd
            out.append(('A', r * size, large, sweep, *tr(px, py)))
        else:
            vals = cmd[1:]
            pts = [tr(vals[i], vals[i + 1]) for i in range(0, len(vals), 2)]
            out.append((kind, *[v for p in pts for v in p]))
    return out


def draw(pen, cmds):
    for cmd in cmds:
        kind = cmd[0]
        if kind == 'M':
            pen.move(cmd[1:3])
        elif kind == 'L':
            pen.line(cmd[1:3])
        elif kind == 'Q':
            pen.quad(cmd[1:3], cmd[3:5])
        elif kind == 'C':
            pen.cubic(cmd[1:3], cmd[3:5], cmd[5:7])
        elif kind == 'A':
            pen.arc(cmd[1], cmd[2], cmd[3], cmd[4:6])
        else:
            pen.close()


# ── Placement sans couture (tore) ───────────────────────────────────────

def poisson(rng, w, h, n, dmin, tries=4000):
    pts = []
    for _ in range(tries):
        if len(pts) >= n:
            break
        x, y = rng.uniform(0, w), rng.uniform(0, h)
        ok = True
        for (px, py) in pts:
            dx = min(abs(x - px), w - abs(x - px))
            dy = min(abs(y - py), h - abs(y - py))
            if dx * dx + dy * dy < dmin * dmin:
                ok = False
                break
        if ok:
            pts.append((x, y))
    return pts


def wrapped(x, y, reach, w, h):
    """Les copies de raccord d'un motif qui déborde d'un bord : la tuile se répète sans couture."""
    xs = [x] + ([x + w] if x - reach < 0 else []) + ([x - w] if x + reach > w else [])
    ys = [y] + ([y + h] if y - reach < 0 else []) + ([y - h] if y + reach > h else [])
    return [(a, b) for a in xs for b in ys]


# ── Les couches ─────────────────────────────────────────────────────────

def scatter(rng, spec, w, h):
    """Des motifs semés sans couture : (texte du chemin, rôle, opacité, épaisseur) par groupe."""
    kinds = spec['motif'] if isinstance(spec['motif'], list) else [spec['motif']]
    lo, hi = spec['size']
    density = 1.7 if spec['drift'] >= 0.12 else 1.3
    pts = poisson(rng, w, h, round(spec['n'] * density), spec.get('gap', hi * 1.6) / math.sqrt(density))
    roles = spec['roles']
    groups = {}
    for i, (x, y) in enumerate(pts):
        kind = kinds[i % len(kinds)]
        size = rng.uniform(lo, hi)
        angle = 0 if kind in UPRIGHT else rng.uniform(0, 2 * math.pi)
        local = MOTIFS[kind](rng)
        role = roles[i % len(roles)]
        stroked = kind in STROKED or spec.get('stroke', False) or (spec['drift'] < 0.12 and kind in OUTLINED_FAR)
        op = spec['op'][i % len(spec['op'])] if isinstance(spec['op'], list) else spec['op']
        op = op + MID_LIFT if spec['drift'] >= 0.12 else op
        width = spec.get('width', 1.2) if stroked else None
        key = (role, op, width)
        for (cx, cy) in wrapped(x, y, size * 1.3, w, h):
            groups.setdefault(key, []).append(place(local, cx, cy, size, angle))
    return groups


def waves(rng, spec, w, h):
    """Des vagues pleine largeur dont la période divise la tuile : raccord exact."""
    groups = {}
    lines = spec['lines']
    for i in range(lines):
        y0 = h * (i + 0.5) / lines
        amp = spec['amp'] * rng.uniform(0.7, 1.15)
        cycles = spec.get('cycles', 2)
        phase = rng.uniform(0, 2 * math.pi)
        steps = cycles * 4
        cmds = []
        for j in range(steps + 1):
            x = w * j / steps
            y = y0 + amp * math.sin(phase + 2 * math.pi * cycles * j / steps)
            if j == 0:
                cmds.append(('M', x, y))
            else:
                px = w * (j - 1) / steps
                py = y0 + amp * math.sin(phase + 2 * math.pi * cycles * (j - 1) / steps)
                d = w / steps
                slope0 = amp * 2 * math.pi * cycles / w * math.cos(phase + 2 * math.pi * cycles * (j - 1) / steps)
                slope1 = amp * 2 * math.pi * cycles / w * math.cos(phase + 2 * math.pi * cycles * j / steps)
                cmds.append(('C', px + d / 3, py + slope0 * d / 3, x - d / 3, y - slope1 * d / 3, x, y))
        role = spec['roles'][i % len(spec['roles'])]
        op = spec['op'][i % len(spec['op'])] if isinstance(spec['op'], list) else spec['op']
        op = op + MID_LIFT if spec['drift'] >= 0.12 else op
        groups.setdefault((role, op, spec.get('width', 1.4)), []).append(cmds)
    return groups


def lattice(rng, spec, w, h):
    """Un treillis de diagonales sur une tuile carrée : raccord exact à 45°."""
    groups = {}
    n = spec['lines']
    step = w / n
    for i in range(n):
        x = i * step
        for (a, b) in (((x, 0), (x + w, h)), ((x - w, 0), (x, h))):
            groups.setdefault((spec['roles'][0], spec['op'], spec.get('width', 1)), []).append([('M', *a), ('L', *b)])
        if spec.get('both', True):
            for (a, b) in (((x, h), (x + w, 0)), ((x - w, h), (x, 0))):
                groups.setdefault((spec['roles'][-1], spec['op'], spec.get('width', 1)), []).append([('M', *a), ('L', *b)])
    return groups


LAYOUTS = {'scatter': scatter, 'waves': waves, 'lattice': lattice}


def pack_layer(groups, tile, scale, drift):
    paths = []
    for (role, op, width), shapes in sorted(groups.items(), key=lambda kv: (kv[0][0], kv[0][1], kv[0][2] or 0)):
        pen = Pen()
        for cmds in shapes:
            before = len(pen.text())
            snapshot = (list(pen.out), pen.cur, pen.start)
            draw(pen, cmds)
            if len(pen.text()) > MAX_PATH:
                pen.out, pen.cur, pen.start = snapshot
                paths.append((pen.text(), role, op, width))
                pen = Pen()
                draw(pen, cmds)
            del before
        if pen.out:
            paths.append((pen.text(), role, op, width))
    strokes = []
    for d, role, op, width in paths:
        s = {'d': d, 'role': role, 'opacity': round(min(max(op, MIN_OPACITY), MAX_OPACITY), 3)}
        if width is not None:
            s['width'] = width
        strokes.append(s)
    return {'width': tile[0], 'height': tile[1], 'scale': scale, 'rotation': 0, 'paths': strokes, 'drift': drift}


def echo(design, spec):
    """La tuile du fond lui-même, plus grande et plus pâle : son ÉCHO lointain."""
    tile = design['tile']
    scale = min(3, round(tile['scale'] * spec['k'], 2))
    paths, used = [], 0
    for p in tile['paths']:
        if used + len(p['d']) > spec.get('budget', 14000):
            continue
        paths.append({**p, 'opacity': spec['op']})
        used += len(p['d'])
    return {'width': tile['width'], 'height': tile['height'], 'scale': scale, 'rotation': 0, 'paths': paths, 'drift': spec['drift']}


def build_layer(design, spec, seed):
    if spec['layout'] == 'echo':
        return echo(design, spec)
    rng = random.Random(seed)
    w, h = spec['tile']
    DIGITS[0] = 0 if spec.get('size', (99, 99))[0] >= 6 or spec['layout'] != 'scatter' else 1
    groups = LAYOUTS[spec['layout']](rng, spec, w, h)
    return pack_layer(groups, (w, h), spec.get('scale', 1), spec['drift'])


# ── Les dégradés de fond ────────────────────────────────────────────────

BACKDROPS = {
    # Un halo d'accent en haut, l'aplat qui s'approfondit vers le bas.
    'halo': {'angle': 180, 'stops': [{'role': 'base', 'at': 0}, {'role': 'soft', 'at': 1}],
             'blobs': [{'x': 0.5, 'y': 0, 'r': 0.75, 'role': 'accent', 'opacity': 0.12}, {'x': 1, 'y': 1, 'r': 0.6, 'role': 'accent-next', 'opacity': 0.08}]},
    # Le jour qui tombe : la lumière d'un coin, l'ombre de l'autre.
    'dusk': {'angle': 160, 'stops': [{'role': 'soft', 'at': 0}, {'role': 'base', 'at': 0.55}, {'role': 'soft', 'at': 1}],
             'blobs': [{'x': 0, 'y': 0.05, 'r': 0.7, 'role': 'accent-prev', 'opacity': 0.12}, {'x': 1, 'y': 0.95, 'r': 0.65, 'role': 'accent', 'opacity': 0.1}]},
    # Une profondeur au centre, des bords plus clairs.
    'well': {'angle': 200, 'stops': [{'role': 'base', 'at': 0}, {'role': 'soft', 'at': 0.5}, {'role': 'base', 'at': 1}],
             'blobs': [{'x': 0.5, 'y': 0.45, 'r': 0.8, 'role': 'accent', 'opacity': 0.08}, {'x': 0.1, 'y': 0.9, 'r': 0.5, 'role': 'accent-next', 'opacity': 0.08}]},
    # Un ciel : clair en haut, plus dense en bas, une lueur à l'horizon.
    'sky': {'angle': 180, 'stops': [{'role': 'soft', 'at': 0}, {'role': 'base', 'at': 0.7}, {'role': 'base', 'at': 1}],
            'blobs': [{'x': 0.8, 'y': 0.12, 'r': 0.45, 'role': 'accent-next', 'opacity': 0.12}, {'x': 0.3, 'y': 1, 'r': 0.8, 'role': 'accent', 'opacity': 0.1}]},
    # Trois lumières colorées qui se croisent.
    'prism': {'angle': 135, 'stops': [{'role': 'base', 'at': 0}, {'role': 'soft', 'at': 1}],
              'blobs': [{'x': 0.1, 'y': 0.1, 'r': 0.6, 'role': 'accent', 'opacity': 0.12}, {'x': 0.95, 'y': 0.45, 'r': 0.55, 'role': 'accent-next', 'opacity': 0.1},
                        {'x': 0.3, 'y': 0.95, 'r': 0.6, 'role': 'accent-prev', 'opacity': 0.1}]},
}


# ── Les recettes, fond par fond ─────────────────────────────────────────

def far_echo(k=2.6, op=0.06, drift=0.07):
    return {'layout': 'echo', 'k': k, 'op': op, 'drift': drift}


def S(motif, n, size, roles, op, tile=(420, 420), scale=1, drift=0.15, gap=None, **extra):
    spec = {'layout': 'scatter', 'motif': motif, 'n': n, 'size': size, 'roles': roles, 'op': op, 'tile': tile, 'scale': scale, 'drift': drift}
    if gap is not None:
        spec['gap'] = gap
    spec.update(extra)
    return spec


def W(lines, amp, roles, op, tile=(480, 360), scale=1, drift=0.15, cycles=2, width=1.4):
    return {'layout': 'waves', 'lines': lines, 'amp': amp, 'roles': roles, 'op': op, 'tile': tile, 'scale': scale, 'drift': drift, 'cycles': cycles, 'width': width}


def X(lines, roles, op, tile=(360, 360), scale=1, drift=0.08, width=1, both=True):
    return {'layout': 'lattice', 'lines': lines, 'roles': roles, 'op': op, 'tile': tile, 'scale': scale, 'drift': drift, 'width': width, 'both': both}


FAR = 0.07
MID = 0.15
INK, ACC, NXT, PRV, SOFT = 'ink', 'accent', 'accent-next', 'accent-prev', 'soft'
BOKEH = lambda roles=(ACC, NXT), n=9, size=(46, 92), op=0.06, tile=(480, 480): S('dot', n, (size[0] * 0.45, size[1] * 0.45), list(roles), op, tile=tile, scale=1.5, drift=0.05, gap=size[1] * 0.9)

RECIPES = {
    # Essentiels
    'monogramme': ('halo', [far_echo(2.8), S(['sparkle', 'dot'], 34, (3, 7), [ACC, NXT, INK], [0.1, 0.08], drift=MID)]),
    'chevrons': ('dusk', [S('diamond', 16, (18, 34), [ACC, PRV], 0.06, tile=(480, 480), scale=1.5, drift=FAR, stroke=True, width=1.6), S('chevron', 30, (8, 14), [INK, NXT], [0.08, 0.1], drift=MID, width=1.6)]),
    'aurore': (None, [S(['sparkle', 'dot'], 40, (2, 5), [INK, ACC], [0.08, 0.1], tile=(460, 460), drift=FAR), W(4, 26, [ACC, NXT, PRV], [0.08, 0.1], tile=(512, 400), drift=MID, width=2.4)]),
    'maille': (None, [S('ring', 12, (40, 80), [INK, ACC], 0.06, tile=(500, 500), scale=1.4, drift=FAR, width=1.2), S('hexagon', 34, (9, 15), [INK, NXT], [0.07, 0.09], drift=MID, width=1.1)]),
    'signature-prisme': ('prism', [S('shard', 18, (22, 44), [ACC, NXT, PRV], 0.06, tile=(500, 500), scale=1.5, drift=FAR), S(['sparkle', 'diamond'], 30, (4, 8), [INK, ACC], [0.08, 0.1], drift=MID)]),
    'signature-alphabets': ('halo', [far_echo(2.2, 0.06), S(['dot', 'plus'], 110, (2.5, 5), [ACC, NXT, INK], [0.08, 0.1], drift=MID, width=1.2, gap=14)]),
    'signature-facettes': ('prism', [far_echo(2.4, 0.06), S('shard', 26, (10, 20), [ACC, NXT, PRV], [0.07, 0.09], drift=MID)]),
    'signature-bulles': ('halo', [S('bubble', 12, (30, 60), [INK, ACC], 0.06, tile=(500, 500), scale=1.5, drift=FAR, width=1.4), S(['dot', 'ring'], 40, (3, 7), [ACC, NXT, INK], [0.08, 0.1], drift=MID, width=1.2)]),
    'signature-voix': ('dusk', [W(5, 34, [INK, ACC], 0.06, tile=(512, 512), scale=1.4, drift=FAR, width=2), S(['dot', 'ring'], 30, (3, 8), [ACC, NXT], [0.08, 0.1], drift=MID)]),
    'signature-diffusion': ('halo', [S('scallop', 10, (44, 80), [ACC, NXT], 0.06, tile=(500, 500), scale=1.5, drift=FAR, width=1.6), S(['sparkle', 'dot'], 34, (3, 7), [INK, ACC, PRV], [0.08, 0.1], drift=MID)]),
    'signature-trame': ('well', [far_echo(2.4, 0.06), S(['plus', 'dot'], 36, (3, 6), [ACC, NXT], [0.08, 0.1], drift=MID, width=1.2)]),
    'signature-constellation': ('sky', [S(['dot', 'sparkle'], 90, (1.2, 3.4), [INK, INK, ACC], [0.08, 0.1], tile=(460, 460), drift=0.05, gap=22), S('sparkle', 18, (5, 10), [ACC, NXT, INK], [0.1, 0.12], drift=MID)]),
    'signature-plume': ('dusk', [far_echo(2.4, 0.06), S(['leaf', 'dot'], 90, (4, 10), [ACC, NXT, INK], [0.08, 0.1], drift=MID, gap=16)]),
    'signature-routes': ('sky', [S('ring', 12, (60, 110), [INK, ACC], 0.06, tile=(512, 512), scale=1.5, drift=0.05, width=1.2), S(['dot', 'plus'], 110, (2.5, 6), [ACC, NXT, INK], [0.08, 0.1], drift=MID, width=1.2, gap=14)]),
    'signature-aurore': (None, [S(['sparkle', 'dot'], 46, (2, 5), [INK, ACC], [0.08, 0.1], tile=(460, 460), drift=FAR), W(4, 30, [ACC, NXT, PRV], [0.08, 0.1], tile=(512, 420), drift=MID, width=2.6)]),
    # Héritages
    'art-deco': ('dusk', [far_echo(3), S('fan', 16, (16, 26), [ACC, NXT], [0.07, 0.09], drift=MID, width=1.2)]),
    'seigaiha': ('halo', [far_echo(3), S('scallop', 22, (14, 22), [ACC, NXT, PRV], [0.07, 0.09], drift=MID, width=1.3)]),
    'zellige': ('prism', [far_echo(3), S('star8', 24, (10, 17), [ACC, NXT, PRV], [0.07, 0.09], drift=MID, width=1.2)]),
    'bogolan': ('dusk', [far_echo(3), S(['zigzag', 'dot'], 36, (6, 12), [ACC, INK, NXT], [0.07, 0.09], drift=MID, width=1.5)]),
    # Nature et ciel
    'topographie': ('well', [S('contour', 7, (60, 110), [INK, ACC], 0.06, tile=(512, 512), scale=1.5, drift=FAR, width=1.2), S(['dot', 'plus'], 26, (2.5, 5), [ACC, NXT], [0.08, 0.1], drift=MID, width=1.2)]),
    'feuillage': ('sky', [S('leaf', 14, (34, 64), [INK, ACC], 0.06, tile=(500, 500), scale=1.5, drift=FAR), S(['leaf', 'dot'], 36, (5, 11), [ACC, NXT, PRV], [0.08, 0.1], drift=MID)]),
    'treillis': ('halo', [X(6, [INK, ACC], 0.06, tile=(420, 420), scale=1.5, drift=FAR, width=1.4), S(['leaf', 'dot'], 30, (4, 9), [ACC, NXT, PRV], [0.08, 0.1], drift=MID)]),
    'constellation': ('sky', [S(['dot', 'sparkle'], 90, (1.2, 3.4), [INK, INK, ACC], [0.08, 0.1], tile=(460, 460), drift=0.05, gap=22), S('crescent', 3, (12, 18), [ACC, NXT], 0.09, drift=MID, gap=120)]),
    # Illustrations
    'horizon': ('sky', [S(['dot', 'sparkle'], 70, (1.2, 3.2), [INK, ACC], [0.08, 0.1], tile=(460, 460), drift=0.04, gap=24), S(['sparkle', 'dot'], 22, (3, 7), [ACC, INK, NXT], [0.08, 0.1], drift=0.1)]),
    'baobab': ('sky', [S(['dot', 'sparkle'], 70, (1.2, 3.2), [INK, ACC], [0.08, 0.1], tile=(460, 460), drift=0.04, gap=24), S(['leaf', 'dot'], 18, (4, 9), [ACC, NXT], [0.07, 0.09], drift=0.08)]),
    # Animés (dégradé + film)
    'brume-vivante': (None, [BOKEH((ACC, NXT, PRV), n=9, size=(50, 100)), S(['dot', 'ring'], 30, (3, 8), [INK, ACC], [0.07, 0.09], drift=MID)]),
    'bulles-legeres': (None, [S('bubble', 18, (30, 60), [INK, ACC], 0.06, tile=(500, 500), scale=1.5, drift=FAR, width=1.4), S(['ring', 'dot'], 110, (3, 8), [ACC, NXT], [0.08, 0.1], drift=MID, width=1.2, gap=15)]),
    'pluie-de-petales': (None, [S('petal', 18, (26, 46), [ACC, PRV], 0.06, tile=(500, 500), scale=1.5, drift=FAR), S(['petal', 'dot'], 100, (4, 9), [ACC, NXT, INK], [0.08, 0.1], drift=MID, gap=16)]),
    # Noël
    'flocons-cristal': ('sky', [S('snowflake', 10, (30, 54), [INK, ACC], 0.06, tile=(500, 500), scale=1.5, drift=FAR, width=1.4), S('dot', 70, (1.5, 3.5), [INK, ACC], [0.08, 0.1], drift=MID, gap=20)]),
    'guirlande-etoilee': ('dusk', [S('star', 12, (24, 44), [ACC, NXT], 0.06, tile=(500, 500), scale=1.5, drift=FAR), S(['sparkle', 'dot'], 36, (3, 7), [ACC, INK, PRV], [0.08, 0.1], drift=MID)]),
    'sucre-d-orge-raye': ('halo', [X(5, [ACC, NXT], 0.06, tile=(400, 400), scale=1.5, drift=FAR, width=6, both=False), S(['sparkle', 'heart'], 26, (4, 8), [ACC, PRV, INK], [0.08, 0.1], drift=MID)]),
    'neige-de-noel': (None, [S('snowflake', 16, (30, 54), [INK, ACC], 0.06, tile=(500, 500), scale=1.5, drift=FAR, width=1.4), S('dot', 150, (2.2, 4.6), [ACC, NXT, INK], [0.08, 0.1], tile=(340, 340), drift=MID, gap=11)]),
    'ampoules-de-noel': (None, [BOKEH((ACC, NXT, PRV), n=16, size=(36, 70)), S(['bulb', 'dot'], 100, (4, 9), [ACC, NXT, PRV], [0.08, 0.1], tile=(380, 380), drift=MID, gap=14)]),
    'etincelles-atelier': (None, [S('star', 16, (24, 44), [ACC, NXT], 0.06, tile=(500, 500), scale=1.5, drift=FAR), S(['sparkle', 'plus', 'dot'], 110, (3, 7), [ACC, INK, PRV], [0.08, 0.1], drift=MID, width=1.2, gap=15)]),
    # Meeshy
    'soie': (None, [W(5, 40, [INK, ACC], 0.06, tile=(512, 512), scale=1.4, drift=FAR, width=3), W(4, 22, [ACC, NXT, PRV], [0.08, 0.1], tile=(480, 400), drift=MID, width=1.6)]),
    'pointille': ('halo', [S('dot', 14, (14, 30), [ACC, NXT], 0.06, tile=(480, 480), scale=1.5, drift=FAR), S(['ring', 'dot'], 30, (3, 7), [INK, ACC], [0.08, 0.1], drift=MID, width=1.2)]),
    'vagues-fines': ('sky', [W(5, 34, [INK, ACC], 0.06, tile=(512, 512), scale=1.5, drift=FAR, width=2.2), S(['dot', 'ring'], 24, (2.5, 6), [ACC, NXT], [0.08, 0.1], drift=MID, width=1.1)]),
    'cannage': ('well', [X(5, [INK, ACC], 0.06, tile=(420, 420), scale=1.5, drift=FAR, width=1.6), S('diamond', 26, (5, 10), [ACC, NXT, PRV], [0.08, 0.1], drift=MID)]),
    'terrazzo': ('prism', [S('shard', 18, (20, 40), [ACC, NXT, PRV], 0.06, tile=(500, 500), scale=1.5, drift=FAR), S(['shard', 'dot'], 40, (4, 9), [ACC, INK, NXT], [0.08, 0.1], drift=MID)]),
    'crepuscule': (None, [S(['dot', 'sparkle'], 60, (1.2, 3.2), [INK, ACC], [0.08, 0.1], tile=(460, 460), drift=0.04, gap=24), W(3, 30, [ACC, PRV], [0.07, 0.09], tile=(512, 420), drift=MID, width=2.4)]),
    'lucioles': (None, [BOKEH((ACC, NXT), n=16, size=(36, 70)), S('dot', 130, (2, 5), [ACC, NXT, INK], [0.08, 0.1], drift=MID, gap=14)]),
    'voile-aurore': (None, [S(['sparkle', 'dot'], 46, (2, 5), [INK, ACC], [0.08, 0.1], tile=(460, 460), drift=FAR), W(4, 30, [ACC, NXT, PRV], [0.08, 0.1], tile=(512, 420), drift=MID, width=2.6)]),
    'neige-douce': (None, [S('dot', 34, (8, 18), [INK, ACC], 0.06, tile=(480, 480), scale=1.5, drift=FAR), S('dot', 150, (2.2, 4.6), [ACC, NXT, INK], [0.08, 0.1], tile=(340, 340), drift=MID, gap=11)]),
    'ondes': (None, [S('ring', 14, (40, 90), [ACC, NXT], 0.06, tile=(512, 512), scale=1.5, drift=FAR, width=1.4), S(['scallop', 'ring', 'dot'], 95, (5, 14), [PRV, ACC, NXT], [0.07, 0.09], drift=MID, width=1.2, gap=17)]),
    # Nouvel an
    'fond-artifice': ('sky', [S('burst', 8, (36, 64), [ACC, NXT, PRV], 0.06, tile=(500, 500), scale=1.5, drift=FAR, width=1.4), S(['sparkle', 'dot'], 36, (3, 7), [ACC, INK, NXT], [0.08, 0.1], drift=MID)]),
    'fond-confettis': ('halo', [S('confetti', 16, (14, 24), [ACC, NXT, PRV], 0.06, tile=(500, 500), scale=1.5, drift=FAR), S(['confetti', 'dot'], 40, (3, 7), [ACC, NXT, PRV, INK], [0.08, 0.1], drift=MID)]),
    'fond-minuit': ('sky', [S(['dot', 'sparkle'], 80, (1.2, 3.2), [INK, ACC], [0.08, 0.1], tile=(460, 460), drift=0.05, gap=22), S(['crescent', 'star'], 10, (8, 14), [ACC, NXT], [0.08, 0.1], drift=MID, gap=90)]),
    'fond-champagne': ('dusk', [S('bubble', 12, (24, 48), [INK, ACC], 0.06, tile=(500, 500), scale=1.5, drift=FAR, width=1.3), S(['ring', 'dot'], 44, (2, 6), [ACC, NXT, INK], [0.08, 0.1], drift=MID, width=1.1)]),
    'fond-artifice-vif': (None, [S('burst', 12, (36, 64), [ACC, NXT, PRV], 0.06, tile=(500, 500), scale=1.5, drift=FAR, width=1.4), S(['sparkle', 'dot'], 110, (3, 7), [ACC, INK, NXT], [0.08, 0.1], drift=MID, gap=15)]),
    'fond-confettis-vif': (None, [S('confetti', 24, (14, 24), [ACC, NXT, PRV], 0.06, tile=(500, 500), scale=1.5, drift=FAR), S(['confetti', 'dot'], 110, (3, 7), [ACC, NXT, PRV, INK], [0.08, 0.1], drift=MID, gap=15)]),
    'fond-minuit-vif': (None, [S(['dot', 'sparkle'], 170, (2, 4.2), [ACC, NXT, INK], [0.08, 0.1], tile=(400, 400), drift=0.05, gap=13), S(['crescent', 'star'], 34, (8, 14), [ACC, NXT], [0.08, 0.1], drift=MID, gap=50)]),
    'fond-champagne-vif': (None, [S('bubble', 18, (24, 48), [INK, ACC], 0.06, tile=(500, 500), scale=1.5, drift=FAR, width=1.3), S(['ring', 'dot'], 110, (2.5, 6), [ACC, NXT, INK], [0.08, 0.1], tile=(360, 360), drift=MID, width=1.1, gap=12)]),
}


def seed_of(key, index):
    return sum((i + 1) * ord(c) for i, c in enumerate(key)) * 7919 + index


def depth_of(design):
    backdrop, layers = RECIPES[design['key']]
    built = [build_layer(design, spec, seed_of(design['key'], i)) for i, spec in enumerate(layers)]
    depth = {'layers': built}
    if backdrop is not None and design['style'] != 'gradient':
        depth = {'backdrop': BACKDROPS[backdrop], **depth}
    check(design['key'], depth)
    return depth


def check(key, depth):
    total = 0
    for layer in depth['layers']:
        assert 1 <= len(layer['paths']) <= MAX_PATHS, f'{key} : {len(layer["paths"])} chemins'
        for p in layer['paths']:
            assert len(p['d']) <= MAX_PATH, f'{key} : chemin de {len(p["d"])} car.'
            assert MIN_OPACITY <= p['opacity'] <= MAX_OPACITY, f'{key} : encre {p["opacity"]}'
            total += len(p['d'])
        assert layer['width'] <= 512 and layer['height'] <= 512, key
    assert total <= MAX_TOTAL, f'{key} : {total} car. de profondeur'
    return total


if __name__ == '__main__':
    source, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    designs = [d for p in json.load(open(source))['packs'] for d in p['designs']]
    missing = [d['key'] for d in designs if d['key'] not in RECIPES]
    assert not missing, f'fonds sans recette : {missing}'
    for design in designs:
        depth = depth_of(design)
        total = check(design['key'], depth)
        with open(os.path.join(out, design['key'] + '.json'), 'w') as f:
            f.write(json.dumps(depth, indent=1, ensure_ascii=False) + '\n')
        print(f"{design['key']:<22} {len(depth['layers'])} couches  {sum(len(l['paths']) for l in depth['layers']):>2} chemins  {total:>6} car.")
