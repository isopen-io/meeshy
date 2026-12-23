"""Le corps des deux personnages de « Nous deux » (#26002) : squelette, poses par cibles, peau, vêtements, reflets, bijoux.

Tout est en unités du viewBox de la scène. Un personnage se décrit par une POSE (bassin, inclinaisons, cibles des mains et
des pieds) ; les coudes et les genoux se trouvent par cinématique inverse. Chaque membre est une capsule profilée (muscle)
et toutes les capsules d'une même couleur tiennent dans UN chemin : le remplissage `nonzero` en fait l'union.
"""
import math

# ── Géométrie ────────────────────────────────────────────────────────────

def add(a, b): return (a[0] + b[0], a[1] + b[1])
def sub(a, b): return (a[0] - b[0], a[1] - b[1])
def mul(a, k): return (a[0] * k, a[1] * k)
def length(a): return math.hypot(a[0], a[1])
def unit(a):
    n = length(a) or 1.0
    return (a[0] / n, a[1] / n)
def perp(a): return (-a[1], a[0])
def lerp(a, b, t): return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
def rot(a, deg):
    r = math.radians(deg)
    c, s = math.cos(r), math.sin(r)
    return (a[0] * c - a[1] * s, a[0] * s + a[1] * c)
def area(points):
    return sum(points[i][0] * points[(i + 1) % len(points)][1] - points[(i + 1) % len(points)][0] * points[i][1] for i in range(len(points))) / 2


def ik(root, target, upper, lower, bend):
    """Le coude (ou le genou) entre `root` et `target`, du côté `bend` (+1 / -1)."""
    d = sub(target, root)
    dist = min(max(length(d), abs(upper - lower) + 1e-3), upper + lower - 1e-3)
    direction = unit(d)
    end = add(root, mul(direction, dist))
    a = (upper * upper - lower * lower + dist * dist) / (2 * dist)
    h = math.sqrt(max(upper * upper - a * a, 0))
    return add(add(root, mul(direction, a)), mul(perp(direction), h * bend)), end


# ── Tracé : courbes lissées, commandes relatives, coordonnées entières ───

class Pen:
    """Écrit un chemin en commandes RELATIVES depuis des points absolus arrondis : l'arrondi ne dérive jamais."""

    def __init__(self, digits=0):
        self.parts = []
        self.at = (0, 0)
        self.digits = digits

    def r(self, value):
        q = round(value, self.digits)
        return int(q) if self.digits == 0 else q

    def fmt(self, *values):
        out = ''
        for value in values:
            text = f'{value}' if self.digits == 0 else (f'{value:.{self.digits}f}'.rstrip('0').rstrip('.') or '0')
            if text.startswith('0.'):
                text = text[1:]
            elif text.startswith('-0.'):
                text = '-' + text[2:]
            out += text if (text.startswith('-') or not out) else ' ' + text
        return out

    def point(self, p):
        return (self.r(p[0]), self.r(p[1]))

    def move(self, p):
        q = self.point(p)
        self.parts.append('M' + self.fmt(*q))
        self.at = q

    def rel(self, q):
        return (self.r(q[0] - self.at[0]), self.r(q[1] - self.at[1]))

    def curve(self, c1, c2, p):
        a, b, e = self.point(c1), self.point(c2), self.point(p)
        self.parts.append('c' + self.fmt(*self.rel(a), *self.rel(b), *self.rel(e)))
        self.at = e

    def line(self, p):
        e = self.point(p)
        self.parts.append('l' + self.fmt(*self.rel(e)))
        self.at = e

    def close(self):
        self.parts.append('z')

    def text(self):
        return ''.join(self.parts)


def smooth_closed(pen, points, tension=1.0, keep=False):
    if not keep and area(points) < 0:
        points = list(reversed(points))
    n = len(points)
    pen.move(points[0])
    for i in range(n):
        p0, p1, p2, p3 = points[(i - 1) % n], points[i], points[(i + 1) % n], points[(i + 2) % n]
        c1 = add(p1, mul(sub(p2, p0), tension / 6))
        c2 = sub(p2, mul(sub(p3, p1), tension / 6))
        pen.curve(c1, c2, p2)
    pen.close()


def smooth_open(pen, points, tension=1.0):
    pen.move(points[0])
    n = len(points)
    for i in range(n - 1):
        p0 = points[i - 1] if i > 0 else points[i]
        p3 = points[i + 2] if i + 2 < n else points[i + 1]
        p1, p2 = points[i], points[i + 1]
        pen.curve(add(p1, mul(sub(p2, p0), tension / 6)), sub(p2, mul(sub(p3, p1), tension / 6)), p2)


def ellipse_points(center, rx, ry, count=12, angle=0, wobble=None):
    out = []
    for i in range(count):
        t = 2 * math.pi * i / count
        k = 1 + (wobble(i) if wobble else 0)
        out.append(add(center, rot((math.cos(t) * rx * k, math.sin(t) * ry * k), angle)))
    return out


def circle_path(pen, center, radius):
    pen.move((center[0] - radius, center[1]))
    pen.parts.append('a' + pen.fmt(pen.r(radius), pen.r(radius), 0, 1, 0, pen.r(2 * radius), 0) + 'a' + pen.fmt(pen.r(radius), pen.r(radius), 0, 1, 0, -pen.r(2 * radius), 0))
    pen.at = (pen.r(center[0] - radius), pen.r(center[1]))
    pen.close()


# ── Le membre : une capsule au profil musculaire ─────────────────────────

def capsule(a, b, ra, rb, bulge=0.0, bulge_at=0.4, back=0.0, back_at=0.35, side=1, samples=6):
    """Contour d'un segment de `a` à `b`. `bulge` gonfle les deux côtés (muscle), `back` un seul (`side`, mollet, triceps)."""
    direction = unit(sub(b, a))
    normal = perp(direction)
    right, left = [], []
    for i in range(samples + 1):
        t = i / samples
        r = ra + (rb - ra) * t + bulge * math.sin(math.pi * min(1, t / (2 * bulge_at) if t < bulge_at else 0.5 + (t - bulge_at) / (2 * (1 - bulge_at))))
        extra = back * math.exp(-((t - back_at) ** 2) / 0.05)
        center = lerp(a, b, t)
        right.append(add(center, mul(normal, r + (extra if side > 0 else 0))))
        left.append(sub(center, mul(normal, r + (extra if side < 0 else 0))))
    cap_b = [add(b, rot(mul(normal, rb), -angle)) for angle in (45, 90, 135)]
    cap_a = [add(a, rot(mul(normal, -ra), -angle)) for angle in (45, 90, 135)]
    return right + cap_b + list(reversed(left)) + cap_a


# ── Proportions ──────────────────────────────────────────────────────────

BODY = {
    'm': dict(torso=2.7, neck=0.32, thigh=2.05, shin=2.0, upper=1.48, fore=1.3, hand=0.62, foot=0.95,
              torso_rows=[(-0.02, 0.28, 0.26, 0.26), (0.05, 0.62, 0.34, 0.3), (0.1, 0.98, 0.46, 0.42), (0.17, 1.08, 0.56, 0.48),
                          (0.28, 0.98, 0.64, 0.46), (0.45, 0.86, 0.6, 0.42), (0.62, 0.7, 0.5, 0.42), (0.78, 0.7, 0.46, 0.5),
                          (0.9, 0.72, 0.44, 0.6), (1.0, 0.64, 0.4, 0.54)],
              neck_r=0.25, arm=(0.27, 0.19, 0.06), fore_r=(0.22, 0.13, 0.04), thigh_r=(0.4, 0.25, 0.05), shin_r=(0.24, 0.12, 0.02, 0.08),
              shoulder=0.84, hip=0.34, head=1.0, jaw=1.08),
    'f': dict(torso=2.5, neck=0.32, thigh=2.05, shin=2.0, upper=1.4, fore=1.22, hand=0.58, foot=0.86,
              torso_rows=[(-0.02, 0.19, 0.18, 0.18), (0.05, 0.5, 0.26, 0.24), (0.1, 0.78, 0.36, 0.32), (0.17, 0.84, 0.42, 0.36),
                          (0.3, 0.74, 0.6, 0.36), (0.4, 0.72, 0.7, 0.36), (0.52, 0.58, 0.48, 0.36), (0.64, 0.5, 0.4, 0.42),
                          (0.8, 0.78, 0.44, 0.62), (0.9, 0.86, 0.46, 0.7), (1.0, 0.76, 0.42, 0.6)],
              neck_r=0.19, arm=(0.19, 0.14, 0.03), fore_r=(0.15, 0.095, 0.02), thigh_r=(0.37, 0.2, 0.04), shin_r=(0.19, 0.09, 0.01, 0.07),
              shoulder=0.68, hip=0.42, head=0.94, jaw=0.94),
}

HEAD_FRONT = [(0, -0.5), (0.27, -0.45), (0.37, -0.25), (0.38, -0.02), (0.37, 0.12), (0.33, 0.26), (0.24, 0.39), (0.12, 0.48), (0, 0.51),
              (-0.12, 0.48), (-0.24, 0.39), (-0.33, 0.26), (-0.37, 0.12), (-0.38, -0.02), (-0.37, -0.25), (-0.27, -0.45)]
HEAD_PROFILE = [(-0.02, -0.5), (0.24, -0.43), (0.36, -0.22), (0.39, -0.06), (0.52, 0.1), (0.42, 0.18), (0.44, 0.25), (0.4, 0.31),
                (0.42, 0.36), (0.35, 0.47), (0.16, 0.5), (-0.06, 0.38), (-0.36, 0.2), (-0.45, -0.02), (-0.4, -0.26), (-0.24, -0.44)]


class Figure:
    """Une pose résolue : joints, puis les chemins de peau, de vêtements, de reflets et de bijoux."""

    def __init__(self, spec):
        self.s = spec
        self.sex = spec['sex']
        self.b = BODY[self.sex]
        self.h = spec['h']
        self.f = spec.get('facing', 1)
        self.sx = spec.get('sx', 0.7)
        self.hsx = spec.get('head_sx', self.sx)
        self.light = unit(spec.get('light', (0.6, 0.8)))
        self.solve()

    def u(self, value):
        return value * self.h

    # le squelette
    def solve(self):
        s, b, h, f, sx = self.s, self.b, self.h, self.f, self.sx
        self.pelvis = spec_point(s['pelvis'])
        tilt = s.get('torso', 0)
        self.axis = rot((0, -1), tilt)
        self.across = rot((1, 0), tilt)
        self.neck = add(self.pelvis, mul(self.axis, self.u(b['torso'])))
        head_tilt = tilt + s.get('head', 0)
        self.head_axis = rot((0, -1), head_tilt)
        self.head = add(add(self.neck, mul(self.head_axis, self.u(b['neck'] + 0.5 * b['head']))), mul(rot((1, 0), head_tilt), self.u(f * (1 - self.hsx) * 0.1)))
        shoulder_half = self.u(b['shoulder']) * (0.18 + 0.82 * sx)
        hip_half = self.u(b['hip']) * (0.25 + 0.75 * sx)
        top = add(self.neck, mul(self.axis, -0.15 * self.u(b['torso'])))
        self.shoulders = {'near': add(top, mul(self.across, -f * shoulder_half)), 'far': add(top, mul(self.across, f * shoulder_half))}
        low = add(self.pelvis, mul(self.axis, self.u(0.1)))
        self.hips = {'near': add(low, mul(self.across, -f * hip_half)), 'far': add(low, mul(self.across, f * hip_half))}
        self.arms, self.legs = {}, {}
        for side in ('near', 'far'):
            arm = s['arms'][side]
            target = self.resolve(arm[0], self.shoulders[side])
            elbow, wrist = ik(self.shoulders[side], target, self.u(b['upper']), self.u(b['fore']), self.bend(self.shoulders[side], target, arm[1]))
            hand_dir = unit(sub(wrist, elbow)) if len(arm) < 3 else unit(rot(unit(sub(wrist, elbow)), arm[2]))
            self.arms[side] = (self.shoulders[side], elbow, wrist, add(wrist, mul(hand_dir, self.u(b['hand']))))
            leg = s['legs'][side]
            target = self.resolve(leg[0], self.hips[side])
            knee, ankle = ik(self.hips[side], target, self.u(b['thigh']), self.u(b['shin']), self.bend(self.hips[side], target, leg[1]))
            toe_dir = unit(leg[2]) if len(leg) > 2 else unit((f * max(1 - sx, 0.35), 0.22))
            foot = self.u(b['foot']) * (0.55 + 0.45 * (1 - sx) if len(leg) < 3 else 1)
            self.legs[side] = (self.hips[side], knee, ankle, add(ankle, mul(toe_dir, foot)))

    def bend(self, root, target, how):
        """Le côté du coude ou du genou : un signe, ou un mot (`down`, `up`, `fwd`, `back`) lu dans l'image."""
        if not isinstance(how, str):
            return how
        n = perp(unit(sub(target, root)))
        want = {'down': (0, 1), 'up': (0, -1), 'fwd': (self.f, 0), 'back': (-self.f, 0)}[how]
        return 1 if n[0] * want[0] + n[1] * want[1] >= 0 else -1

    def resolve(self, target, origin):
        if isinstance(target, tuple) and len(target) == 3 and target[2] == 'rel':
            return add(origin, (self.u(target[0]), self.u(target[1])))
        return spec_point(target)

    # le torse : largeurs de face, profondeurs devant / derrière, mêlées selon la frontalité
    def torso_points(self, grow=0.0, v_from=-0.02, v_to=1.04, neckline=None):
        b, f, sx = self.b, self.f, self.sx
        rows = b['torso_rows']
        def width(v, front):
            for (v0, w0, df0, db0), (v1, w1, df1, db1) in zip(rows, rows[1:]):
                if v0 <= v <= v1:
                    t = (v - v0) / (v1 - v0)
                    w, df, db = w0 + (w1 - w0) * t, df0 + (df1 - df0) * t, db0 + (db1 - db0) * t
                    break
            else:
                w, df, db = (rows[0][1:] if v < rows[0][0] else rows[-1][1:])
            return w * sx + (df if front else db) * (1 - sx) + grow
        length_t = self.u(b['torso'])
        def at(v, side_sign):
            front = side_sign == f
            return add(add(self.neck, mul(self.axis, -v * length_t)), mul(self.across, side_sign * self.u(width(v, front))))
        grid = sorted(set([r[0] for r in rows] + [(a[0] + c[0]) / 2 for a, c in zip(rows, rows[1:])]))
        vs = [v for v in grid if v_from - 1e-6 <= v <= v_to + 1e-6]
        vs = sorted(set([v_from] + vs + [min(v_to, 1.0)]))
        right = [at(v, 1) for v in vs]
        left = [at(v, -1) for v in reversed(vs)]
        bottom = [add(self.neck, mul(self.axis, -v_to * length_t))] if v_to > 1.0 else []
        top = []
        if neckline is not None:
            top = [add(add(self.neck, mul(self.axis, -(v_from + neckline) * length_t)), mul(self.across, f * (1 - self.sx) * self.u(0.2)))]
        return right + bottom + left + top

    def limb_shapes(self, side, part):
        b = self.b
        if part == 'arm':
            shoulder, elbow, wrist, tip = self.arms[side]
            ra, rb, bulge = b['arm']
            fa, fb, fbulge = b['fore_r']
            return [capsule(shoulder, elbow, self.u(ra), self.u(rb), self.u(bulge), 0.35, self.u(bulge * 0.6), 0.5, -self.f),
                    capsule(elbow, wrist, self.u(rb * 0.95), self.u(fb), self.u(fbulge), 0.3),
                    hand_shape(wrist, tip, self.u(fb * 0.95), self.f)]
        hip, knee, ankle, toe = self.legs[side]
        ra, rb, bulge = b['thigh_r']
        sa, sb, sbulge, calf = b['shin_r']
        heel = add(ankle, mul(unit(sub(ankle, toe)), self.u(0.12)))
        return [capsule(hip, knee, self.u(ra), self.u(rb), self.u(bulge), 0.3),
                capsule(knee, ankle, self.u(sa), self.u(sb), self.u(sbulge), 0.3, self.u(calf), 0.3, -self.f),
                foot_shape(heel, toe, self.u(sb * 1.1))]

    def head_points(self, scale=1.0):
        b, f, sx = self.b, self.f, self.hsx
        out = []
        for (fx, fy), (px, py) in zip(HEAD_FRONT, HEAD_PROFILE):
            x = fx * sx + px * f * (1 - sx)
            y = fy * sx + py * (1 - sx)
            if y > 0.1:
                x *= b['jaw']
            local = (x * self.u(b['head']) * scale, y * self.u(b['head']) * scale)
            out.append(add(self.head, rot(local, math.degrees(math.atan2(self.head_axis[0], -self.head_axis[1])))))
        return out

    def head_local(self, x, y):
        """Un point du visage, en fraction de la tête, orienté avec elle."""
        b = self.b
        angle = math.degrees(math.atan2(self.head_axis[0], -self.head_axis[1]))
        return add(self.head, rot((x * self.u(b['head']), y * self.u(b['head'])), angle))

    def face_x(self, front_x):
        """L'abscisse d'un trait du visage : symétrique de face, glissé vers l'avant de profil."""
        return front_x * self.hsx + self.f * 0.3 * (1 - self.hsx)


def spec_point(p):
    return (p[0], p[1])


def hand_shape(wrist, tip, radius, f):
    direction = unit(sub(tip, wrist))
    normal = perp(direction)
    mid = lerp(wrist, tip, 0.45)
    return [add(wrist, mul(normal, radius)), add(mid, mul(normal, radius * 1.25)), add(lerp(wrist, tip, 0.8), mul(normal, radius * 0.9)),
            add(tip, mul(normal, radius * 0.3)), add(tip, mul(direction, radius * 0.2)), add(tip, mul(normal, -radius * 0.4)),
            add(lerp(wrist, tip, 0.65), mul(normal, -radius * 1.2)), add(lerp(wrist, tip, 0.3), mul(normal, -radius * 1.35)),
            add(wrist, mul(normal, -radius))]


def foot_shape(heel, toe, radius):
    direction = unit(sub(toe, heel))
    normal = perp(direction)
    return [add(heel, mul(normal, radius * 0.9)), add(lerp(heel, toe, 0.4), mul(normal, radius * 1.05)), add(toe, mul(normal, radius * 0.45)),
            add(toe, mul(direction, radius * 0.3)), add(toe, mul(normal, -radius * 0.55)), add(lerp(heel, toe, 0.5), mul(normal, -radius * 0.7)),
            add(heel, mul(normal, -radius * 0.9)), add(heel, mul(direction, -radius * 0.5))]


def spline_closed(points, per=5, tension=1.0):
    """Les points d'une courbe fermée de Catmull-Rom, assez serrés pour en faire un polygone lisse."""
    n = len(points)
    out = []
    for i in range(n):
        p0, p1, p2, p3 = points[(i - 1) % n], points[i], points[(i + 1) % n], points[(i + 2) % n]
        c1 = add(p1, mul(sub(p2, p0), tension / 6))
        c2 = sub(p2, mul(sub(p3, p1), tension / 6))
        for k in range(per):
            t = k / per
            a = (1 - t) ** 3; b = 3 * (1 - t) ** 2 * t; c = 3 * (1 - t) * t * t; d = t ** 3
            out.append((a * p1[0] + b * c1[0] + c * c2[0] + d * p2[0], a * p1[1] + b * c1[1] + c * c2[1] + d * p2[1]))
    return out
