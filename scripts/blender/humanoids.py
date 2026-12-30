"""
Gerador Blender (bpy 4.2) dos personagens humanoides do Caramelo Run:
12 motoboys + 3 surfistas, com rig padrão Mixamo, textura pintada em atlas e animação.

Uso:  python3 scripts/blender/humanoids.py [ids...] [--thumbs]
Convenção Blender: Z = cima, personagem olha para -Y, lado esquerdo = +X
(no glTF exportado: Y = cima, olha para +Z — igual aos FBX Mixamo).
"""
import bpy, bmesh, math, os, sys, random
from mathutils import Vector, Matrix
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT_MOTO = os.path.join(ROOT, 'public/assets/motoboys')
OUT_NPC = os.path.join(ROOT, 'public/models/npc')
OUT_THUMB = os.path.join(ROOT, 'public/assets/thumbs/motoboys')
S = 1024
INK = (28, 18, 16)

# regiões do atlas em pixels (x0, y0, x1, y1)
REG = {
    'torso': (0, 0, 512, 384), 'head': (512, 0, 1024, 256), 'shoe': (512, 256, 768, 384),
    'skin': (768, 256, 1024, 384), 'arm': (0, 384, 256, 640), 'leg': (256, 384, 512, 640),
    'hair': (512, 384, 768, 512), 'helmet': (0, 640, 512, 896), 'aux': (512, 512, 768, 768),
    'board': (768, 384, 1024, 896),
}

def font(px):
    for p in ('C:/Windows/Fonts/arialbd.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
              '/tmp/pylib/bpy/4.2/datafiles/fonts/Inter.woff2'):
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, px)
            except Exception:
                pass
    return ImageFont.load_default(size=px)

def hexc(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))

def mul(c, f):
    return tuple(max(0, min(255, int(v * f))) for v in c)

# ---------------------------------------------------------------- geometria
class Builder:
    def __init__(self):
        self.v, self.f, self.uv, self.w = [], [], [], []
        self.swatches = {}

    def add(self, verts, weights, faces, uvs):
        base = len(self.v)
        self.v += [Vector(p) for p in verts]
        self.w += weights
        for fc, fuv in zip(faces, uvs):
            self.f.append([base + i for i in fc])
            self.uv.append(fuv)

    def swatch(self, color):
        """célula de cor lisa (com leve brilho pintado) na faixa inferior do atlas"""
        if color not in self.swatches:
            self.swatches[color] = len(self.swatches)
        i = self.swatches[color]
        x, y = (i % 16) * 64, 896 + (i // 16) * 64
        return (x + 8, y + 8, x + 56, y + 56)

    def loft(self, rings, region, seg=16, cap0=True, cap1=True, vr=(0.0, 1.0)):
        """rings: [(centro, eixoA*raio, eixoB*raio, pesos)]. u=0.5 fica no eixo B (frente)."""
        if isinstance(region, str):
            region = REG[region]
        elif isinstance(region, tuple) and len(region) == 3:
            region = self.swatch(region)
        x0, y0, x1, y1 = region
        verts, ws = [], []
        for c, a, b, w in rings:
            for i in range(seg):
                t = i / seg * math.tau + math.pi  # u=0 atrás
                verts.append(Vector(c) + Vector(a) * math.sin(t) + Vector(b) * math.cos(t))
                ws.append(w)
        n = len(rings)

        def UV(i, k):
            u = i / seg
            v = vr[0] + (vr[1] - vr[0]) * k / max(1, n - 1)
            return ((x0 + u * (x1 - x0)) / S, 1 - (y0 + v * (y1 - y0)) / S)
        faces, uvs = [], []
        for k in range(n - 1):
            for i in range(seg):
                j = (i + 1) % seg
                faces.append([k * seg + i, k * seg + j, (k + 1) * seg + j, (k + 1) * seg + i])
                uvs.append([UV(i, k), UV(i + 1, k), UV(i + 1, k + 1), UV(i, k + 1)])
        for k, do in ((0, cap0), (n - 1, cap1)):
            if not do:
                continue
            idx = [k * seg + i for i in range(seg)]
            faces.append(idx if k else idx[::-1])
            uvs.append([UV(0.5 * seg, k)] * seg)
        self.add(verts, ws, faces, uvs)

    def ellipsoid(self, c, r, region, w, seg=20, rings=12, keep=None, vr=(0, 1), rot=None):
        c = Vector(c)
        if isinstance(region, str):
            region = REG[region]
        elif isinstance(region, tuple) and len(region) == 3:
            region = self.swatch(region)
        x0, y0, x1, y1 = region
        verts = []
        for k in range(rings + 1):
            phi = math.pi * k / rings
            for i in range(seg + 1):
                t = i / seg * math.tau + math.pi
                d = Vector((r[0] * math.sin(phi) * math.sin(t), -r[1] * math.sin(phi) * math.cos(t),
                            r[2] * math.cos(phi)))
                if rot:
                    d = rot @ d
                verts.append(c + d)

        def UV(i, k):
            return ((x0 + i / seg * (x1 - x0)) / S,
                    1 - (y0 + (vr[0] + (vr[1] - vr[0]) * k / rings) * (y1 - y0)) / S)
        faces, uvs = [], []
        for k in range(rings):
            for i in range(seg):
                if keep and not keep((i + 0.5) / seg, (k + 0.5) / rings):
                    continue
                a = k * (seg + 1) + i
                faces.append([a, a + seg + 1, a + seg + 2, a + 1])
                uvs.append([UV(i, k), UV(i, k + 1), UV(i + 1, k + 1), UV(i + 1, k)])
        self.add(verts, [w] * len(verts), faces, uvs)

    def tube(self, pts, radii, color, w, seg=8):
        rings = []
        for i, p in enumerate(pts):
            d = Vector(pts[min(i + 1, len(pts) - 1)]) - Vector(pts[max(i - 1, 0)])
            d.normalize()
            a = d.orthogonal().normalized()
            b = d.cross(a)
            wi = w[i] if isinstance(w, list) else w
            rings.append((p, a * radii[i], b * radii[i], wi))
        self.loft(rings, color, seg)

    def box(self, c, size, color, w, rot=None):
        region = REG[color] if isinstance(color, str) else self.swatch(color)
        x0, y0, x1, y1 = region
        hx, hy, hz = (s / 2 for s in size)
        P = [Vector((sx * hx, sy * hy, sz * hz)) for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]
        if rot:
            P = [rot @ p for p in P]
        P = [p + Vector(c) for p in P]
        faces = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]
        uv = [((x0) / S, 1 - y0 / S), (x1 / S, 1 - y0 / S), (x1 / S, 1 - y1 / S), (x0 / S, 1 - y1 / S)]
        self.add(P, [w] * 8, faces, [uv] * 6)

# ---------------------------------------------------------------- esqueleto
def skeleton(female, cat):
    B = {}
    def bone(n, parent, head, tail):
        B[n] = (parent, Vector(head), Vector(tail))
    bone('Hips', None, (0, 0, 0.95), (0, 0, 1.05))
    bone('Spine', 'Hips', (0, 0, 1.05), (0, 0, 1.17))
    bone('Spine1', 'Spine', (0, 0, 1.17), (0, 0, 1.29))
    bone('Spine2', 'Spine1', (0, 0, 1.29), (0, 0, 1.45))
    bone('Neck', 'Spine2', (0, 0, 1.45), (0, 0, 1.53))
    bone('Head', 'Neck', (0, 0, 1.53), (0, 0, 1.78))
    bone('HeadTop_End', 'Head', (0, 0, 1.78), (0, 0, 1.86))
    sw = 0.155 if female else 0.175
    for side, s in (('Left', 1), ('Right', -1)):
        def X(x, y=0, z=1.41):
            return (s * x, y, z)
        bone(side + 'Shoulder', 'Spine2', X(0.035), X(sw))
        bone(side + 'Arm', side + 'Shoulder', X(sw), X(sw + 0.28, 0.008))
        bone(side + 'ForeArm', side + 'Arm', X(sw + 0.28, 0.008), X(sw + 0.54))
        bone(side + 'Hand', side + 'ForeArm', X(sw + 0.54), X(sw + 0.62))
        h = sw + 0.625
        for fn, fy, fx in (('Index', -0.028, 0), ('Middle', -0.008, 0.008), ('Ring', 0.012, 0), ('Pinky', 0.031, -0.012)):
            prev = side + 'Hand'
            for seg in range(3):
                x = h + fx + seg * 0.028
                n = f'{side}Hand{fn}{seg + 1}'
                bone(n, prev, X(x, fy), X(x + 0.028, fy))
                prev = n
        prev = side + 'Hand'
        for seg in range(3):
            n = f'{side}HandThumb{seg + 1}'
            bone(n, prev, X(sw + 0.565 + seg * 0.025, -0.035 - seg * 0.016, 1.40),
                 X(sw + 0.59 + seg * 0.025, -0.051 - seg * 0.016, 1.40))
            prev = n
        hx = 0.10
        bone(side + 'UpLeg', 'Hips', (s * hx, 0, 0.93), (s * hx, -0.008, 0.52))
        bone(side + 'Leg', side + 'UpLeg', (s * hx, -0.008, 0.52), (s * hx, 0.015, 0.10))
        bone(side + 'Foot', side + 'Leg', (s * hx, 0.015, 0.10), (s * hx, -0.10, 0.035))
        bone(side + 'ToeBase', side + 'Foot', (s * hx, -0.10, 0.035), (s * hx, -0.17, 0.035))
    out = {'mixamorig' + k: ('mixamorig' + p if p else None, h, t) for k, (p, h, t) in B.items()}
    if cat:
        pts = [(0, 0.11, 0.93), (0, 0.24, 0.88), (0.04, 0.34, 0.83), (0.09, 0.40, 0.90), (0.11, 0.42, 1.02)]
        prev = 'mixamorigHips'
        for i in range(4):
            out[f'TripoTail{i}'] = (prev, Vector(pts[i]), Vector(pts[i + 1]))
            prev = f'TripoTail{i}'
    return out, sw

# ---------------------------------------------------------------- pintura
def stroke(d, pts, fill, width):
    d.line(pts, fill=fill, width=width, joint='curve')

def fabric(d, rect, base, seed=1):
    """base + sombreado lateral + dobras de pano pintadas à mão"""
    x0, y0, x1, y1 = rect
    w = x1 - x0
    d.rectangle(rect, fill=base)
    for x in range(x0, x1):
        u = (x - x0) / w
        edge = abs(u - 0.5) * 2
        if edge > 0.55:
            d.line([(x, y0), (x, y1)], fill=mul(base, 1 - (edge - 0.55) * 0.45))
    rnd = random.Random(seed)
    for _ in range(16):
        x, y = rnd.randint(x0 + 6, x1 - 40), rnd.randint(y0 + 10, y1 - 20)
        l = rnd.randint(14, 36)
        stroke(d, [(x, y), (x + l * 0.5, y + rnd.randint(2, 7)), (x + l, y + rnd.randint(-2, 9))],
               mul(base, 0.72), 3)
        stroke(d, [(x + 3, y - 4), (x + l * 0.5, y - 2)], mul(base, 1.18), 2)

def eyes(d, cx, cy, iris, female=False, angry=False, scale=1.0):
    for s in (-1, 1):
        x = cx + s * 26 * scale
        d.ellipse([x - 13 * scale, cy - 11 * scale, x + 13 * scale, cy + 11 * scale], fill=(255, 255, 255), outline=INK, width=3)
        d.ellipse([x - 7 * scale, cy - 8 * scale, x + 7 * scale, cy + 8 * scale], fill=iris)
        d.ellipse([x - 4 * scale, cy - 5 * scale, x + 4 * scale, cy + 5 * scale], fill=INK)
        d.ellipse([x - 4 * scale, cy - 6 * scale, x, cy - 2 * scale], fill=(255, 255, 255))
        tilt = 7 if angry else -2
        stroke(d, [(x - 15 * scale, cy - 19 * scale - (tilt if s < 0 else 0)),
                   (x + 15 * scale, cy - 19 * scale - (tilt if s > 0 else 0))], INK, int(6 * scale))
        if female:
            for k in (0, 1):
                stroke(d, [(x + s * 11, cy - 6 + k * 4), (x + s * 20, cy - 13 + k * 5)], INK, 3)

def paint(spec, path):
    img = Image.new('RGB', (S, S), (80, 80, 80))
    d = ImageDraw.Draw(img)
    skin = hexc(spec['skin'])
    top, top2 = hexc(spec['top']), hexc(spec.get('top2', spec['top']))
    pants = hexc(spec['pants'])
    shoe = hexc(spec.get('shoe', '#222222'))
    hair = hexc(spec.get('hair', '#241712'))
    pattern = spec.get('pattern')
    rnd = random.Random(7)

    def motif(rect, n):
        x0, y0, x1, y1 = rect
        for _ in range(n):
            x, y = rnd.randint(x0 + 12, x1 - 24), rnd.randint(y0 + 12, y1 - 24)
            if pattern == 'hearts':
                c = hexc('#e8246f')
                d.ellipse([x, y, x + 9, y + 9], fill=c)
                d.ellipse([x + 7, y, x + 16, y + 9], fill=c)
                d.polygon([(x, y + 6), (x + 16, y + 6), (x + 8, y + 17)], fill=c)
            elif pattern == 'stars':
                pts = []
                for k in range(10):
                    r = 11 if k % 2 == 0 else 5
                    a = -math.pi / 2 + k * math.pi / 5
                    pts.append((x + 8 + r * math.cos(a), y + 8 + r * math.sin(a)))
                d.polygon(pts, fill=hexc('#ffe45c'), outline=INK)
            elif pattern == 'clouds':
                for ox, oy, r in ((0, 4, 7), (9, 0, 9), (19, 5, 7)):
                    d.ellipse([x + ox - r, y + oy - r, x + ox + r, y + oy + r], fill=(255, 255, 255))
            elif pattern == 'flowers':
                for k in range(5):
                    a = k * math.tau / 5
                    d.ellipse([x + 8 * math.cos(a) - 6, y + 8 * math.sin(a) - 6, x + 8 * math.cos(a) + 6,
                               y + 8 * math.sin(a) + 6], fill=(255, 255, 255))
                d.ellipse([x - 4, y - 4, x + 4, y + 4], fill=hexc('#ffb000'))

    # torso
    R = REG['torso']
    x0, y0, x1, y1 = R
    fabric(d, R, top, 2)
    cx = 256
    bare = spec.get('bare')
    if bare:
        d.rectangle(R, fill=skin)
        for s in (-1, 1):
            d.arc([cx + s * 36 - 36, 80, cx + s * 36 + 36, 140], 25, 155, fill=mul(skin, 0.68), width=5)
        stroke(d, [(cx, 140), (cx, 255)], mul(skin, 0.72), 4)
        for k in range(3):
            for s in (-1, 1):
                d.arc([cx + s * 17 - 15, 158 + k * 32, cx + s * 17 + 15, 188 + k * 32], 20, 160, fill=mul(skin, 0.7), width=4)
        d.rectangle([0, 300, 512, 384], fill=pants)
    else:
        if pattern:
            motif(R, 46)
        if spec.get('diag'):
            d.polygon([(0, 180), (256, 270), (512, 180), (512, 384), (0, 384)], fill=top2)
            stroke(d, [(0, 178), (256, 268), (512, 178)], INK, 7)
        if spec.get('panels'):
            d.polygon([(0, 60), (150, 40), (200, 384), (0, 384)], fill=top2)
            d.polygon([(512, 60), (362, 40), (312, 384), (512, 384)], fill=top2)
        collar = spec.get('collar', 'zip')
        if collar == 'zip':
            stroke(d, [(cx, 6), (cx, 350)], INK, 8)
            stroke(d, [(cx, 12), (cx, 346)], (190, 190, 200), 2)
            d.rectangle([cx - 6, 70, cx + 6, 96], fill=(215, 215, 220), outline=INK, width=2)
        elif collar == 'hoodie':
            d.arc([cx - 60, -30, cx + 60, 70], 10, 170, fill=INK, width=8)
            for s in (-1, 1):
                stroke(d, [(cx + s * 18, 62), (cx + s * 24, 150)], spec.get('cord') and hexc(spec['cord']) or mul(top, 0.45), 8)
            d.polygon([(cx - 90, 240), (cx + 90, 240), (cx + 120, 320), (cx - 120, 320)], outline=mul(top, 0.55), width=7)
        elif collar == 'pajama':
            d.polygon([(cx - 56, 0), (cx, 74), (cx - 80, 46)], fill=top2, outline=INK, width=4)
            d.polygon([(cx + 56, 0), (cx, 74), (cx + 80, 46)], fill=top2, outline=INK, width=4)
            for k in range(5):
                d.ellipse([cx - 9, 92 + k * 50, cx + 9, 110 + k * 50], fill=top2, outline=INK, width=3)
            d.rectangle([cx + 40, 160, cx + 104, 220], outline=INK, width=4)
        elif collar == 'tank':
            d.ellipse([cx - 58, -55, cx + 58, 62], fill=skin, outline=top2, width=10)
            for s in (-1, 1):
                d.ellipse([cx + s * 128 - 40, -60, cx + s * 128 + 40, 120], fill=skin, outline=top2, width=9)
        elif collar == 'jersey':
            d.polygon([(cx - 48, 0), (cx, 58), (cx + 48, 0)], fill=skin, outline=top2, width=9)
        if spec.get('reflect'):
            for yy in (188,):
                d.rectangle([0, yy, 120, yy + 14], fill=(225, 232, 240))
                d.rectangle([392, yy, 512, yy + 14], fill=(225, 232, 240))
        stroke(d, [(0, 342), (512, 342)], mul(top, 0.6), 9)
        d.rectangle([0, 352, 512, 384], fill=pants)
    if spec.get('logo'):
        f = font(spec.get('logo_px', 22))
        d.text((cx + spec.get('logo_dx', 48), spec.get('logo_y', 128)), spec['logo'], font=f, anchor='mm',
               fill=hexc(spec.get('logo_c', '#ffffff')), stroke_width=3, stroke_fill=INK)
        d.text((0, 120), spec['logo'], font=font(44), anchor='mm', fill=hexc(spec.get('logo_c', '#ffffff')))
        d.text((512, 120), spec['logo'], font=font(44), anchor='mm', fill=hexc(spec.get('logo_c', '#ffffff')))
    if spec.get('skull'):
        x, y = cx + 62, 122
        d.ellipse([x - 20, y - 20, x + 20, y + 14], fill=(240, 240, 232))
        d.rectangle([x - 10, y + 8, x + 10, y + 24], fill=(240, 240, 232))
        for s in (-1, 1):
            d.ellipse([x + s * 8 - 6, y - 6, x + s * 8 + 6, y + 6], fill=INK)

    # braços (topo = ombro, base = punho)
    R = REG['arm']
    x0, y0, x1, y1 = R
    sleeve = spec.get('sleeve', 1.0)
    fabric(d, R, hexc(spec.get('sleeve_c', spec['top'])), 3)
    if pattern and not bare:
        motif(R, 18)
    if spec.get('reflect'):
        d.rectangle([x0, y0 + 150, x1, y0 + 166], fill=(225, 232, 240))
        stroke(d, [(x0, y0 + 148), (x1, y0 + 148)], INK, 3)
    if sleeve < 1:
        cut = y0 + int(sleeve * 256)
        d.rectangle([x0, cut, x1, y1], fill=skin)
        if sleeve > 0:
            stroke(d, [(x0, cut), (x1, cut)], top2, 10)
        stroke(d, [(x0 + 118, y0 + 148), (x0 + 138, y0 + 150)], mul(skin, 0.75), 4)
        if spec.get('tattoo'):
            stroke(d, [(x0 + 110, y0 + 180), (x0 + 130, y0 + 195), (x0 + 118, y0 + 212), (x0 + 140, y0 + 225)], (40, 70, 90), 5)
    else:
        d.rectangle([x0, y1 - 22, x1, y1], fill=top2)
        stroke(d, [(x0, y1 - 22), (x1, y1 - 22)], INK, 4)

    # pernas (topo = quadril, base = tornozelo)
    R = REG['leg']
    x0, y0, x1, y1 = R
    fabric(d, R, pants, 4)
    pl = spec.get('pantlen', 1.0)
    if pattern and spec.get('collar') == 'pajama':
        motif(R, 22)
    if spec.get('jeans'):
        for x in (x0 + 64, x0 + 192):
            for y in range(y0 + 8, y1, 14):
                d.line([(x, y), (x, y + 7)], fill=(210, 170, 90), width=2)
        d.ellipse([x0 + 90, y0 + 110, x0 + 166, y0 + 150], outline=mul(pants, 1.3), width=4)
    if spec.get('stripe'):
        for x in (x0 + 62, x0 + 190):
            d.rectangle([x - 7, y0, x + 7, y1], fill=hexc(spec['stripe']))
    if pl < 1:
        cut = y0 + int(pl * 256)
        d.rectangle([x0, cut, x1, y1], fill=skin)
        stroke(d, [(x0, cut), (x1, cut)], INK, 7)
        d.arc([x0 + 100, y0 + 112, x0 + 156, y0 + 142], 20, 160, fill=mul(skin, 0.7), width=4)
        if spec.get('boardshort'):
            d.rectangle([x0, cut - 30, x1, cut - 16], fill=hexc(spec['boardshort']))

    # cabeça
    R = REG['head']
    x0, y0, x1, y1 = R
    d.rectangle(R, fill=skin)
    cx, cy = 768, 136
    if spec.get('cat'):
        dark = hexc('#b45309')
        for k in range(-2, 3):
            stroke(d, [(cx + k * 22, 18), (cx + k * 15, 74)], dark, 9)
        for s in (-1, 1):
            for k in range(3):
                stroke(d, [(cx + s * 140, 110 + k * 24), (cx + s * 70, 126 + k * 14)], dark, 8)
        d.ellipse([cx - 52, cy + 6, cx + 52, cy + 92], fill=hexc('#fff4dc'))
        eyes(d, cx, cy - 8, hexc('#7a3d0a'), angry=True, scale=1.25)
        d.polygon([(cx - 11, cy + 24), (cx + 11, cy + 24), (cx, cy + 36)], fill=hexc('#e2757a'), outline=INK)
        stroke(d, [(cx, cy + 36), (cx, cy + 46), (cx - 16, cy + 56)], INK, 4)
        stroke(d, [(cx, cy + 46), (cx + 16, cy + 56)], INK, 4)
        for s in (-1, 1):
            for k in range(3):
                stroke(d, [(cx + s * 30, cy + 38 + k * 9), (cx + s * 92, cy + 28 + k * 17)], (255, 255, 255), 2)
    else:
        fem = spec.get('female', False)
        if spec.get('alien'):
            for s in (-1, 1):
                d.ellipse([cx + s * 30 - 24, cy - 18, cx + s * 30 + 24, cy + 16], fill=INK)
            stroke(d, [(cx - 14, cy + 52), (cx, cy + 48), (cx + 14, cy + 52)], INK, 4)
        else:
            eyes(d, cx, cy - 4, hexc(spec.get('iris', '#5a3418')), female=fem)
            stroke(d, [(cx - 4, cy + 8), (cx - 7, cy + 26), (cx + 3, cy + 28)], mul(skin, 0.68), 4)
            if fem:
                d.chord([cx - 19, cy + 30, cx + 19, cy + 58], 0, 180, fill=hexc('#d6336c'), outline=INK, width=3)
                for s in (-1, 1):
                    d.ellipse([cx + s * 46 - 14, cy + 14, cx + s * 46 + 14, cy + 30], fill=tuple((a + b) // 2 for a, b in zip(skin, (240, 100, 110))))
            else:
                d.chord([cx - 24, cy + 28, cx + 24, cy + 54], 0, 180, fill=(255, 255, 255), outline=INK, width=4)
        if spec.get('beard'):
            for _ in range(700):
                a, b = rnd.uniform(-54, 54), rnd.uniform(46, 90)
                d.point((cx + a, cy + b), fill=hair)
            d.ellipse([cx - 16, cy + 56, cx + 16, cy + 80], fill=hair)
            stroke(d, [(cx - 26, cy + 30), (cx, cy + 25), (cx + 26, cy + 30)], hair, 6)

    # pele, cabelo, calçado
    d.rectangle(REG['skin'], fill=skin)
    x0, y0, x1, y1 = REG['hair']
    d.rectangle(REG['hair'], fill=hair)
    for i in range(60):
        x = x0 + rnd.randint(0, 250)
        stroke(d, [(x, y0 + rnd.randint(0, 40)), (x + rnd.randint(-14, 14), y0 + rnd.randint(70, 126))],
               mul(hair, 1.6 if i % 3 == 0 else 0.7), 3)
    x0, y0, x1, y1 = REG['shoe']
    d.rectangle(REG['shoe'], fill=shoe)
    d.rectangle([x0, y0 + 88, x1, y1], fill=hexc(spec.get('sole', '#f2f2ee')))
    stroke(d, [(x0, y0 + 88), (x1, y0 + 88)], INK, 5)
    for k in range(4):
        stroke(d, [(x0 + 104, y0 + 26 + k * 12), (x0 + 152, y0 + 34 + k * 12)], hexc(spec.get('lace', '#ffffff')), 4)

    # capacete (u=0.5 frente, v: topo->base)
    x0, y0, x1, y1 = REG['helmet']
    hc, hc2 = hexc(spec.get('helmet_c', '#dd1111')), hexc(spec.get('helmet_c2', '#111111'))
    d.rectangle(REG['helmet'], fill=hc)
    d.polygon([(x0 + 150, y0), (x0 + 210, y0), (x0 + 150, y0 + 100), (x0 + 90, y0 + 100)], fill=hc2)
    d.polygon([(x1 - 150, y0), (x1 - 210, y0), (x1 - 150, y0 + 100), (x1 - 90, y0 + 100)], fill=hc2)
    d.rectangle([x0, y0 + 200, x1, y1], fill=hc2)
    stroke(d, [(x0 + 40, y0 + 40), (x0 + 110, y0 + 18), (x0 + 180, y0 + 30)], mul(hc, 1.5), 9)
    mode = spec.get('helmet')
    if mode == 'full':
        vis = [x0 + 150, y0 + 82, x0 + 362, y0 + 172]
        if spec.get('visor_eyes'):
            d.rounded_rectangle(vis, 36, fill=skin, outline=INK, width=10)
            eyes(d, x0 + 256, y0 + 132, hexc(spec.get('iris', '#5a3418')), female=spec.get('female', False), scale=1.15)
        else:
            d.rounded_rectangle(vis, 36, fill=hexc(spec.get('visor', '#161c2c')), outline=INK, width=10)
            stroke(d, [(x0 + 176, y0 + 130), (x0 + 224, y0 + 94)], (200, 225, 255), 12)
            stroke(d, [(x0 + 202, y0 + 140), (x0 + 250, y0 + 98)], (120, 160, 220), 6)
        d.rounded_rectangle([x0 + 210, y0 + 190, x0 + 302, y0 + 214], 8, fill=(30, 30, 34), outline=INK, width=3)
    if spec.get('skullmask'):
        cxh = x0 + 256
        d.ellipse([cxh - 40, y0 + 6, cxh + 40, y0 + 70], fill=(238, 236, 226), outline=INK, width=4)
        for s in (-1, 1):
            d.ellipse([cxh + s * 17 - 12, y0 + 30, cxh + s * 17 + 12, y0 + 54], fill=INK)
        d.rectangle([cxh - 70, y0 + 184, cxh + 70, y0 + 232], fill=(238, 236, 226), outline=INK, width=4)
        for k in range(1, 8):
            d.line([(cxh - 70 + k * 17, y0 + 184), (cxh - 70 + k * 17, y0 + 232)], fill=INK, width=4)
    if spec.get('helmet_label'):
        d.text((x0 + 256, y0 + 58), spec['helmet_label'], font=font(30), anchor='mm', fill=(255, 255, 255),
               stroke_width=3, stroke_fill=INK)
    if pattern == 'hearts' and mode:
        motif((x0, y0, x0 + 140, y0 + 160), 6)
        motif((x1 - 140, y0, x1, y0 + 160), 6)

    # prancha
    x0, y0, x1, y1 = REG['board']
    bc = hexc(spec.get('board', '#f8f1dc'))
    d.rectangle(REG['board'], fill=bc)
    d.polygon([(x0, y0 + 190), (x1, y0 + 130), (x1, y0 + 250), (x0, y0 + 310)], fill=hexc(spec.get('board2', '#e0542f')))
    for u in (0.0, 0.5, 1.0):
        stroke(d, [(x0 + u * 255, y0), (x0 + u * 255, y1)], hexc('#8a5a2b'), 6)
    d.ellipse([x0 + 96, y0 + 330, x0 + 160, y0 + 394], fill=hexc('#1798a6'), outline=INK, width=5)
    return img, d

# ---------------------------------------------------------------- corpo
def W(**kw):
    return {('mixamorig' + k if not k.startswith('Tripo') else k): v for k, v in kw.items()}

def build_body(b, spec, sw):
    fem = spec.get('female', False)
    loose = spec.get('loose', 1.0)
    cat = spec.get('cat', False)
    bare = spec.get('bare', False)
    # torso: (z, rx, ry, dy, pesos)
    if fem:
        prof = [(0.875, .13, .09, 0, W(Hips=1)), (0.93, .165, .112, .006, W(Hips=1)), (1.0, .148, .102, .003, W(Hips=.6, Spine=.4)),
                (1.08, .112, .086, 0, W(Spine=1)), (1.18, .128, .095, -.004, W(Spine1=1)), (1.28, .147, .118, -.016, W(Spine1=.3, Spine2=.7)),
                (1.35, .158, .102, -.004, W(Spine2=1)), (1.42, .140, .082, 0, W(Spine2=1)), (1.465, .062, .056, 0, W(Spine2=.6, Neck=.4))]
    else:
        prof = [(0.875, .125, .09, 0, W(Hips=1)), (0.93, .155, .108, 0, W(Hips=1)), (1.0, .14, .102, 0, W(Hips=.6, Spine=.4)),
                (1.08, .132, .095, 0, W(Spine=1)), (1.18, .15, .108, -.003, W(Spine1=1)), (1.28, .178, .122, -.01, W(Spine1=.3, Spine2=.7)),
                (1.35, .196, .118, -.006, W(Spine2=1)), (1.425, .17, .095, 0, W(Spine2=1)), (1.47, .07, .062, 0, W(Spine2=.6, Neck=.4))]
    k = 1.0 if bare else loose
    rings = [((0, dy, z), (rx * k, 0, 0), (0, -ry * k, 0), w) for z, rx, ry, dy, w in prof]
    rings = rings[::-1]  # v=0 no pescoço
    b.loft(rings, 'torso', 24)
    # pescoço
    b.loft([((0, 0, z), (r, 0, 0), (0, -r, 0), w) for z, r, w in
            ((1.55, .048, W(Head=.6, Neck=.4)), (1.50, .047, W(Neck=1)), (1.44, .055, W(Spine2=.5, Neck=.5)))],
           'skin', 14)
    loose_leg = 1.0 + (loose - 1.0) * 1.2
    sleeve = spec.get('sleeve', 1.0)
    for side, s in (('Left', 1), ('Right', -1)):
        P = 'mixamorig' + side
        # braço: ombro -> punho
        thick = (0.86 if fem else 1.0) * (0.9 if cat else 1.0)
        arm = [(sw - 0.05, .044, {'mixamorigSpine2': .6, P + 'Arm': .4}), (sw, .058, {P + 'Arm': .8, 'mixamorigSpine2': .2}),
               (sw + .08, .054, {P + 'Arm': 1}), (sw + .18, .046, {P + 'Arm': 1}), (sw + .26, .041, {P + 'Arm': .8, P + 'ForeArm': .2}),
               (sw + .30, .042, {P + 'Arm': .25, P + 'ForeArm': .75}), (sw + .37, .045, {P + 'ForeArm': 1}),
               (sw + .48, .033, {P + 'ForeArm': 1}), (sw + .545, .029, {P + 'ForeArm': .4, P + 'Hand': .6})]
        rings = []
        for i, (x, r, w) in enumerate(arm):
            clothed = sleeve >= (i / (len(arm) - 1))
            rr = r * thick * (loose * 1.08 if clothed and sleeve > 0 and not bare else 1.0)
            if clothed and sleeve >= 1 and i == len(arm) - 1:
                rr = r * thick * 1.15
            rings.append(((s * x, 0, 1.41), (0, 0, s * rr), (0, -rr, 0), w))
        b.loft(rings, 'arm', 14)
        # mão
        hx = sw + 0.585
        glove = hexc(spec['glove']) if spec.get('glove') else 'skin'
        if cat:
            glove = hexc('#f59e0b')
        b.ellipsoid((s * hx, 0, 1.41), (.048, .045, .022), glove, {P + 'Hand': 1}, 14, 8)
        h = sw + 0.625
        for fn, fy, fx in (('Index', -0.028, 0), ('Middle', -0.008, 0.008), ('Ring', 0.012, 0), ('Pinky', 0.031, -0.012)):
            pts = [(s * (h + fx + i * 0.028), fy, 1.41) for i in range(4)]
            pts[0] = (s * (h + fx - 0.012), fy, 1.41)
            ws = [{P + 'Hand': .5, f'{P}Hand{fn}1': .5}, {f'{P}Hand{fn}2': 1}, {f'{P}Hand{fn}3': 1}, {f'{P}Hand{fn}3': 1}]
            b.tube(pts, [.0115, .0105, .010, .006], glove, ws, 7)
        tp = [(s * (sw + .56), -.028, 1.40), (s * (sw + .59), -.052, 1.40), (s * (sw + .62), -.068, 1.40)]
        b.tube(tp, [.015, .012, .007], glove, [{P + 'Hand': 1}, {P + 'HandThumb2': 1}, {P + 'HandThumb3': 1}], 7)
        # perna
        lx = 0.10
        leg = [(0.97, .078, 0, {'mixamorigHips': .8, P + 'UpLeg': .2}), (0.90, .092, 0, {'mixamorigHips': .3, P + 'UpLeg': .7}),
               (0.78, .078, -.004, {P + 'UpLeg': 1}), (0.60, .058, -.006, {P + 'UpLeg': 1}), (0.54, .054, -.01, {P + 'UpLeg': .6, P + 'Leg': .4}),
               (0.49, .054, -.006, {P + 'UpLeg': .2, P + 'Leg': .8}), (0.39, .062, .012, {P + 'Leg': 1}), (0.22, .044, .012, {P + 'Leg': 1}),
               (0.11, .037, .015, {P + 'Leg': .7, P + 'Foot': .3})]
        pl = spec.get('pantlen', 1.0)
        rings = []
        for i, (z, r, y, w) in enumerate(leg):
            clothed = pl >= i / (len(leg) - 1) - 0.03
            rr = r * (0.93 if fem and i > 1 else 1.0) * (1.08 if fem and i <= 1 else 1.0)
            rr *= loose_leg if clothed else 1.0
            if clothed and i >= 7:
                rr *= 1.18
            rings.append(((s * lx, y, z), (rr, 0, 0), (0, -rr, 0), w))
        b.loft(rings, 'leg', 16)
        # calçado
        foot = {P + 'Foot': 1}
        toe = {P + 'ToeBase': .6, P + 'Foot': .4}
        kind = spec.get('footwear', 'sneaker')
        if kind in ('sneaker', 'boot'):
            b.ellipsoid((s * lx, -.015, .07), (.058, .095, .06), 'shoe', foot, 16, 10)
            b.ellipsoid((s * lx, -.10, .045), (.056, .078, .042), 'shoe', toe, 16, 10)
            if kind == 'boot':
                b.loft([((s * lx, .012, z), (.055, 0, 0), (0, -.055, 0), {P + 'Leg': 1}) for z in (.24, .09)], 'shoe', 14, vr=(0, .6))
        elif kind == 'slipper':
            col = hexc(spec.get('slipper_c', '#ffffff'))
            b.ellipsoid((s * lx, -.055, .065), (.086, .145, .07), col, foot, 18, 10)
            b.ellipsoid((s * lx, .02, .115), (.064, .064, .03), mul(col, .9), foot, 14, 8)
            for e in (-1, 1):
                ex = s * lx + e * .036
                b.ellipsoid((ex, -.165, .08), (.013, .012, .015), INK, toe, 8, 6)
                if spec.get('slipper') == 'bunny':
                    b.ellipsoid((ex, -.09, .165), (.022, .018, .07), col, toe, 10, 8)
                    b.ellipsoid((ex, -.105, .165), (.011, .008, .05), hexc('#ff8fb1'), toe, 8, 6)
            b.ellipsoid((s * lx, -.198, .055), (.016, .012, .012), hexc('#ff5c8a'), toe, 8, 6)
            if spec.get('slipper') == 'unicorn':
                b.tube([(s * lx, -.11, .12), (s * lx, -.15, .175), (s * lx, -.18, .215)], [.02, .012, .003], hexc('#ffd23f'), toe)
        else:  # descalço ou chinelo
            b.ellipsoid((s * lx, -.01, .06), (.045, .08, .042), 'skin', foot, 14, 8)
            b.ellipsoid((s * lx, -.09, .038), (.05, .07, .026), 'skin', toe, 14, 8)
            for t in range(4):
                b.ellipsoid((s * lx - .027 + t * .018, -.158, .034), (.01, .018, .012), 'skin', toe, 8, 5)
            if kind == 'flipflop':
                col = hexc(spec.get('slipper_c', '#1d9bf0'))
                b.ellipsoid((s * lx, -.055, .012), (.062, .14, .016), col, foot, 16, 6)
                for e in (-1, 1):
                    b.tube([(s * lx + e * .047, -.04, .03), (s * lx, -.12, .068)], [.008, .008], col, toe, 6)
    # quadril/virilha
    b.ellipsoid((0, .004, .91), (.14 if not fem else .148, .098, .075), spec.get('_pants_rgb'), W(Hips=1), 18, 10)

def build_head(b, spec, d):
    fem = spec.get('female', False)
    cat, alien = spec.get('cat'), spec.get('alien')
    skin = hexc(spec['skin'])
    hw = W(Head=1)
    C = Vector((0, -0.006, 1.645))
    if alien:
        b.ellipsoid((0, -.006, 1.685), (.142, .132, .165), 'head', hw, 28, 18)
        b.ellipsoid((0, -.02, 1.565), (.066, .07, .06), 'skin', hw)
    elif cat:
        b.ellipsoid((0, -.006, 1.665), (.155, .13, .135), 'head', hw, 28, 18)
        b.ellipsoid((0, -.112, 1.625), (.062, .045, .038), hexc('#fff4dc'), hw, 14, 8)
        b.ellipsoid((0, -.156, 1.642), (.017, .012, .012), hexc('#e2757a'), hw, 10, 6)
        for s in (-1, 1):
            for k in range(3):
                b.tube([(s * .05, -.14, 1.627 - k * .014), (s * .17, -.135, 1.64 - k * .028)], [.0022, .001], (255, 255, 255), hw, 5)
    else:
        b.ellipsoid(C, (.108, .112, .134), 'head', hw, 28, 18)
        b.ellipsoid((0, -.113, 1.63), (.018 if fem else .024, .022, .022), 'skin', hw, 10, 8)
        for s in (-1, 1):
            b.ellipsoid((s * .108, .004, 1.645), (.018, .026, .034), 'skin', hw, 10, 8)
    helmet = spec.get('helmet')
    style = spec.get('hairstyle')
    if style and not helmet:
        b.ellipsoid(C + Vector((0, .008, .012)), (.118, .122, .14), 'hair', hw, 26, 16,
                    keep=lambda u, v: v < (0.36 if 0.3 < u < 0.7 else 0.66))
        if style == 'curly':
            rnd = random.Random(4)
            for _ in range(34):
                a, h = rnd.uniform(0, math.tau), rnd.uniform(.25, 1)
                b.ellipsoid(C + Vector((math.cos(a) * .1 * (1.2 - h * .5), math.sin(a) * .1 + .02, h * .14)),
                            (.035, .035, .035), 'hair', hw, 9, 6)
        if style == 'spiky':
            for i in range(-3, 4):
                for j in (-1, 0, 1):
                    base = C + Vector((i * .028, j * .045, .115 - abs(i) * .012))
                    b.tube([base, base + Vector((i * .012, -.025, .06))], [.022, .002], 'hair', hw, 6)
        if style == 'cap':
            cc = hexc(spec.get('cap_c', '#e11d48'))
            b.ellipsoid(C + Vector((0, 0, .045)), (.124, .128, .112), cc, hw, 22, 14, keep=lambda u, v: v < .5)
            b.ellipsoid((0, -.15, 1.71), (.08, .075, .01), cc, hw, 16, 8)
    if style in ('long', 'ponytail'):
        if style == 'long':
            pts = [(0, .075, 1.69), (0, .12, 1.58), (0, .13, 1.45), (0, .14, 1.33)]
            radii = [(.11, .05), (.13, .05), (.12, .045), (.07, .025)]
        else:
            pts = [(0, .1, 1.64), (0, .19, 1.60), (0, .21, 1.47), (0, .19, 1.34)]
            radii = [(.035, .035), (.06, .055), (.05, .045), (.012, .012)]
        ws = [hw, W(Head=.8, Neck=.2), W(Neck=.4, Spine2=.6), W(Spine2=1)]
        b.loft([(p, (r[0], 0, 0), (0, -r[1], 0), w) for p, r, w in zip(pts, radii, ws)], 'hair', 16)
    if helmet:
        cz = 1.678 if cat else (1.70 if alien else 1.662)
        rx, ry, rz = (.182, .166, .168) if cat else (.148, .158, .162)
        front = lambda u, v: not (0.33 < u < 0.67 and 0.36 < v) and v < 0.8
        keep = (lambda u, v: v < 0.84) if helmet == 'full' else front
        b.ellipsoid((0, .004, cz), (rx, ry, rz), 'helmet', hw, 32, 20, keep=keep)
        trim = hexc(spec.get('helmet_c2', '#111111'))
        for s in (-1, 1):
            b.ellipsoid((s * rx * .98, .006, cz - .03), (.018, .032, .032), trim, hw, 10, 8)
        if helmet == 'full':
            b.ellipsoid((0, -.085, cz - .095), (.105, .088, .048), trim, hw, 18, 10)
        else:
            b.ellipsoid((0, -ry * .93, cz + .085), (.105, .035, .012), trim, hw, 16, 8)
    ears = spec.get('ears')
    if ears:
        col = hexc(spec.get('ear_c', spec.get('helmet_c', '#f5b301')))
        for s in (-1, 1):
            base = Vector((s * .095, .004, 1.79 if cat else 1.78))
            b.tube([base, base + Vector((s * .035, 0, .07)), base + Vector((s * .055, 0, .12))], [.05, .028, .003], col, hw, 10)
            b.tube([base + Vector((0, -.035, .01)), base + Vector((s * .045, -.022, .09))], [.022, .002], hexc('#ff9bbb'), hw, 8)
    if spec.get('horn'):
        b.tube([(0, -.11, 1.79), (0, -.17, 1.87), (0, -.20, 1.93)], [.03, .017, .002], hexc('#ffd23f'), hw, 10)
    if spec.get('glasses'):
        gz, gy = (1.69, -.148) if alien else (1.652, -.122)
        for s in (-1, 1):
            b.ellipsoid((s * .055, gy, gz), (.052, .012, .032), (14, 26, 22), hw, 16, 10)
            b.tube([(s * .1, gy, gz + .01), (s * .135, -.02, gz)], [.006, .006], INK, hw, 6)
        b.box((0, gy, gz + .012), (.03, .008, .008), INK, hw)
    if spec.get('mustache'):
        for s in (-1, 1):
            b.tube([(0, -.118, 1.606), (s * .035, -.116, 1.60), (s * .065, -.098, 1.612)], [.014, .012, .003], hexc(spec.get('hair', '#222')), hw, 8)

def build_extras(b, spec, sw):
    if spec.get('spikes'):
        for side, s in (('Left', 1), ('Right', -1)):
            P = 'mixamorig' + side
            for i in range(5):
                x = sw - .01 + i * .055
                w = {P + 'Arm': 1} if i else {P + 'Arm': .6, 'mixamorigSpine2': .4}
                for dirv in (Vector((0, 0, 1)), Vector((0, .7, .7))):
                    base = Vector((s * x, 0, 1.41)) + dirv * (.06 - i * .004)
                    b.tube([base, base + dirv * .06], [.017, .001], (190, 196, 205), w, 6)
    if spec.get('hood'):
        col = hexc(spec['top'])
        b.ellipsoid((0, .085, 1.40), (.12, .065, .09), col, W(Spine2=1), 18, 12)
        b.ellipsoid((0, .12, 1.34), (.09, .05, .08), mul(col, .8), W(Spine2=1), 14, 10)
    if spec.get('belt'):
        b.loft([((0, 0, z), (.152, 0, 0), (0, -.108, 0), W(Hips=1)) for z in (.985, .945)], hexc(spec['belt']), 24, False, False)
    if spec.get('chain'):
        pts = [(math.sin(a) * .085, -.04 - math.cos(a) * .085, 1.43 - max(0, math.cos(a)) * .085) for a in
               [i / 18 * math.tau for i in range(19)]]
        b.tube(pts, [.008] * len(pts), hexc('#f5c518'), W(Spine2=1), 6)
    if spec.get('cat'):
        pts = [(0, .11, .93), (0, .24, .88), (.04, .34, .83), (.09, .40, .90), (.11, .42, 1.02)]
        ws = [W(Hips=1), {'TripoTail0': .5, 'TripoTail1': .5}, {'TripoTail1': .5, 'TripoTail2': .5},
              {'TripoTail2': .5, 'TripoTail3': .5}, {'TripoTail3': 1}]
        b.tube(pts, [.038, .045, .048, .045, .022], hexc('#e8890c'), ws, 12)
    if spec.get('surfboard'):
        # prancha debaixo do braço direito, alinhada com a direção do passo
        rings = []
        for i in range(17):
            t = i / 16
            y = -1.0 + t * 1.95
            half = max(.012, math.sin(math.pi * (0.04 + t * .9)) ** .7 * .24)
            z = 1.08 + (0.10 * (1 - t / .2) ** 2 if t < .2 else 0)
            rings.append(((-sw - .12, y, z), (0, 0, half), (-.035, 0, 0), W(Spine1=1)))
        b.loft(rings, 'board', 20)
        b.tube([(-sw - .12, .72, .87), (-sw - .12, .84, .76)], [.035, .004], INK, W(Spine1=1), 6)

# ---------------------------------------------------------------- montagem / animação
def make_object(spec, b, tex_path):
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.armatures, bpy.data.materials, bpy.data.images, bpy.data.actions):
        for it in list(coll):
            coll.remove(it)
    bones, _ = skeleton(spec.get('female', False), spec.get('cat', False))
    arm = bpy.data.armatures.new('Armature')
    ao = bpy.data.objects.new('Armature', arm)
    bpy.context.scene.collection.objects.link(ao)
    bpy.context.view_layer.objects.active = ao
    bpy.ops.object.mode_set(mode='EDIT')
    for name, (parent, head, tail) in bones.items():
        eb = arm.edit_bones.new(name)
        eb.head, eb.tail = head, tail
        if parent:
            eb.parent = arm.edit_bones[parent]
        if 'Hand' in name and name[-1] in '123':
            eb.align_roll(Vector((0, -1, 0)))  # eixo Z local = frente: dedos fecham com rotateZ
    bpy.ops.object.mode_set(mode='OBJECT')

    me = bpy.data.meshes.new('CharMesh')
    me.from_pydata([tuple(v) for v in b.v], [], b.f)
    uvl = me.uv_layers.new(name='UVMap')
    li = 0
    for fi, poly in enumerate(me.polygons):
        for k, loop in enumerate(poly.loop_indices):
            uvl.data[loop].uv = b.uv[fi][k]
        poly.use_smooth = True
    mat = bpy.data.materials.new('CharMat')
    mat.use_nodes = True
    nt = mat.node_tree
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = bpy.data.images.load(tex_path)
    bsdf = nt.nodes['Principled BSDF']
    bsdf.inputs['Roughness'].default_value = 0.9
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    me.materials.append(mat)
    ob = bpy.data.objects.new('CharBody', me)
    bpy.context.scene.collection.objects.link(ob)
    groups = {n: ob.vertex_groups.new(name=n) for n in bones}
    for i, w in enumerate(b.w):
        for n, val in w.items():
            if val > 0:
                groups[n].add([i], val, 'REPLACE')
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    ob.parent = ao
    mod = ob.modifiers.new('Armature', 'ARMATURE')
    mod.object = ao
    return ao, ob

def set_rot(ao, name, rots):
    """rots: [(eixo_mundo, angulo)] aplicados em sequência no espaço da armadura"""
    pb = ao.pose.bones['mixamorig' + name]
    M = pb.bone.matrix_local.to_3x3()
    R = Matrix.Identity(3)
    for axis, ang in rots:
        R = Matrix.Rotation(ang, 3, axis) @ R
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = (M.inverted() @ R @ M).to_quaternion()

def animate(ao, kind, female):
    act_name = 'Walk' if kind == 'walk' else 'Idle'
    N = 32 if kind == 'walk' else 48
    bpy.context.scene.frame_start, bpy.context.scene.frame_end = 1, N + 1
    bpy.context.scene.render.fps = 30
    for f in range(0, N + 1, 4):
        p = f / N * math.tau
        if kind == 'idle':
            br = math.sin(p)
            for side, s in (('Left', 1), ('Right', -1)):
                set_rot(ao, side + 'Arm', [('Y', s * (1.28 + br * .025))])
                set_rot(ao, side + 'ForeArm', [('X', -0.18)])
            set_rot(ao, 'Spine1', [('X', br * .02)])
            set_rot(ao, 'Head', [('X', -br * .02), ('Z', math.sin(p) * .05)])
        else:
            st = math.sin(p)
            for side, s in (('Left', 1), ('Right', -1)):
                sw_ = st * s
                set_rot(ao, side + 'UpLeg', [('X', -sw_ * .48)])
                set_rot(ao, side + 'Leg', [('X', max(0, math.cos(p) * s) * .85 + .08)])
                set_rot(ao, side + 'Foot', [('X', sw_ * .12)])
            set_rot(ao, 'LeftArm', [('Y', 1.3), ('X', st * .5)])
            set_rot(ao, 'LeftForeArm', [('X', -.35)])
            set_rot(ao, 'RightArm', [('Y', -0.95), ('X', -.05)])  # segura a prancha
            set_rot(ao, 'RightForeArm', [('X', -.75)])
            set_rot(ao, 'Spine', [('Z', st * .09)])
            set_rot(ao, 'Spine2', [('Z', -st * .14), ('X', .03)])
            hips = ao.pose.bones['mixamorigHips']
            M = hips.bone.matrix_local.to_3x3()
            hips.location = M.inverted() @ Vector((0, 0, abs(math.cos(p)) * .035 - .02))
            hips.keyframe_insert('location', frame=f + 1)
        for pb in ao.pose.bones:
            if pb.rotation_mode == 'QUATERNION' and (pb.rotation_quaternion.angle > 1e-4 or 'Arm' in pb.name or 'Leg' in pb.name):
                pb.keyframe_insert('rotation_quaternion', frame=f + 1)
    ao.animation_data.action.name = act_name

def export(path):
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_animations=True, export_yup=True,
                              export_image_format='JPEG', export_jpeg_quality=86, export_skins=True,
                              export_tangents=False, export_force_sampling=True)

def render_thumb(path, ob):
    sc = bpy.context.scene
    sc.frame_set(1)
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = 12
    sc.cycles.use_denoising = False
    sc.render.resolution_x = sc.render.resolution_y = 320
    sc.render.film_transparent = True
    sc.view_settings.view_transform = 'Standard'
    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
    sc.collection.objects.link(cam)
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 0.86
    cam.location = (0.55, -3, 1.56)
    target = Vector((0, 0, 1.52))
    cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.camera = cam
    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
    sun.data.energy = 2.6
    sun.rotation_euler = (math.radians(50), 0, math.radians(25))
    sc.collection.objects.link(sun)
    world = bpy.data.worlds.new('W') if not sc.world else sc.world
    sc.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs[0].default_value = (0.8, 0.8, 0.85, 1)
    bg.inputs[1].default_value = 0.75
    tmp = path + '.png'
    sc.render.filepath = tmp
    bpy.ops.render.render(write_still=True)
    fg = Image.open(tmp).convert('RGBA')
    from PIL import ImageFilter
    alpha = fg.split()[3].point(lambda a: 255 if a > 40 else 0)
    outline = alpha.filter(ImageFilter.MaxFilter(9))
    back = Image.new('RGBA', fg.size, (0, 0, 0, 255))
    dr = ImageDraw.Draw(back)
    for r in range(230, 0, -10):
        t = r / 230
        dr.ellipse([160 - r, 160 - r, 160 + r, 160 + r], fill=(int(120 - 85 * t), int(64 - 42 * t), int(30 - 18 * t), 255))
    back.paste((16, 10, 10, 255), (0, 0), outline)
    back.alpha_composite(fg)
    back.convert('RGB').save(path, quality=90)
    os.remove(tmp)

# ---------------------------------------------------------------- catálogo
M = dict
CHARS = {
    'motoboy_1': M(skin='#c98d62', top='#e12d24', top2='#17171a', pants='#1d1f27', diag=True, reflect=True, logo='RANGO', helmet='full', helmet_c='#d91f1f', helmet_c2='#14141a', glove='#1b1b1f', shoe='#1a1a1e'),
    'motoboy_2': M(skin='#b9784f', top='#6d28d9', top2='#a78bfa', pants='#1e1b4b', panels=False, logo='GAMEFY', logo_px=19, helmet='full', helmet_c='#5b21b6', helmet_c2='#120a24', glove='#1b1b1f', shoe='#312e81', stripe='#8b5cf6'),
    'motoboy_3': M(skin='#b9784f', top='#1b1c20', top2='#2c2e35', pants='#141519', skull=True, skullmask=True, spikes=True, helmet='full', helmet_c='#17181c', helmet_c2='#0b0b0d', glove='#111113', shoe='#111113', sole='#33343a', footwear='boot', belt='#3a3b42'),
    'motoboy_4': M(skin='#a96a43', top='#1c1b1d', pants='#26262c', collar='hoodie', hood=True, cord='#111111', logo='MDK', logo_px=26, hairstyle='short', beard=True, shoe='#f4f4f0', lace='#111111', chain=True, loose=1.07),
    'motoboy_5': M(skin='#7ac943', top='#16a34a', top2='#facc15', pants='#14532d', collar='tank', sleeve=0.0, logo='GAMEFY', logo_dx=0, logo_y=160, logo_px=40, logo_c='#fde047', alien=True, glasses=True, pantlen=0.45, footwear='flipflop', slipper_c='#facc15'),
    'motoboy_6': M(skin='#e8b48c', top='#f472b6', pants='#33518a', female=True, collar='hoodie', cord='#1c1014', jeans=True, helmet='full', helmet_c='#f4f4f6', helmet_c2='#c81e3a', helmet_label='BRABA', visor_eyes=True, hairstyle='long', hair='#3b2316', shoe='#f9a8d4', loose=1.08),
    'motoboy_7': M(skin='#f59e0b', top='#eab308', top2='#3b2a14', pants='#1c1917', cat=True, helmet='open', helmet_c='#e8a900', helmet_c2='#3b2a14', ears=True, stripe='#eab308', shoe='#3b2a14', chain=True),
    # --- novos femininos ---
    'motoboy_8': M(skin='#eab690', top='#ff9ec4', top2='#ffffff', pants='#ff9ec4', female=True, collar='pajama', pattern='hearts', helmet='open', helmet_c='#ff4f9a', helmet_c2='#ffffff', hairstyle='long', hair='#5a2f1a', footwear='slipper', slipper='bunny', slipper_c='#fff1f6', loose=1.16),
    'motoboy_9': M(skin='#8d5536', top='#7c6cf2', top2='#ffe45c', pants='#5b4bd6', female=True, collar='pajama', pattern='stars', helmet='open', helmet_c='#c9a7ff', helmet_c2='#ffffff', horn=True, ears=True, ear_c='#f3eaff', hairstyle='ponytail', hair='#1d1210', footwear='slipper', slipper='unicorn', slipper_c='#e9dcff', loose=1.15),
    'motoboy_10': M(skin='#d9a07a', top='#38bdf8', top2='#ffffff', pants='#38bdf8', female=True, collar='pajama', pattern='clouds', helmet='open', helmet_c='#ff85b3', helmet_c2='#7dd3fc', glasses=True, hairstyle='ponytail', hair='#c2571a', footwear='slipper', slipper='bunny', slipper_c='#ffd1e3', loose=1.14),
    # --- novos masculinos ---
    'motoboy_11': M(skin='#c1825a', top='#f8fafc', top2='#dc2626', pants='#1d4ed8', pattern='flowers', collar='tank', sleeve=0.0, pantlen=0.45, helmet='open', helmet_c='#1f2937', helmet_c2='#f59e0b', mustache=True, hair='#2a1a10', footwear='flipflop', slipper_c='#16a34a', loose=1.12),
    'motoboy_12': M(skin='#8a5232', top='#facc15', top2='#15803d', pants='#1e40af', collar='jersey', sleeve=0.34, pantlen=0.48, logo='10', logo_dx=0, logo_y=170, logo_px=96, logo_c='#15803d', hairstyle='spiky', hair='#f2d15a', shoe='#22c55e', chain=True, stripe='#ffffff'),
    # --- surfistas (NPC) ---
    'surfer_1': M(skin='#c4814f', top='#c4814f', pants='#0f766e', bare=True, sleeve=0.0, pantlen=0.47, boardshort='#fbbf24', hairstyle='long', hair='#d9a441', footwear='bare', surfboard=True, board='#fff6df', board2='#ef4444', npc=True),
    'surfer_2': M(skin='#8a5232', top='#8a5232', pants='#b91c1c', bare=True, sleeve=0.0, pantlen=0.47, boardshort='#ffffff', hairstyle='curly', hair='#1c100c', footwear='bare', surfboard=True, board='#7dd3fc', board2='#facc15', npc=True, chain=True),
    'surfer_3': M(skin='#d99a6c', top='#111827', top2='#22d3ee', pants='#7c3aed', female=True, collar='tank', sleeve=0.0, pantlen=0.3, boardshort='#f472b6', hairstyle='ponytail', hair='#6b3413', footwear='bare', surfboard=True, board='#bbf7d0', board2='#f97316', npc=True),
}

def build(cid, thumbs):
    spec = dict(CHARS[cid])
    spec['_pants_rgb'] = hexc(spec['pants'])
    b = Builder()
    img, d = paint(spec, None)
    _, sw = skeleton(spec.get('female', False), False)
    build_body(b, spec, sw)
    build_head(b, spec, d)
    build_extras(b, spec, sw)
    for color, i in b.swatches.items():
        x, y = (i % 16) * 64, 896 + (i // 16) * 64
        d.rectangle([x, y, x + 63, y + 63], fill=color)
        d.polygon([(x, y), (x + 40, y), (x, y + 40)], fill=mul(color, 1.14))
    assert len(b.swatches) <= 32
    tex = f'/tmp/tex_{cid}.png'
    img.save(tex)
    ao, ob = make_object(spec, b, tex)
    animate(ao, 'walk' if spec.get('npc') else 'idle', spec.get('female', False))
    out = os.path.join(OUT_NPC if spec.get('npc') else OUT_MOTO, cid + '.glb')
    export(out)
    print('OK', cid, len(b.v), 'verts', os.path.getsize(out) // 1024, 'KB', flush=True)
    if thumbs and not spec.get('npc'):
        render_thumb(os.path.join(OUT_THUMB, cid + '.webp'), ob)

if __name__ == '__main__':
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for p in (OUT_MOTO, OUT_NPC, OUT_THUMB):
        os.makedirs(p, exist_ok=True)
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    for cid in (args or list(CHARS)):
        build(cid, '--thumbs' in sys.argv)
