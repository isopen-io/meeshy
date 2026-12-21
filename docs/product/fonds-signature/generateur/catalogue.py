"""Les dix fonds signature, traduits au contrat `AppearanceDesign` du catalogue (#24350).

    pip install svgelements
    python3 catalogue.py .. ../../../../packages/shared/design/appearance/wallpapers/signature-designs.json

Le catalogue ne transporte que des DONNÉES (packages/shared/types/appearance-design.ts) : une tuile de
512 au plus, 24 chemins au plus, 24 000 caractères de chemin en tout, 12 % d'encre au plus, et seules les
commandes M L H V C S Q A Z (les lecteurs iOS et Android ne lisent rien d'autre). Ce script lit la couche
« près » de chaque fond (celle qui se répète), en aplatit les transformations, la range par couleur et
opacité, et l'éclaircit jusqu'au budget en retirant des MOTIFS entiers — un motif et ses copies de
raccord partagent leur position modulo la tuile, donc la tuile reste raccordée.
"""
import hashlib, json, math, os, re, sys
import xml.etree.ElementTree as ET
from svgelements import Arc, Close, CubicBezier, Line, Matrix, Move, Path, QuadraticBezier, Circle, Ellipse, Polygon, Polyline, SimpleLine

MAX_PATHS, MAX_PATH, MAX_TOTAL, MAX_OPACITY, MAX_TILE = 24, 4000, 24000, 0.12, 512
MIN_OPACITY = 0.06  # le murmure le plus bas qu'un client rend encore lisible (plancher du rendu Android)
SVG_NS = '{http://www.w3.org/2000/svg}'

# Les rôles : l'encre de la marque reste l'encre ; les teintes de Facettes suivent l'accent de la conversation.
ROLES = {
    '#3730A3': 'ink', '#C7D2FE': 'ink', 'currentColor': 'ink', '#312E81': 'ink', '#4338CA': 'ink',
    '#6366F1': 'accent', '#818CF8': 'accent',
    '#8B5CF6': 'accent-next', '#A78BFA': 'accent-next',
    '#0EA5E9': 'accent-prev', '#38BDF8': 'accent-prev',
}

# Ordre = ordre de la galerie : du plus dense au plus épuré.
WALLPAPERS = {
    'prisme':        {'palettes': {'light': ('#F7F6FB', '#3730A3', '#ECEBF6'), 'dark': ('#0E0D1B', '#C7D2FE', '#17162B')}},
    'alphabets':     {'palettes': {'light': ('#F8F6F1', '#3730A3', '#EEEBE3'), 'dark': ('#0E0D14', '#C7D2FE', '#18171F')}},
    'facettes':      {'palettes': {'light': ('#F2F1F9', '#3730A3', '#E6E5F3'), 'dark': ('#0C0B18', '#C7D2FE', '#161527')}},
    'bulles':        {'palettes': {'light': ('#F4F3FD', '#3730A3', '#E8E6F8'), 'dark': ('#0D0C19', '#C7D2FE', '#171629')}},
    'voix':          {'palettes': {'light': ('#F1F3FA', '#3730A3', '#E4E7F4'), 'dark': ('#090B16', '#C7D2FE', '#131627')}},
    'diffusion':     {'palettes': {'light': ('#F3F2FB', '#3730A3', '#E7E5F6'), 'dark': ('#0A0918', '#C7D2FE', '#15142A')}},
    'trame':         {'palettes': {'light': ('#F7F5EF', '#3730A3', '#ECE9E0'), 'dark': ('#0E0C10', '#C7D2FE', '#18161B')}, 'keep_dots': True},
    'constellation': {'palettes': {'light': ('#F1F0FA', '#3730A3', '#E4E2F5'), 'dark': ('#090817', '#C7D2FE', '#141327')}, 'layers': ('loin', 'pres'), 'first': 'loin'},
    'plume':         {'palettes': {'light': ('#F5F4F6', '#3730A3', '#EAE8EE'), 'dark': ('#0B0A15', '#C7D2FE', '#151422')}},
    'routes':        {'palettes': {'light': ('#F3F2F4', '#3730A3', '#E7E6EE'), 'dark': ('#090912', '#C7D2FE', '#14141F')},
                      'layers': ('pres', 'base'), 'transforms': {'base': 'translate(250 760) scale(.4545) translate(-330 -860)'}, 'widths': {'base': 2.2}},
    'aurore':        {'palettes': {'light': ('#F5F4FA', '#3730A3', '#E9E7F4'), 'dark': ('#08070F', '#C7D2FE', '#13121E')},
                      # Les rayons d'Aurore sont des dégradés : le contrat les porte en style « gradient », teinté par l'accent.
                      'gradient': {'angle': 180, 'stops': [{'role': 'base', 'at': 0}, {'role': 'soft', 'at': 1}],
                                   'blobs': [{'x': .2, 'y': 0, 'r': .7, 'role': 'accent', 'opacity': .16}, {'x': .55, 'y': .02, 'r': .65, 'role': 'accent-next', 'opacity': .13},
                                             {'x': .9, 'y': 0, 'r': .6, 'role': 'accent-prev', 'opacity': .11}]}},
}


def num(v):
    s = f'{v:.1f}'.rstrip('0').rstrip('.')
    if s in ('-0', ''):
        s = '0'
    return s.replace('0.', '.', 1) if s.startswith('0.') else s.replace('-0.', '-.', 1)


def join(values):
    out = ''
    for v in values:
        out += v if not out or v.startswith('-') else ' ' + v
    return out


def compact(path):
    """Un chemin absolu → commandes relatives au dixième, sans espace superflu. La position courante suit les
    deltas ARRONDIS, donc l'erreur ne s'accumule jamais le long du chemin."""
    out, cur, start = [], complex(0, 0), complex(0, 0)

    def rel(point):
        p = complex(*point)
        return num(p.real - cur.real), num(p.imag - cur.imag)

    def advance(delta):
        return cur + complex(float(delta[0]), float(delta[1]))

    for seg in path:
        if isinstance(seg, Close):
            out.append('z')
            cur = start
            continue
        delta = rel(seg.end)
        if isinstance(seg, Move):
            out.append(('m' if out else 'M') + join(delta))
            cur = start = advance(delta)
            continue
        if isinstance(seg, (Line, SimpleLine)):
            out.append('l' + join(delta))
        elif isinstance(seg, CubicBezier):
            out.append('c' + join(rel(seg.control1) + rel(seg.control2) + delta))
        elif isinstance(seg, QuadraticBezier):
            out.append('q' + join(rel(seg.control) + delta))
        elif isinstance(seg, Arc):
            rotation = math.degrees(seg.get_rotation()) % 180
            large = 1 if abs(seg.sweep) > math.pi else 0
            sweep = 1 if seg.sweep > 0 else 0
            out.append('a' + join((num(abs(seg.rx)), num(abs(seg.ry)), num(rotation))) + f' {large} {sweep} ' + join(delta))
        else:
            raise ValueError(f'segment inconnu : {type(seg).__name__}')
        cur = advance(delta)
    return ''.join(out)


def shapes(file, transform=None, widen=1.0):
    """Chaque forme du fichier, aplatie : (chemin absolu, remplissage ?, épaisseur, opacité, couleur, centre)."""
    root = ET.parse(file).getroot()
    found = []

    def walk(node, matrix, opacity, style):
        style = dict(style)
        for key in ('fill', 'stroke', 'stroke-width', 'color', 'fill-opacity', 'stroke-opacity', 'stroke-dasharray'):
            if key in node.attrib:
                style[key] = node.attrib[key]
        if 'transform' in node.attrib:
            matrix = Matrix(node.attrib['transform']) * matrix
        opacity *= float(node.attrib.get('opacity', 1))
        tag = node.tag.replace(SVG_NS, '')
        a = node.attrib
        geometry = None
        dot = False
        if tag == 'circle' and float(a['r']) * math.sqrt(abs(matrix.a * matrix.d - matrix.b * matrix.c)) <= 1.2 and style.get('fill', '#000000') != 'none':
            # Un point d'un pixel : un carré de même aire se lit pareil et coûte trois fois moins de caractères.
            side = float(a['r']) * 1.77
            geometry = Path(f"M{float(a['cx']) - side / 2} {float(a['cy']) - side / 2}h{side}v{side}h{-side}z")
            dot = True
        elif tag == 'path':
            geometry = Path(a['d'])
        elif tag == 'circle':
            geometry = Path(Circle(float(a['cx']), float(a['cy']), float(a['r'])))
        elif tag == 'ellipse':
            geometry = Path(Ellipse(float(a['cx']), float(a['cy']), float(a['rx']), float(a['ry'])))
        elif tag == 'line':
            geometry = Path(f"M{a['x1']} {a['y1']}L{a['x2']} {a['y2']}")
        elif tag in ('polyline', 'polygon'):
            geometry = Path(Polyline(a['points']) if tag == 'polyline' else Polygon(a['points']))
        if geometry is not None:
            geometry = Path(geometry) * matrix
            geometry.reify()
            color = style.get('color', '#000000')
            fill = style.get('fill', '#000000')
            stroke = style.get('stroke', 'none')
            scale = math.sqrt(abs(matrix.a * matrix.d - matrix.b * matrix.c))
            if fill != 'none' and tag != 'line':
                found.append((geometry, True, None, opacity * float(style.get('fill-opacity', 1)), color if fill == 'currentColor' else fill, dot))
            if stroke != 'none':
                found.append((geometry, False, float(style.get('stroke-width', 1)) * scale * widen, opacity * float(style.get('stroke-opacity', 1)), color if stroke == 'currentColor' else stroke, dot))
        for child in node:
            walk(child, matrix, opacity, style)

    walk(root, Matrix(transform) if transform else Matrix(), 1.0, {})
    return found, (float(root.attrib['width']), float(root.attrib['height']))


def build(name, folder, spec):
    if 'gradient' in spec:
        return gradient_design(name, spec)
    items = []
    size = None
    for layer in spec.get('layers', ('pres',)):
        found, layer_size = shapes(f'{folder}/{name}/clair/{layer}.svg', spec.get('transforms', {}).get(layer), spec.get('widths', {}).get(layer, 1.0))
        size = size or layer_size
        items += [(*shape, layer) for shape in found]
    w, h = size
    k = 0.5 if max(w, h) > MAX_TILE else 1.0  # rangée à demi-taille, rendue à l'échelle 2 : chiffres plus courts, même dessin
    painted = [it[3] for it in items if not it[4].startswith('url(')]
    lift = max(1.0, MIN_OPACITY / min(painted)) if painted else 1.0  # un dessin trop pâle se relève en bloc : la hiérarchie des tracés tient
    kept = []
    for geometry, fill, width, opacity, color, dot, layer in items:
        x0, y0, x1, y1 = geometry.bbox()
        if x1 < 0 or y1 < 0 or x0 > w or y0 > h:
            continue  # une copie de raccord entièrement hors de la tuile
        if color.startswith('url('):
            continue  # un halo en dégradé : le contrat ne peint que des aplats
        role = ROLES.get(color.upper() if color.startswith('#') else color)
        if role is None:
            raise ValueError(f'{name} : couleur sans rôle {color}')
        cx, cy = ((x0 + x1) / 2) % w, ((y0 + y1) / 2) % h
        # L'ordre de sacrifice : la couche lointaine d'abord, les motifs ensuite au hasard, la trame jamais.
        tier = 0 if layer == spec.get('first') else 2 if dot and spec.get('keep_dots') else 1
        motif = (tier, round(cx / 4), round(cy / 4))
        op = max(MIN_OPACITY, round(min(opacity * lift, MAX_OPACITY) / 0.005) * 0.005)
        wid = None if fill else max(0.3, round(width * k / 0.1) * 0.1)
        kept.append({'d': compact(halved(geometry, k)), 'role': role, 'opacity': round(op, 3), 'width': wid, 'motif': motif})
    return pack(name, kept, (w * k, h * k), 1 / k, spec)


def palettes_of(spec):
    palette = lambda p: {'base': p[0], 'ink': p[1], 'soft': p[2]}
    return {'light': palette(spec['palettes']['light']), 'dark': palette(spec['palettes']['dark'])}


def gradient_design(name, spec):
    sys.stderr.write(f'{name:14} dégradé\n')
    return {'key': f'signature-{name}', 'style': 'gradient', 'palettes': palettes_of(spec), 'gradient': spec['gradient'], 'fit': 'fill'}


def halved(geometry, k):
    scaled = Path(geometry) * Matrix(f'scale({k})')
    scaled.reify()
    return scaled


def rank(motif):
    return hashlib.sha256(repr(motif).encode()).hexdigest()


def pack(name, kept, size, scale, spec):
    motifs = sorted({item['motif'] for item in kept if item['motif'][0] < 2}, key=lambda m: (m[0], rank(m)))
    for drop in range(len(motifs) + 1):
        gone = set(motifs[:drop])
        groups = {}
        for item in kept:
            if item['motif'] in gone:
                continue
            groups.setdefault((item['role'], item['opacity'], item['width']), []).append(item['d'])
        paths = []
        for (role, opacity, width), ds in sorted(groups.items(), key=lambda kv: (kv[0][0], kv[0][1], kv[0][2] or 0)):
            chunk = ''
            for d in ds:
                if chunk and len(chunk) + len(d) > MAX_PATH:
                    paths.append((chunk, role, opacity, width)); chunk = ''
                chunk += d
            if chunk:
                paths.append((chunk, role, opacity, width))
        total = sum(len(p[0]) for p in paths)
        if len(paths) <= MAX_PATHS and total <= MAX_TOTAL:
            break
    tile_paths = []
    for d, role, opacity, width in paths:
        stroke = {'d': d, 'role': role, 'opacity': opacity}
        if width is not None:
            stroke['width'] = round(width, 1)
        tile_paths.append(stroke)
    design = {
        'key': f'signature-{name}',
        'style': 'pattern',
        'palettes': palettes_of(spec),
        'tile': {'width': round(size[0], 1), 'height': round(size[1], 1), 'scale': scale, 'rotation': 0, 'paths': tile_paths},
        'fit': 'fill',
    }
    sys.stderr.write(f'{name:14} {len(motifs) - drop:4}/{len(motifs)} motifs  {len(tile_paths):2} chemins  {sum(len(p["d"]) for p in tile_paths):6} car.\n')
    return design


if __name__ == '__main__':
    # Un fichier par fond : le fil ne charge que celui de son type (#24363).
    folder, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    for name, spec in WALLPAPERS.items():
        design = build(name, folder, spec)
        with open(os.path.join(out, design['key'] + '.json'), 'w') as f:
            f.write(json.dumps(design, indent=2, ensure_ascii=False) + '\n')
