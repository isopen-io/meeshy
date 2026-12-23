"""Peindre le couple de « Nous deux » (#26002) : peau mate, blanc doré, reflets brillants, bijoux.

Chaque personnage est d'abord un ensemble de FORMES (shapely) : la peau, les vêtements, la peau du bras proche, sa
manche. Les formes se lissent (fermeture puis ouverture morphologiques : les jointures des capsules deviennent de la
chair), puis la scène les ordonne (le personnage de devant masque celui de derrière) et les fond en peu de chemins.
Les reflets se tirent de la silhouette elle-même : la part d'une forme que sa copie décalée dans le sens de la lumière ne
couvre plus est le bord ÉCLAIRÉ ; large et chaud, c'est le satiné de la peau ; fin et clair, c'est le brillant.
"""
import math

from shapely import affinity
from shapely.geometry import LineString, Point, Polygon
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

from nous_deux_corps import (Pen, add, sub, mul, unit, perp, lerp, rot, capsule, smooth_closed, smooth_open, ellipse_points, spline_closed,
                             circle_path)

EMPTY = Polygon()


def stroke(d, role, opacity, width=None):
    out = {'d': d, 'role': role, 'opacity': opacity}
    if width is not None:
        out['width'] = round(width, 1)
    return out


# ── Formes ───────────────────────────────────────────────────────────────

def shape(points, per=4):
    return Polygon(spline_closed(points, per)).buffer(0)


def union(items):
    geoms = [shape(item) if isinstance(item, list) else item for item in items if item is not None]
    geoms = [g for g in geoms if not g.is_empty]
    return unary_union(geoms) if geoms else EMPTY


def smooth(g, k):
    if g.is_empty or k <= 0:
        return g
    return g.buffer(k, 6).buffer(-2 * k, 6).buffer(k, 6)


def band(points, width):
    """Un trait épais devenu forme (mèche, anneau, chaîne) : il se masque comme le reste."""
    return LineString(points).buffer(width / 2, 6)


def ring(center, radius, width):
    return Point(center).buffer(radius + width / 2, 12).difference(Point(center).buffer(max(radius - width / 2, 0.1), 12))


def lit(g, light, width):
    """Le bord de `g` tourné vers la lumière, sur `width` d'épaisseur."""
    if g.is_empty:
        return EMPTY
    return g.difference(affinity.translate(g, light[0] * width, light[1] * width))


def shaded(g, light, width):
    if g.is_empty:
        return EMPTY
    return g.difference(affinity.translate(g, -light[0] * width, -light[1] * width))


def geom_paths(g, tol=0.9, digits=0, min_area=3.0, limit=3900):
    """Les chemins d'une forme, coupés entre ses polygones pour qu'aucun ne dépasse `limit` caractères."""
    out = []
    if g.is_empty:
        return out
    polygons = [g] if isinstance(g, Polygon) else [p for p in getattr(g, 'geoms', []) if isinstance(p, Polygon)]
    pen = Pen(digits)
    for polygon in polygons:
        piece, t = geom_path(polygon, tol, digits, min_area), tol
        while piece and len(piece) > limit:
            t *= 1.4
            piece = geom_path(polygon, t, digits, min_area)
        if not piece:
            continue
        if pen.parts and len(pen.text()) + len(piece) > limit:
            out.append(pen.text())
            pen = Pen(digits)
        pen.parts.append(piece)
    if pen.parts:
        out.append(pen.text())
    return out


def strokes_of(g, role, opacity, tol=0.9, digits=0, min_area=3.0):
    return [stroke(d, role, opacity) for d in geom_paths(g, tol, digits, min_area)]


def geom_path(g, tol=0.9, digits=0, min_area=3.0):
    pen = Pen(digits)
    if g.is_empty:
        return ''
    polygons = [g] if isinstance(g, Polygon) else [p for p in getattr(g, 'geoms', []) if isinstance(p, Polygon)]
    for polygon in polygons:
        if polygon.area < min_area:
            continue
        polygon = orient(polygon.simplify(tol, preserve_topology=True), 1.0)
        if polygon.is_empty:
            continue
        for ring_ in [polygon.exterior, *polygon.interiors]:
            points = list(ring_.coords)[:-1]
            if len(points) >= 3 and Polygon(points).area >= min_area:
                smooth_closed(pen, points, keep=True)
    return pen.text()


# ── Vêtements ────────────────────────────────────────────────────────────

def sleeve(fig, side, reach=1.0, grow=0.07):
    shoulder, elbow, wrist, _ = fig.arms[side]
    b = fig.b
    if reach <= 1:
        return [capsule(shoulder, lerp(shoulder, elbow, reach), fig.u(b['arm'][0] + grow), fig.u(b['arm'][1] + grow), fig.u(b['arm'][2]))]
    return [capsule(shoulder, elbow, fig.u(b['arm'][0] + grow), fig.u(b['arm'][1] + grow), fig.u(b['arm'][2])),
            capsule(elbow, lerp(elbow, wrist, reach - 1), fig.u(b['arm'][1] + grow), fig.u(b['fore_r'][1] + grow * 1.5))]


def trouser(fig, side, reach=1.0, grow=0.08):
    hip, knee, ankle, _ = fig.legs[side]
    b = fig.b
    start = lerp(hip, knee, 0.12)
    if reach <= 1:
        return [capsule(start, lerp(hip, knee, reach), fig.u(b['thigh_r'][0] + grow), fig.u(b['thigh_r'][1] + grow))]
    return [capsule(start, knee, fig.u(b['thigh_r'][0] + grow), fig.u(b['thigh_r'][1] + grow)),
            capsule(knee, lerp(knee, ankle, reach - 1), fig.u(b['thigh_r'][1] + grow), fig.u(b['shin_r'][1] + grow * 1.8))]


def skirt(fig, hem=0.95, flare=0.5, wind=0.0, train=0.0):
    """La jupe, des hanches à l'ourlet : `hem` 0 = genou, 1 = cheville ; `wind` la pousse, `train` la traîne derrière."""
    f = fig.f
    hips = fig.torso_points(0.06, 0.84, 0.86)
    right_hip, left_hip = hips[0], hips[-1]
    hem_points = [lerp(fig.legs[s][1], fig.legs[s][2], hem) for s in ('near', 'far')]
    lowest = max(p[1] for p in hem_points)
    xs = [p[0] for p in hem_points] + [right_hip[0], left_hip[0]]
    left_x, right_x = min(xs) - fig.u(flare), max(xs) + fig.u(flare)
    sway = fig.u(wind)
    right_x += sway + (fig.u(train) if f < 0 else 0)
    left_x += sway - (fig.u(train) if f > 0 else 0)
    trail = fig.u(train) * 0.18
    bottom_right = (right_x, lowest + (trail if f < 0 else 0))
    bottom_left = (left_x, lowest + (trail if f > 0 else 0))
    mid_right = add(lerp(right_hip, bottom_right, 0.45), (sway * 0.2 + fig.u(0.04), 0))
    mid_left = add(lerp(left_hip, bottom_left, 0.45), (sway * 0.2 - fig.u(0.04), 0))
    hem_line = []
    for i in range(1, 7):
        t = i / 7
        p = lerp(bottom_right, bottom_left, t)
        hem_line.append(add(p, (0, fig.u(0.1) * (1 if i % 2 else -0.5))))
    waist = fig.torso_points(0.04, 0.62, 0.64)
    return [right_hip, mid_right, bottom_right] + hem_line + [bottom_left, mid_left, left_hip, waist[-1], waist[0]]


OUTFITS = {
    # lui
    'linen': dict(torso=(-0.02, 0.98, 0.06, 0.3), sleeves=1.55, trousers=1.97, low=0.76),
    'suit': dict(torso=(-0.02, 1.0, 0.08, 0.22), sleeves=1.94, trousers=1.97, low=0.76),
    'bare': dict(trousers=1.97, low=0.82),
    'shorts': dict(trousers=0.6, low=0.84),
    'trek': dict(torso=(-0.02, 0.98, 0.08, 0.16), sleeves=1.5, trousers=1.92, low=0.76),
    'tunic': dict(torso=(-0.02, 1.16, 0.1, 0.24), sleeves=1.3, trousers=1.97, low=0.76),
    # elle
    'gown': dict(bodice=(0.26, 0.86), skirt=dict(hem=1.02, flare=0.6)),
    'dress': dict(bodice=(0.26, 0.86), skirt=dict(hem=0.4, flare=0.38)),
    'twopiece': dict(top=(0.27, 0.48), skirt=dict(hem=1.0, flare=0.5), low=0.84),
    'bikini': dict(top=(0.29, 0.45), bottom=(0.9, 1.04)),
    'robe': dict(bodice=(0.04, 0.9), skirt=dict(hem=0.2, flare=0.32), sleeves=1.3, neck=0.34),
    'explorer': dict(top=(0.02, 0.62), sleeves=0.6, shorts=0.45, low=0.84),
}


def garments(fig, outfit, wind=0.0, train=0.0, front_side='near'):
    o = OUTFITS[outfit]
    back, front = [], []
    if o.get('torso'):
        v0, v1, grow, neck = o['torso']
        back.append(fig.torso_points(grow, v0, v1, neckline=None if fig.s.get('back') else neck))
    if o.get('sleeves'):
        back += sleeve(fig, 'far' if front_side == 'near' else 'near', o['sleeves'])
        front += sleeve(fig, front_side, o['sleeves'])
    if o.get('trousers'):
        back.append(fig.torso_points(0.09, o.get('low', 0.78), 1.06))
        for side in ('far', 'near'):
            back += trouser(fig, side, o['trousers'])
    if o.get('bodice'):
        v0, v1 = o['bodice']
        back.append(fig.torso_points(0.04, v0, v1, neckline=o.get('neck')))
    if o.get('top'):
        back.append(fig.torso_points(0.04, *o['top']))
    if o.get('bottom'):
        back.append(fig.torso_points(0.05, *o['bottom']))
    if o.get('skirt'):
        sk = o['skirt']
        if o.get('low'):
            back.append(fig.torso_points(0.06, o['low'], 0.9))
        back.append(skirt(fig, sk['hem'], sk['flare'], wind, train))
    if o.get('shorts'):
        back.append(fig.torso_points(0.08, o.get('low', 0.84), 1.06))
        for side in ('far', 'near'):
            back += trouser(fig, side, o['shorts'], 0.1)
    return back, front


# ── Cheveux ──────────────────────────────────────────────────────────────

def hair(fig, style):
    f = fig.f
    shapes = []
    if style == 'afro':
        center = fig.head_local(0.0 if fig.s.get('back') else -0.1 * f, -0.2)
        shapes.append(ellipse_points(center, fig.u(0.64), fig.u(0.58), 26, wobble=lambda i: 0.035 * math.sin(i * 2.4) + 0.02 * math.cos(i * 5.1)))
    elif style == 'bun':
        shapes.append(fig.head_points(1.05))
        bun_x = 0.0 if fig.s.get('back') else -0.36 * f
        shapes.append(ellipse_points(fig.head_local(bun_x, -0.52), fig.u(0.26), fig.u(0.24), 12))
    elif style == 'braids':
        shapes.append(fig.head_points(1.06))
        for i in range(6):
            start = fig.head_local(-f * (0.18 + 0.05 * i), -0.32 + 0.1 * i)
            end = add(add(fig.neck, mul(fig.axis, -fig.u(1.0 + 0.1 * i))), mul(fig.across, -f * fig.u(0.3 + 0.06 * i)))
            mid = add(lerp(start, end, 0.5), mul(fig.across, -f * fig.u(0.18)))
            shapes.append(band([start, mid, end], fig.u(0.12)))
    elif style == 'locs':
        shapes.append(fig.head_points(1.07))
        for i in range(5):
            start = fig.head_local(-f * (0.2 + 0.04 * i), -0.3 + 0.1 * i)
            end = add(start, rot((-f * fig.u(0.15), fig.u(0.7 + 0.06 * i)), -f * 7 * i))
            shapes.append(band([start, lerp(start, end, 0.5), end], fig.u(0.13)))
    elif style == 'short':
        shapes.append(fig.head_points(1.03))
    return shapes


# ── Bijoux ───────────────────────────────────────────────────────────────

def jewels(fig, hands=('near', 'far')):
    """Les bijoux en PRIMITIVES (pastille, anneau, fil d'or) : un cercle s'écrit en trente caractères, son polygone en trois cents."""
    f, b = fig.f, fig.b
    out = []
    for side in hands:
        _, _, wrist, tip = fig.arms[side]
        n = perp(unit(sub(tip, wrist)))
        for k, offset in ((0.62, 0.3), (0.7, -0.2)):
            out.append(('dot', add(lerp(wrist, tip, k), mul(n, offset * fig.u(b['fore_r'][1]))), fig.u(0.075)))
        out.append(('line', [add(wrist, mul(n, fig.u(b['fore_r'][1] * 1.15))), add(wrist, mul(n, -fig.u(b['fore_r'][1] * 1.15)))], fig.u(0.06)))
    ears = [-f] if fig.hsx < 0.8 else [-1, 1]
    for sign in ears:
        ear = fig.head_local(sign * (0.33 * fig.hsx + 0.03) if fig.hsx > 0.3 else -f * 0.05, 0.1)
        size = 0.15 if fig.sex == 'f' else 0.08
        out.append(('ring', add(ear, (0, fig.u(size + 0.03))), fig.u(size), fig.u(0.045)))
        out.append(('dot', ear, fig.u(0.055)))
    if not fig.s.get('back'):
        brow = fig.face_x(0.24 * f)
        out += [('dot', fig.head_local(brow, -0.17), fig.u(0.045)), ('dot', fig.head_local(brow + 0.03 * f, -0.25), fig.u(0.04))]
    neck = fig.torso_points(-0.3 if fig.sex == 'f' else -0.42, 0.07, 0.07)
    low = add(fig.neck, mul(fig.axis, -(0.22 if fig.sex == 'f' else 0.17) * fig.u(fig.b['torso'])))
    out.append(('line', [neck[0], low, neck[-1]], fig.u(0.035)))
    belt = fig.torso_points(0.1 if fig.sex == 'm' else 0.06, 0.76 if fig.sex == 'm' else 0.64, 0.76 if fig.sex == 'm' else 0.64)
    out.append(('line', [belt[0], belt[-1]], fig.u(0.05)))
    return out


def jewel_strokes(items, digits=1):
    dots, lines_by_width = Pen(digits), {}
    for item in items:
        if item[0] == 'dot':
            circle_path(dots, item[1], item[2])
        elif item[0] == 'ring':
            pen = lines_by_width.setdefault(round(item[3] * 2) / 2 or 0.5, Pen(digits))
            circle_path(pen, item[1], item[2])
        else:
            pen = lines_by_width.setdefault(round(item[2] * 2) / 2 or 0.5, Pen(digits))
            smooth_open(pen, item[1])
    out = [stroke(dots.text(), 'accent', 1.0)] if dots.parts else []
    return out + [stroke(pen.text(), 'accent', 0.95, width) for width, pen in sorted(lines_by_width.items())]


def anchor(item):
    return item[1] if item[0] in ('dot', 'ring') else lerp(item[1][0], item[1][-1], 0.5)


# ── Un personnage : ses plans ────────────────────────────────────────────

class Layers:
    def __init__(self, fig, outfit, hair_style, wind=0.0, train=0.0, front_arm=True):
        k = fig.u(0.07)
        skin = [fig.torso_points(0.0), capsule(fig.neck, fig.head, fig.u(fig.b['neck_r']), fig.u(fig.b['neck_r'] * 0.92)), fig.head_points()]
        front_side = fig.s.get('front', 'near')
        back_side = 'far' if front_side == 'near' else 'near'
        arm = fig.limb_shapes(front_side, 'arm')
        arm_back = []
        cloth_back, cloth_front = garments(fig, outfit, wind, train, front_side)
        if not front_arm:
            arm_back, arm = arm, []
            cloth_back += cloth_front
            cloth_front = []
        self.fig = fig
        core = smooth(union(skin[:3] + fig.limb_shapes(back_side, 'arm')), k)
        legs = [smooth(union(fig.limb_shapes(side, 'leg')), k * 0.5) for side in ('far', 'near')]
        self.skin_back = union([core, *legs, union(hair(fig, hair_style))] + ([smooth(union(arm_back), k * 0.6)] if not front_arm else []))
        self.cloth_back = smooth(union(cloth_back), k * 0.6)
        self.skin_front = smooth(union(arm), k * 0.6)
        self.cloth_front = smooth(union(cloth_front), k * 0.6)
        self.gold = jewels(fig)

    def silhouette(self):
        return union([self.skin_back, self.cloth_back, self.skin_front, self.cloth_front])

    def clip(self, y_max=None, keep=None):
        """Ne garder que ce qui est au-dessus de `y_max` (assise, eau, dossier) ou dans `keep`."""
        area = keep if keep is not None else Polygon([(-2000, -2000), (3000, -2000), (3000, y_max), (-2000, y_max)])
        for name in ('skin_back', 'cloth_back', 'skin_front', 'cloth_front'):
            setattr(self, name, getattr(self, name).intersection(area))
        self.gold = [item for item in self.gold if area.contains(Point(anchor(item)))]
        return self

    def transform(self, matrix):
        """Une affine [a, b, d, e, xoff, yoff] (shapely) sur tous les plans : la vue plongeante d'un pont."""
        for name in ('skin_back', 'cloth_back', 'skin_front', 'cloth_front'):
            setattr(self, name, affinity.affine_transform(getattr(self, name), matrix))
        a, b, d, e, xo, yo = matrix
        move = lambda p: (a * p[0] + b * p[1] + xo, d * p[0] + e * p[1] + yo)
        self.gold = [(i[0], [move(q) for q in i[1]], i[2]) if i[0] == 'line' else (i[0], move(i[1]), *i[2:]) for i in self.gold]
        return self

    def body(self):
        return union([self.skin_back, self.cloth_back])

    def front(self):
        return union([self.skin_front, self.cloth_front])

    def hide(self, cover, names):
        if cover.is_empty:
            return
        for name in names:
            if name == 'gold':
                self.gold = [item for item in self.gold if not cover.contains(Point(anchor(item)))]
            else:
                setattr(self, name, getattr(self, name).difference(cover))


def couple(people, light, h, tol=0.9):
    """Les traits du groupe, le premier personnage le plus lointain : chaque plan masqué par ceux de devant, puis fondu."""
    bodies, fronts = [p.body() for p in people], [p.front() for p in people]
    covers = []
    for i in range(len(people)):
        over_body = union(bodies[i + 1:] + [f for j, f in enumerate(fronts) if j != i])
        covers.append((over_body.buffer(0.6) if not over_body.is_empty else over_body, union(fronts[i + 1:])))
    for p, (over_body, over_front) in zip(people, covers):
        p.hide(over_body, ('skin_back', 'cloth_back'))
        p.hide(over_front.buffer(0.6) if not over_front.is_empty else over_front, ('skin_front', 'cloth_front'))
        p.hide(over_body if p.front().is_empty else union([over_body.difference(p.front()), over_front]), ('gold',))
    light = unit(light)
    skin = union([p.skin_back for p in people] + [p.skin_front for p in people])
    cloth = union([p.cloth_back.difference(p.skin_front) for p in people] + [p.cloth_front for p in people])
    skin_seen = skin.difference(cloth)
    pieces = [p.skin_back for p in people] + [p.skin_front for p in people]
    satin = union([lit(piece, light, h * 0.18) for piece in pieces]).intersection(skin_seen)
    shine = union([lit(piece, light, h * 0.045) for piece in pieces]).intersection(skin_seen)
    folds = union([shaded(p.cloth_back, light, h * 0.2) for p in people] + [shaded(p.cloth_front, light, h * 0.16) for p in people]).intersection(cloth)
    glint = union([lit(p.cloth_back, light, h * 0.05) for p in people] + [lit(p.cloth_front, light, h * 0.05) for p in people]).intersection(cloth)
    gold = [item for p in people for item in p.gold]
    return (strokes_of(skin, 'ink', 0.96, tol) + strokes_of(cloth, 'soft', 0.97, tol) + strokes_of(folds, 'ink', 0.1, tol * 1.3)
            + strokes_of(satin, 'accent', 0.17, tol * 1.3) + strokes_of(shine, 'soft', 0.7, tol * 1.1, min_area=2.5)
            + strokes_of(glint, 'accent', 0.55, tol * 1.1, min_area=2.5) + jewel_strokes(gold))
