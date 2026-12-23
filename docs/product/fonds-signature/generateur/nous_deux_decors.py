"""Les décors de « Nous deux » (#26002) : chaque scène rend ses palettes, ses traits et sa profondeur.

Le couple garde ses rôles partout : peau `ink`, blanc doré `soft`, or `accent`. Le décor emprunte les mêmes rôles à
d'autres opacités (perspective atmosphérique : plus loin, plus pâle), et son ciel est le dégradé de profondeur.
"""
import math
import random

from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

import profondeur as P
from nous_deux_corps import Pen, smooth_open, ellipse_points, circle_path
from nous_deux_peinture import couple, stroke, strokes_of, union
from nous_deux_poses import embrace, gazing, follow, seated, leap, twirl, summit

W, H = 600, 1000


# ── Outils ──────────────────────────────────────────────────────────────

def pal(light, dark):
    keys = ('base', 'ink', 'soft', 'accent')
    return {'light': dict(zip(keys, light)), 'dark': dict(zip(keys, dark))}


def sky(angle, stops, blobs):
    return {'angle': angle, 'stops': [{'role': r, 'at': a} for r, a in stops],
            'blobs': [{'x': x, 'y': y, 'r': r, 'role': role, 'opacity': o} for x, y, r, role, o in blobs]}


def depth(key, back, far, mid):
    out = {'backdrop': back, 'layers': [P.build_layer({}, far, P.seed_of(key, 0)), P.build_layer({}, mid, P.seed_of(key, 1))]}
    P.check(key, out)
    return out


def sparks(motif, n, size, roles, op, drift, tile=(420, 420), **extra):
    return P.S(motif, n, size, roles, op, tile=tile, drift=drift, **extra)


def STARS(n, op, drift, roles=('soft', 'accent')):
    return sparks(['sparkle', 'dot'], n, (2, 5), list(roles), [op, op - 0.02], drift)


def area(shapes):
    return union([Polygon(s).buffer(0) if isinstance(s, list) else s for s in shapes])


def fill(g, role, opacity, tol=0.8):
    return strokes_of(g, role, opacity, tol)


def flat(g, role, opacity, limit=3900):
    """Une forme d'ARCHITECTURE (meuble, fenêtre, tour, pont) : des segments droits, jamais lissés, pour garder ses angles."""
    out, pen = [], Pen(0)
    polygons = [g] if isinstance(g, Polygon) else [q for q in getattr(g, 'geoms', []) if isinstance(q, Polygon)]
    for polygon in polygons:
        piece = Pen(0)
        for ring in [polygon.exterior, *polygon.interiors]:
            pts = list(ring.coords)[:-1]
            piece.move(pts[0])
            for q in pts[1:]:
                piece.line(q)
            piece.close()
        if pen.parts and len(pen.text()) + len(piece.text()) > limit:
            out.append(stroke(pen.text(), role, opacity))
            pen = Pen(0)
        pen.parts.extend(piece.parts)
    return out + ([stroke(pen.text(), role, opacity)] if pen.parts else [])


def lines(polylines, role, opacity, width, digits=0, limit=3900):
    """Des traits ouverts, en autant de chemins qu'il faut pour qu'aucun ne dépasse `limit` caractères."""
    out, pen = [], Pen(digits)
    for points in polylines:
        piece = Pen(digits)
        smooth_open(piece, points)
        if pen.parts and len(pen.text()) + len(piece.text()) > limit:
            out.append(stroke(pen.text(), role, opacity, width))
            pen = Pen(digits)
        smooth_open(pen, points)
    return out + ([stroke(pen.text(), role, opacity, width)] if pen.parts else [])


def disc(center, radius, role, opacity):
    pen = Pen(0)
    circle_path(pen, center, radius)
    return [stroke(pen.text(), role, opacity)]


def ground(y, bottom=H + 5):
    return Polygon([(-10, y), (W + 10, y), (W + 10, bottom), (-10, bottom)])


def catmull(points, per=4):
    out = []
    for i in range(len(points) - 1):
        p0 = points[i - 1] if i else points[i]
        p1, p2 = points[i], points[i + 1]
        p3 = points[i + 2] if i + 2 < len(points) else p2
        for k in range(per):
            t = k / per
            out.append(tuple(0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t * t
                                    + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t ** 3) for j in (0, 1)))
    return out + [points[-1]]


def wavy(rng, y, amp, step, bottom=H + 5):
    pts = [(x, y + amp * math.sin(x / step * 1.7 + rng.uniform(0, 0.4)) + rng.uniform(-amp, amp) * 0.4) for x in range(-10, W + step, step)]
    return Polygon([(-10, bottom)] + catmull(pts) + [(pts[-1][0], bottom)]).buffer(0)


def peaks(rng, base, tops, bottom=H + 5):
    """Une chaîne de montagnes : `tops` = [(x, y)] des sommets, des cols entre eux."""
    pts = [(-10, base)]
    for i, (x, y) in enumerate(tops):
        if i:
            px, py = tops[i - 1]
            pts.append(((px + x) / 2 + rng.uniform(-15, 15), max(py, y) + rng.uniform(40, 90)))
        pts += [(x - rng.uniform(4, 10), y + rng.uniform(6, 14)), (x, y), (x + rng.uniform(4, 10), y + rng.uniform(8, 16))]
    pts.append((W + 10, base))
    return Polygon([(-10, bottom)] + pts + [(W + 10, bottom)]).buffer(0)


def snowcaps(mountain, tops, size=60):
    """La neige des sommets : la montagne au-dessus d'une ligne en dents de scie, `size` sous chaque sommet."""
    caps = []
    for x, y in tops:
        edge = [(x - size * 2.2 + k * size * 0.44, y + size * (0.7 if k % 2 else 1.0)) for k in range(11)]
        caps.append(Polygon([(x - size * 2.2, y - 20)] + edge + [(x + size * 2.2, y - 20)]).buffer(0))
    return unary_union(caps).intersection(mountain)


def ellipse(center, rx, ry, angle=0, count=14):
    return Polygon(ellipse_points(center, rx, ry, count, angle=angle)).buffer(0)


def acacia(x, y, s):
    trunk = LineString([(x, y), (x + 4 * s, y - 40 * s), (x - 6 * s, y - 70 * s)]).buffer(4 * s)
    limbs = [LineString([(x + 2 * s, y - 45 * s), (x + 34 * s, y - 78 * s)]).buffer(2.4 * s),
             LineString([(x - 4 * s, y - 60 * s), (x - 36 * s, y - 80 * s)]).buffer(2.2 * s)]
    canopy = [ellipse((x + dx * s, y - 86 * s + dy * s), rx * s, ry * s) for dx, dy, rx, ry in ((-30, 0, 34, 9), (6, -4, 40, 10), (40, 2, 28, 8), (-6, 6, 30, 7))]
    return unary_union([trunk, *limbs, *canopy])


def baobab(x, y, s):
    trunk = Polygon([(x - 22 * s, y), (x - 15 * s, y - 50 * s), (x - 12 * s, y - 92 * s), (x + 12 * s, y - 92 * s), (x + 16 * s, y - 50 * s), (x + 24 * s, y)]).buffer(3 * s)
    branches = (([(x - 8 * s, y - 90 * s), (x - 30 * s, y - 112 * s), (x - 44 * s, y - 116 * s)], 3.4), ([(x, y - 92 * s), (x + 4 * s, y - 120 * s)], 3.2),
                ([(x + 8 * s, y - 90 * s), (x + 34 * s, y - 108 * s), (x + 48 * s, y - 106 * s)], 3.4),
                ([(x - 30 * s, y - 112 * s), (x - 32 * s, y - 126 * s)], 2), ([(x + 34 * s, y - 108 * s), (x + 38 * s, y - 122 * s)], 2))
    limbs = [LineString(pts).buffer(w * s) for pts, w in branches]
    tufts = [ellipse(c, 14 * s, 7 * s) for c in ((x - 44 * s, y - 120 * s), (x + 4 * s, y - 126 * s), (x + 48 * s, y - 110 * s), (x - 32 * s, y - 130 * s), (x + 38 * s, y - 126 * s))]
    return unary_union([trunk, *limbs, *tufts])


def pine(x, y, s):
    tiers = [Polygon([(x - (26 - i * 5) * s, y - i * 24 * s - 8 * s), (x, y - (i + 1) * 30 * s - 20 * s), (x + (26 - i * 5) * s, y - i * 24 * s - 8 * s)]) for i in range(4)]
    return unary_union(tiers + [LineString([(x, y), (x, y - 20 * s)]).buffer(3 * s)])


def palm(x, y, s, lean=1):
    """Un palmier : un stipe arqué, et des palmes en lames effilées qui retombent en arc."""
    trunk_pts = [(x + lean * (t * t * 60) * s, y - t * 230 * s) for t in [i / 8 for i in range(9)]]
    top = trunk_pts[-1]
    trunk = Polygon([(px - (6 - 2.5 * i / 8) * s, py) for i, (px, py) in enumerate(trunk_pts)]
                    + [(px + (6 - 2.5 * i / 8) * s, py) for i, (px, py) in reversed(list(enumerate(trunk_pts)))]).buffer(0)
    fronds = []
    for angle, reach in ((-175, 95), (-145, 105), (-115, 80), (-70, 70), (-35, 105), (-5, 100), (20, 80)):
        a = math.radians(angle)
        spine = [(top[0] + math.cos(a) * reach * s * t, top[1] + math.sin(a) * reach * s * t * 0.7 + (t * t) * 55 * s) for t in [k / 6 for k in range(7)]]
        left = [(px, py - 7 * s * math.sin(math.pi * k / 6)) for k, (px, py) in enumerate(spine)]
        right = [(px, py + 4 * s * math.sin(math.pi * k / 6)) for k, (px, py) in enumerate(spine)]
        fronds.append(Polygon(left + right[::-1]).buffer(0.6 * s))
    return unary_union([trunk, *fronds, Point(top).buffer(7 * s)])


def giraffe(x, y, s, facing=1):
    f = facing
    body = ellipse((x, y - 52 * s), 22 * s, 11 * s, angle=-8 * f)
    neck = LineString([(x + f * 16 * s, y - 58 * s), (x + f * 30 * s, y - 108 * s)]).buffer(5 * s)
    head = ellipse((x + f * 36 * s, y - 110 * s), 9 * s, 4 * s, angle=20 * f)
    legs = [LineString([(x + dx * s, y - 48 * s), (x + (dx + f * 2) * s, y)]).buffer(2 * s) for dx in (-16, -10, 12, 18)]
    return unary_union([body, neck, head, *legs])


def rocks(rng, cx, y, width, height, n=5):
    parts = []
    for i in range(n):
        x = cx - width / 2 + width * (i + 0.5) / n + rng.uniform(-10, 10)
        w, h = width / n * rng.uniform(0.8, 1.3), height * rng.uniform(0.5, 1.0)
        parts.append(Polygon([(x - w / 2, y), (x - w * 0.42, y - h * 0.6), (x - w * 0.1, y - h), (x + w * 0.3, y - h * 0.86), (x + w / 2, y - h * 0.3), (x + w / 2, y)]).buffer(2))
    return unary_union(parts)


def grass(rng, x0, x1, y, height, count):
    blades = []
    for _ in range(count):
        x, hgt = rng.uniform(x0, x1), rng.uniform(0.5, 1) * height
        lean = rng.uniform(-0.35, 0.35) * hgt
        blades.append([(x, y), (x + lean * 0.4, y - hgt * 0.55), (x + lean, y - hgt)])
    return blades


def birds(rng, x0, x1, y0, y1, n, size=6):
    out = []
    for _ in range(n):
        x, y, s = rng.uniform(x0, x1), rng.uniform(y0, y1), size * rng.uniform(0.6, 1.2)
        out += [[(x - s, y - s * 0.4), (x - s * 0.4, y - s * 0.55), (x, y)], [(x, y), (x + s * 0.4, y - s * 0.55), (x + s, y - s * 0.4)]]
    return out


def glints(rng, x0, x1, y0, y1, n, length=40):
    return [[(x, y), (x + length * rng.uniform(0.4, 1), y)] for x, y in ((rng.uniform(x0, x1), rng.uniform(y0, y1)) for _ in range(n))]


def scene(people, light, h, decor_back, decor_front=(), jewel_role='accent'):
    paths = list(decor_back) + couple(people, light, h) + list(decor_front)
    if jewel_role != 'accent':
        paths = [dict(p, role=jewel_role) if p['role'] == 'accent' and p['opacity'] >= 0.95 else p for p in paths]
    return [p for p in paths if p['d']]


# ── Les scènes ──────────────────────────────────────────────────────────

def lune():
    rng = random.Random(11)
    light = (-0.55, 0.85)
    palettes = pal(('#E6E9F3', '#15100D', '#FBF4E4', '#B8913F'), ('#0A1024', '#04050A', '#F4E7C9', '#D9B35C'))
    craters = area([ellipse((280, 290), 30, 20), ellipse((380, 380), 40, 26), ellipse((360, 250), 16, 11), ellipse((300, 420), 22, 14)])
    decor = (disc((330, 330), 165, 'soft', 0.92) + fill(craters, 'accent', 0.12)
             + fill(peaks(rng, 780, [(60, 700), (190, 735), (330, 690), (470, 720), (560, 680)]), 'ink', 0.14)
             + fill(wavy(rng, 840, 10, 60), 'ink', 0.3)
             + fill(area([[(-10, 905), (120, 893), (230, 888), (360, 890), (470, 898), (610, 880), (610, 1005), (-10, 1005)]]), 'ink', 0.94)
             + lines(grass(rng, 0, 600, 896, 30, 60), 'ink', 0.94, 2))
    back = sky(180, [('base', 0), ('base', 0.55), ('soft', 1)], [(0.55, 0.33, 0.6, 'soft', 0.32), (0.5, 1.0, 0.7, 'accent', 0.16)])
    return palettes, scene(embrace(300, 900, 54, light), light, 54, decor), depth('nous-deux-lune', back, STARS(48, 0.12, 0.04), STARS(22, 0.1, 0.1))


def lune_danse():
    rng = random.Random(12)
    light = (0.5, 0.86)
    palettes = pal(('#ECE6F1', '#140F12', '#FCF5E8', '#B48C46'), ('#120B22', '#050308', '#F4E8CE', '#DDB463'))
    posts = area([[(40, 860), (40, 700), (52, 690), (64, 700), (64, 860)], [(536, 860), (536, 700), (548, 690), (560, 700), (560, 860)]])
    decor = (disc((190, 300), 150, 'soft', 0.12) + disc((190, 300), 120, 'soft', 0.9)
             + fill(ground(860), 'ink', 0.9) + flat(posts, 'ink', 0.5)
             + lines([[(0, 760), (600, 760)], [(0, 790), (600, 790)]] + [[(x, 760), (x, 860)] for x in range(80, 540, 36)], 'ink', 0.5, 4)
             + lines(glints(rng, 40, 560, 880, 990, 22, 60), 'soft', 0.18, 2))
    back = sky(180, [('base', 0), ('base', 0.6), ('soft', 1)], [(0.3, 0.3, 0.5, 'soft', 0.28), (0.8, 0.9, 0.6, 'accent-prev', 0.14)])
    return (palettes, scene(twirl(300, 870, 52, light, wind=1.3), light, 52, decor),
            depth('nous-deux-lune-danse', back, STARS(40, 0.12, 0.04), sparks('heart', 10, (5, 9), ['accent', 'soft'], [0.08, 0.1], 0.12)))


def savane():
    rng = random.Random(21)
    light = (0.7, 0.7)
    palettes = pal(('#FBEBD9', '#1A110C', '#FFF7E8', '#D98A2B'), ('#24120B', '#070403', '#F6E3C0', '#F0A040'))
    decor = (disc((170, 610), 160, 'accent', 0.12) + disc((170, 610), 120, 'accent', 0.5)
             + fill(wavy(rng, 700, 8, 70), 'ink', 0.22)
             + fill(union([acacia(470, 712, 1.5), acacia(90, 716, 0.8), giraffe(250, 712, 0.75, -1), giraffe(310, 716, 0.6, -1)]), 'ink', 0.5)
             + fill(wavy(rng, 860, 6, 80), 'ink', 0.92)
             + lines(grass(rng, 0, 600, 866, 34, 80), 'ink', 0.92, 2)
             + lines(birds(rng, 260, 520, 260, 420, 6, 9), 'ink', 0.6, 2))
    back = sky(180, [('base', 0), ('soft', 0.6), ('base', 1)], [(0.3, 0.62, 0.7, 'accent', 0.38), (0.8, 0.3, 0.5, 'accent-prev', 0.16)])
    return (palettes, scene(gazing(300, 880, 52, light, hers='twopiece'), light, 52, decor),
            depth('nous-deux-savane', back, sparks('dot', 24, (2, 4), ['accent', 'soft'], [0.1, 0.12], 0.05), sparks('dot', 16, (3, 6), ['accent'], [0.1], 0.12)))


def baobab_soir():
    rng = random.Random(22)
    light = (-0.75, 0.66)
    palettes = pal(('#F7E6E0', '#1A0F0C', '#FFF6EC', '#C9803A'), ('#1E0E16', '#060304', '#F4DFC4', '#EE9A4E'))
    decor = (disc((470, 520), 70, 'accent', 0.55)
             + fill(wavy(rng, 690, 6, 90), 'ink', 0.25)
             + fill(baobab(150, 860, 3.2), 'ink', 0.94)
             + fill(wavy(rng, 860, 5, 90), 'ink', 0.94)
             + lines(grass(rng, 0, 600, 866, 26, 60), 'ink', 0.94, 2)
             + lines(birds(rng, 360, 560, 300, 420, 5, 8), 'ink', 0.5, 2))
    back = sky(180, [('base', 0), ('soft', 0.7), ('base', 1)], [(0.78, 0.52, 0.6, 'accent', 0.34), (0.2, 0.2, 0.5, 'accent-prev', 0.14)])
    return (palettes, scene(seated(370, 850, 50, light, hers='robe', hair='braids'), light, 50, decor),
            depth('nous-deux-baobab', back, STARS(30, 0.1, 0.04), sparks('dot', 12, (3, 5), ['accent'], [0.1], 0.12)))


def foret():
    rng = random.Random(31)
    light = (0.45, 0.89)
    palettes = pal(('#EEF1E6', '#121410', '#FBF6E8', '#B39A45'), ('#0C1410', '#030504', '#EFE6CC', '#CDB45E'))
    rays = area([[(x, -10), (x + 60, -10), (x + 240, 1010), (x + 150, 1010)] for x in (40, 200, 330)])
    trunks = union([Polygon([(x - w, 1005), (x - w * 0.7, -10), (x + w * 0.7, -10), (x + w, 1005)]) for x, w in ((40, 30), (140, 16), (470, 22), (560, 34))])
    far = union([Polygon([(x - w, 900), (x - w * 0.8, -10), (x + w * 0.8, -10), (x + w, 900)]) for x, w in ((90, 9), (230, 8), (330, 10), (400, 7), (520, 9))])
    moss = union([ellipse((rng.uniform(0, 600), rng.uniform(905, 990)), rng.uniform(14, 30), 6) for _ in range(10)])
    decor = (fill(rays, 'soft', 0.22) + fill(far, 'ink', 0.18) + fill(trunks, 'ink', 0.7)
             + fill(wavy(rng, 900, 5, 70), 'ink', 0.85) + fill(ellipse((300, 875), 230, 26, count=20), 'ink', 0.92) + fill(moss, 'soft', 0.08))
    back = sky(170, [('soft', 0), ('base', 0.6), ('base', 1)], [(0.3, 0.05, 0.7, 'accent', 0.18)])
    return (palettes, scene(seated(300, 860, 50, light, his='tunic', hair='locs'), light, 50, decor),
            depth('nous-deux-foret', back, sparks('leaf', 14, (8, 14), ['ink', 'accent'], [0.06, 0.08], 0.05), sparks('dot', 18, (2, 4), ['accent', 'soft'], [0.12, 0.12], 0.14)))


def chute():
    rng = random.Random(41)
    light = (0.0, 1.0)
    palettes = pal(('#E8F0F1', '#101415', '#FAF7EE', '#A89350'), ('#0A1618', '#030607', '#F0E9D6', '#C9B15E'))
    cliff = area([[(-10, 120), (180, 160), (200, 560), (160, 760), (-10, 780)], [(610, 100), (420, 150), (400, 560), (440, 760), (610, 790)]])
    fall = area([[(190, 150), (410, 140), (420, 760), (180, 760)]])
    streaks = [[(x, 160 + rng.uniform(0, 120)), (x + rng.uniform(-6, 6), 740)] for x in range(200, 410, 14)]
    mist = union([Point(rng.uniform(150, 450), rng.uniform(720, 790)).buffer(rng.uniform(20, 50), 10) for _ in range(14)])
    decor = (fill(fall, 'soft', 0.55) + lines(streaks, 'soft', 0.5, 3) + fill(cliff, 'ink', 0.55) + fill(mist, 'soft', 0.35)
             + fill(ground(760), 'ink', 0.25) + lines(glints(rng, 20, 580, 800, 990, 26, 50), 'soft', 0.35, 2)
             + fill(rocks(rng, 300, 905, 420, 70, 6), 'ink', 0.94))
    back = sky(180, [('soft', 0), ('base', 0.5), ('base', 1)], [(0.5, 0.0, 0.6, 'accent', 0.14)])
    return (palettes, scene(gazing(300, 875, 50, light, his='bare', hers='dress', hair='braids'), light, 50, decor),
            depth('nous-deux-chute', back, sparks('dot', 30, (2, 5), ['soft'], [0.12], 0.05), sparks('dot', 20, (3, 7), ['soft', 'accent'], [0.12, 0.08], 0.14)))


def futur():
    rng = random.Random(51)
    light = (-0.5, 0.86)
    palettes = pal(('#ECEAF6', '#120F18', '#FBF7EE', '#C79B3B'), ('#0B0A1C', '#04030A', '#F3E8CC', '#E0B050'))
    towers, beacons = [], []
    for x in range(-10, 620, 46):
        top, w = rng.uniform(260, 620), rng.uniform(26, 40)
        towers.append(Polygon([(x, 900), (x, top + 20), (x + w * 0.5, top), (x + w, top + 20), (x + w, 900)]))
        beacons.append([(x + w * 0.5, top), (x + w * 0.5, top - rng.uniform(20, 60))])
    ring = [[(300 + 220 * math.cos(t), 470 + 40 * math.sin(t)) for t in [k / 24 * 2 * math.pi for k in range(25)]]]
    walk = area([[(-10, 870), (610, 840), (610, 880), (-10, 910)]])
    decor = (flat(unary_union(towers), 'ink', 0.3) + lines(beacons, 'accent', 0.6, 2) + lines(ring, 'accent', 0.35, 3)
             + lines([[(x, rng.uniform(300, 700)), (x, 900)] for x in range(30, 600, 70)], 'soft', 0.08, 10)
             + flat(walk, 'ink', 0.94) + fill(area([[(-10, 910), (610, 880), (610, 1005), (-10, 1005)]]), 'ink', 0.6)
             + lines([[(-10, 800), (610, 770)], [(-10, 870), (610, 840)]], 'accent', 0.8, 3)
             + lines([[(x, 800 - x * 0.05), (x, 870 - x * 0.05)] for x in range(10, 600, 60)], 'accent', 0.5, 2))
    back = sky(180, [('base', 0), ('soft', 0.75), ('base', 1)], [(0.5, 0.48, 0.6, 'accent', 0.2), (0.1, 0.2, 0.5, 'accent-next', 0.12)])
    return (palettes, scene(gazing(300, 868, 50, light, his='suit', hair='bun'), light, 50, decor),
            depth('nous-deux-futur', back, sparks('plus', 18, (4, 7), ['accent', 'soft'], [0.08, 0.1], 0.05, stroke=True, width=1.2), sparks('dot', 22, (2, 4), ['accent'], [0.12], 0.14)))


def thermes():
    rng = random.Random(61)
    light = (0.55, 0.83)
    palettes = pal(('#EEF0EC', '#141210', '#FFFAF0', '#B9984A'), ('#101418', '#040506', '#F1E7D0', '#D6B566'))
    water_y = 760
    tops = [(80, 420), (260, 360), (430, 430), (560, 390)]
    mountains = peaks(rng, 600, tops)
    steam = [[(x, 760), (x + 20, 690), (x - 10, 630), (x + 15, 570)] for x in range(110, 520, 95)]
    decor = (fill(mountains, 'ink', 0.18) + fill(snowcaps(mountains, tops, 50), 'soft', 0.7)
             + fill(area([[(-10, 700), (610, 690), (610, 1005), (-10, 1005)]]), 'ink', 0.5) + fill(ellipse((300, 820), 360, 80, count=28), 'soft', 0.5)
             + fill(rocks(rng, 70, 830, 160, 90, 3).union(rocks(rng, 540, 820, 160, 110, 3)), 'ink', 0.9)
             + fill(rocks(rng, 300, 1000, 700, 90, 8), 'ink', 0.94))
    people = [p.clip(water_y) for p in gazing(300, 930, 50, light, his='bare', hers='bikini', hair='bun', gap=1.6)]
    front = (lines([[(130, water_y + k * 14), (470, water_y + k * 14)] for k in range(1, 4)], 'soft', 0.5, 2)
             + lines(steam, 'soft', 0.1, 14) + lines(steam, 'soft', 0.06, 30))
    back = sky(180, [('soft', 0), ('base', 0.6), ('base', 1)], [(0.5, 0.6, 0.6, 'accent', 0.12)])
    return (palettes, scene(people, light, 50, decor, front),
            depth('nous-deux-thermes', back, sparks('dot', 18, (6, 14), ['soft'], [0.08], 0.04), sparks('dot', 24, (2, 5), ['soft', 'accent'], [0.12, 0.1], 0.12)))


def montagne():
    rng = random.Random(71)
    light = (-0.6, 0.8)
    palettes = pal(('#E9EEF4', '#12151A', '#FFFFFF', '#C49A42'), ('#0C1220', '#04060A', '#EEF0F4', '#DDB05A'))
    far_tops, near_tops = [(40, 560), (170, 500), (300, 540), (420, 470), (560, 530)], [(120, 680), (480, 700)]
    far, near = peaks(rng, 700, far_tops), peaks(rng, 820, near_tops)
    clouds = union([ellipse((rng.uniform(0, 600), rng.uniform(740, 820)), rng.uniform(60, 120), 12) for _ in range(6)])
    rock = area([[(120, 1005), (200, 900), (260, 880), (360, 882), (420, 905), (520, 1005)]])
    decor = (fill(far, 'ink', 0.14) + fill(snowcaps(far, far_tops, 46), 'soft', 0.8) + fill(near, 'ink', 0.3) + fill(snowcaps(near, near_tops, 40), 'soft', 0.6)
             + fill(clouds, 'soft', 0.4) + fill(rock, 'ink', 0.94) + lines(birds(rng, 60, 300, 380, 480, 4, 8), 'ink', 0.5, 2))
    back = sky(180, [('soft', 0), ('base', 0.7), ('base', 1)], [(0.2, 0.45, 0.6, 'accent', 0.2)])
    return (palettes, scene(summit(310, 885, 50, light), light, 50, decor),
            depth('nous-deux-montagne', back, sparks('dot', 26, (2, 4), ['soft', 'accent'], [0.12, 0.08], 0.04), sparks('chevron', 8, (6, 9), ['ink'], [0.08], 0.12, width=1.4)))


def saut():
    rng = random.Random(81)
    light = (0.6, 0.8)
    palettes = pal(('#FDEEE6', '#170F0C', '#FFF8EE', '#E08A4A'), ('#1C0F14', '#050304', '#F8E6CC', '#F2A25A'))
    ripples = [[(x, 740 + k * 16), (x + rng.uniform(40, 120), 740 + k * 16)] for k in range(8) for x in (rng.uniform(0, 250), rng.uniform(300, 520))]
    shadows = union([ellipse((x, 935), 46, 7) for x in (247, 351)])
    decor = (disc((300, 690), 110, 'accent', 0.45) + fill(ground(720), 'ink', 0.3) + lines(ripples, 'soft', 0.45, 2)
             + fill(wavy(rng, 900, 5, 90), 'ink', 0.9) + fill(union([palm(40, 905, 1.6, 1), palm(570, 905, 1.2, -1)]), 'ink', 0.92)
             + lines(birds(rng, 220, 420, 300, 400, 5, 8), 'ink', 0.5, 2) + fill(shadows, 'ink', 0.35))
    back = sky(180, [('base', 0), ('soft', 0.6), ('base', 1)], [(0.5, 0.66, 0.7, 'accent', 0.34), (0.2, 0.25, 0.5, 'accent-prev', 0.14)])
    return (palettes, scene(leap(300, 905, 46, light, lift=2.3), light, 46, decor),
            depth('nous-deux-saut', back, sparks('dot', 20, (2, 4), ['accent', 'soft'], [0.1, 0.12], 0.05), sparks('sparkle', 14, (4, 7), ['accent'], [0.1], 0.14)))


def chambre():
    rng = random.Random(91)
    light = (0.0, 1.0)
    palettes = pal(('#EEE8E2', '#140F0D', '#FFF8EC', '#BE9645'), ('#0E0C12', '#040305', '#F2E6CE', '#D9AE58'))
    window = area([[(110, 820), (110, 280), (140, 210), (300, 150), (460, 210), (490, 280), (490, 820)]])
    skyline = union([Polygon([(x, 820), (x, top), (x + 34, top), (x + 34, 820)]) for x, top in ((x, rng.uniform(580, 720)) for x in range(110, 490, 34))]).intersection(window)
    city = Pen(0)
    for _ in range(26):
        circle_path(city, (rng.uniform(120, 480), rng.uniform(600, 800)), 2.5)
    frame = window.buffer(9, join_style=2).difference(window).union(LineString([(300, 150), (300, 820)]).buffer(5, cap_style=2)).union(LineString([(110, 470), (490, 470)]).buffer(5, cap_style=2))
    curtain = area([[(-10, 60), (110, 60), (90, 400), (130, 1005), (-10, 1005)], [(610, 60), (490, 60), (510, 400), (470, 1005), (610, 1005)]])
    folds = [[(x, 70), (x - 8, 500), (x + 6, 990)] for x in (20, 60, 540, 580)]
    decor = (fill(ground(-10), 'ink', 0.06) + flat(window, 'soft', 0.25) + disc((410, 300), 40, 'soft', 0.9) + flat(skyline, 'ink', 0.5) + [stroke(city.text(), 'accent', 0.8)]
             + flat(frame, 'ink', 0.85) + fill(curtain, 'soft', 0.9) + lines(folds, 'ink', 0.12, 14) + fill(ground(820), 'ink', 0.15))
    front = fill(ground(900), 'soft', 0.95) + lines([[(-10, 905), (610, 905)]], 'accent', 0.6, 3) + lines([[(-10, 940), (610, 940)], [(-10, 975), (610, 975)]], 'ink', 0.08, 6)
    back = sky(180, [('base', 0), ('base', 1)], [(0.5, 0.3, 0.6, 'accent', 0.1)])
    return (palettes, scene(seated(300, 905, 52, light, hers='robe', hair='afro'), light, 52, decor, front),
            depth('nous-deux-chambre', back, sparks('dot', 12, (8, 16), ['accent'], [0.06], 0.03), sparks('star', 10, (4, 7), ['accent', 'soft'], [0.08, 0.08], 0.12)))


def plage():
    rng = random.Random(101)
    light = (-0.7, 0.7)
    palettes = pal(('#FCEBDD', '#160F0C', '#FFF7EA', '#D9893E'), ('#1A1020', '#050306', '#F6E2C4', '#F09A48'))
    path_of_sun = [[(440 - w, 680 + k * 18), (440 + w, 680 + k * 18)] for k, w in enumerate((60, 50, 70, 40, 56, 30, 44, 24, 30))]
    decor = (disc((440, 610), 80, 'accent', 0.55) + fill(area([[(-10, 660), (610, 660), (610, 860), (-10, 860)]]), 'ink', 0.32)
             + lines(path_of_sun, 'accent', 0.5, 3)
             + lines([[(x, 700 + k * 22), (x + rng.uniform(30, 80), 700 + k * 22)] for k in range(7) for x in (rng.uniform(0, 300),)], 'soft', 0.35, 2)
             + fill(wavy(rng, 858, 4, 120), 'ink', 0.55) + lines([[(-10, 860), (120, 852), (260, 864), (400, 854), (610, 866)]], 'soft', 0.7, 3)
             + fill(palm(560, 870, 1.4, -1), 'ink', 0.9) + lines(glints(rng, 60, 560, 880, 990, 14, 50), 'soft', 0.25, 2))
    back = sky(180, [('base', 0), ('soft', 0.55), ('base', 1)], [(0.73, 0.6, 0.6, 'accent', 0.32), (0.1, 0.2, 0.5, 'accent-prev', 0.14)])
    return (palettes, scene(follow(290, 905, 48, light, hers='twopiece', wind=1.0, facing=-1), light, 48, decor),
            depth('nous-deux-plage', back, sparks('dot', 22, (2, 4), ['accent', 'soft'], [0.1, 0.12], 0.05), sparks('dot', 18, (2, 5), ['soft'], [0.12], 0.14)))


def canape():
    light = (0.7, 0.7)
    palettes = pal(('#F2EBE2', '#15100D', '#FFF8EC', '#C2913D'), ('#120E0C', '#050403', '#F2E4C8', '#E0A64C'))
    fire = area([[(200, 700), (400, 700), (400, 560), (300, 520), (200, 560)]])
    flames = union([Polygon([(x - 18, 700), (x, 700 - h), (x + 18, 700)]).buffer(6) for x, h in ((250, 70), (285, 110), (320, 90), (350, 60))])
    mantel = area([[(150, 720), (450, 720), (450, 500), (150, 500)]]).difference(fire)
    lamp = union([LineString([(520, 860), (520, 560)]).buffer(4), Polygon([(480, 560), (560, 560), (540, 490), (500, 490)])])
    sofa = area([[(20, 1005), (20, 880), (30, 866), (70, 866), (80, 880), (80, 900), (520, 900), (520, 880), (530, 866), (570, 866), (580, 880), (580, 1005)], [(70, 900), (70, 838), (82, 828), (518, 828), (530, 838), (530, 900)]])
    decor = (flat(mantel, 'ink', 0.4) + flat(fire, 'ink', 0.85) + fill(flames, 'accent', 0.85) + disc((300, 640), 160, 'accent', 0.1)
             + flat(lamp, 'ink', 0.6) + disc((520, 540), 70, 'accent', 0.15) + fill(ground(760), 'ink', 0.1))
    people = [p.clip(845) for p in seated(300, 880, 50, light, hers='robe')]
    front = flat(sofa, 'ink', 0.92) + lines([[(60, 845), (540, 845)]], 'accent', 0.5, 3) + lines([[(300, 850), (300, 1000)]], 'soft', 0.12, 3)
    back = sky(180, [('base', 0), ('base', 1)], [(0.5, 0.62, 0.6, 'accent', 0.16)])
    return (palettes, scene(people, light, 50, decor, front),
            depth('nous-deux-canape', back, sparks('dot', 14, (2, 4), ['accent'], [0.1], 0.04), sparks('sparkle', 12, (3, 6), ['accent', 'soft'], [0.1, 0.1], 0.12)))


def pont():
    rng = random.Random(121)
    light = (-0.5, 0.86)
    palettes = pal(('#E7EEF0', '#12161A', '#FBF8F0', '#B8964A'), ('#0A1418', '#030608', '#F0E8D2', '#D6B060'))
    deck = area([[(150, -10), (450, -10), (520, 1005), (80, 1005)]])
    planks = [[(150 - 70 * t, -10 + 1015 * t), (450 + 70 * t, -10 + 1015 * t)] for t in [i / 26 for i in range(1, 26)]]
    posts = [[(150 - 70 * t, -10 + 1015 * t), (140 - 70 * t, -4 + 1015 * t)] for t in [i / 9 for i in range(1, 9)]]
    decor = (fill(ground(-10), 'ink', 0.3) + lines(glints(rng, 0, 140, 40, 980, 16, 50) + glints(rng, 470, 600, 40, 980, 16, 50), 'soft', 0.4, 3)
             + flat(deck, 'soft', 0.7) + lines(planks, 'ink', 0.18, 2) + lines([[(150, -10), (80, 1005)], [(450, -10), (520, 1005)]], 'ink', 0.85, 10)
             + lines(posts, 'ink', 0.85, 8))
    people = follow(300, 560, 50, light, his='suit', hers='gown', hair='afro', wind=0.6)
    for p in people:
        p.transform([1, 0, 0, 0.62, 0, 560 * 0.38 + 120])
    shadow = fill(union([ellipse((x, 690), 40, 10) for x in (240, 360)]), 'ink', 0.2)
    back = sky(180, [('base', 0), ('base', 1)], [(0.5, 0.5, 0.7, 'accent', 0.12)])
    return (palettes, scene(people, light, 50, decor + shadow),
            depth('nous-deux-pont', back, sparks('dot', 20, (3, 6), ['soft'], [0.1], 0.04), sparks('leaf', 12, (5, 9), ['accent', 'ink'], [0.08, 0.06], 0.12)))


def aventure():
    rng = random.Random(131)
    light = (-0.6, 0.8)
    palettes = pal(('#F1ECE2', '#15120F', '#FFF9EE', '#C38E3C'), ('#14110C', '#050403', '#F3E6CA', '#E0A650'))
    slope = area([[(-10, 1005), (-10, 960), (200, 910), (420, 880), (610, 820), (610, 1005)]])
    decor = (disc((470, 360), 60, 'accent', 0.35) + fill(peaks(rng, 660, [(60, 520), (210, 470), (360, 540), (520, 480)]), 'ink', 0.18)
             + fill(wavy(rng, 760, 14, 60), 'ink', 0.32) + fill(union([pine(x, 790, rng.uniform(0.7, 1.1)) for x in range(10, 600, 52)]), 'ink', 0.45)
             + fill(slope, 'ink', 0.94) + lines([[(30, 960), (220, 925), (420, 895), (600, 850)]], 'soft', 0.25, 4))
    people = follow(300, 900, 48, light, his='trek', hers='explorer', hair='braids', wind=0.4)
    packs = []
    for p in people:
        f = p.fig
        top = f.torso_points(0.0, 0.12, 0.12)
        back_pt = top[-1] if f.f > 0 else top[0]
        packs.append(ellipse((back_pt[0] - f.f * f.u(0.35), back_pt[1] + f.u(0.9)), f.u(0.42), f.u(0.75)))
    back = sky(180, [('soft', 0), ('base', 0.7), ('base', 1)], [(0.75, 0.35, 0.5, 'accent', 0.2)])
    return (palettes, scene(people, light, 48, decor + fill(union(packs), 'ink', 0.9)),
            depth('nous-deux-aventure', back, sparks('dot', 22, (2, 4), ['accent'], [0.1], 0.04), sparks('leaf', 12, (5, 8), ['ink', 'accent'], [0.06, 0.08], 0.12)))


def aurores():
    rng = random.Random(141)
    light = (0.3, 0.95)
    palettes = pal(('#E8F1F0', '#0F1414', '#F8FFFC', '#2FB89A'), ('#06141A', '#020607', '#EAF6F2', '#3FD9B0'))
    curtains = [[(x, 160 + k * 50 + 50 * math.sin(x / 90 + k) + rng.uniform(-6, 6)) for x in range(-20, 640, 40)] for k in range(5)]
    rays = [[(x, 140 + rng.uniform(0, 80)), (x + rng.uniform(-10, 10), 420 + rng.uniform(0, 80))] for x in range(20, 600, 24)]
    trees = union([pine(x, 830 + rng.uniform(-10, 10), rng.uniform(0.6, 1.0)) for x in list(range(0, 180, 30)) + list(range(430, 610, 30))])
    decor = (lines(curtains, 'accent', 0.16, 38) + lines(curtains, 'accent', 0.3, 10) + lines(rays, 'accent', 0.14, 4)
             + fill(trees, 'ink', 0.7) + fill(wavy(rng, 820, 18, 90), 'soft', 0.95) + lines([[(-10, 860), (200, 840), (420, 852), (610, 836)]], 'ink', 0.08, 6))
    people = [p.clip(902) for p in seated(300, 900, 48, light, his='suit', hers='gown', hair='afro')]
    back = sky(180, [('base', 0), ('base', 0.6), ('soft', 1)], [(0.5, 0.25, 0.7, 'accent', 0.22), (0.1, 0.5, 0.5, 'accent-next', 0.12)])
    return palettes, scene(people, light, 48, decor, jewel_role='soft'), depth('nous-deux-aurores', back, STARS(50, 0.12, 0.04), STARS(24, 0.1, 0.1))


def neige():
    rng = random.Random(151)
    light = (-0.5, 0.86)
    palettes = pal(('#EEF2F6', '#12151A', '#FFFFFF', '#B9944C'), ('#0E1420', '#04060A', '#EEF1F6', '#D8AF5C'))
    tops = [(90, 470), (250, 400), (420, 450), (560, 410)]
    far = peaks(rng, 640, tops)
    decor = (fill(far, 'ink', 0.2) + fill(snowcaps(far, tops, 90), 'soft', 0.9)
             + fill(union([pine(x, 760 + rng.uniform(-8, 8), rng.uniform(0.8, 1.3)) for x in range(0, 620, 34)]), 'ink', 0.5)
             + fill(wavy(rng, 780, 12, 80), 'soft', 0.95) + lines([[(-10, 905), (200, 890), (400, 900), (610, 885)]], 'ink', 0.06, 8)
             + lines([[(x, 900 + rng.uniform(0, 60)), (x + 10, 904 + rng.uniform(0, 60))] for x in range(20, 600, 40)], 'ink', 0.08, 3))
    back = sky(180, [('soft', 0), ('base', 0.7), ('base', 1)], [(0.3, 0.35, 0.6, 'accent', 0.1)])
    return (palettes, scene(follow(300, 905, 48, light, his='suit', hers='gown', hair='bun', wind=0.8), light, 48, decor),
            depth('nous-deux-neige', back, sparks('snowflake', 18, (5, 9), ['ink', 'accent'], [0.06, 0.06], 0.04, width=1.2), sparks('dot', 40, (2, 5), ['soft', 'ink'], [0.12, 0.08], 0.14)))


SCENES = {
    'nous-deux-lune': lune,
    'nous-deux-lune-danse': lune_danse,
    'nous-deux-savane': savane,
    'nous-deux-baobab': baobab_soir,
    'nous-deux-foret': foret,
    'nous-deux-chute': chute,
    'nous-deux-futur': futur,
    'nous-deux-thermes': thermes,
    'nous-deux-montagne': montagne,
    'nous-deux-saut': saut,
    'nous-deux-chambre': chambre,
    'nous-deux-plage': plage,
    'nous-deux-canape': canape,
    'nous-deux-pont': pont,
    'nous-deux-aventure': aventure,
    'nous-deux-aurores': aurores,
    'nous-deux-neige': neige,
}
