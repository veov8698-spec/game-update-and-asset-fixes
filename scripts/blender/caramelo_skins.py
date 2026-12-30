"""
Skins 3D do Caramelo modeladas no Blender (bpy) sobre o modelo base (mesmo esqueleto e animação).
Referência visual: public/images/concept/caramelo_skins_concept.jpg

Uso: python3 scripts/blender/caramelo_skins.py [ids...]   (requer dogIO.mjs; ver CONTINUACAO.md)
     variável GLTF_TOOLS = pasta com node_modules de @gltf-transform (default /tmp/gt)
"""
import bpy, bmesh, json, math, os, random, shutil, subprocess, sys
from mathutils import Vector, Matrix
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)
from humanoids import hexc, mul, font, INK  # noqa: E402

MODELS = os.path.join(ROOT, 'public/models/caramelo')
THUMBS = os.path.join(ROOT, 'public/assets/thumbs/caramelos')
TOOLS = os.environ.get('GLTF_TOOLS', '/tmp/gt')
WORK = os.path.join(TOOLS, 'work')
os.makedirs(WORK, exist_ok=True)
def work(name):
    return os.path.join(WORK, name)
S = 1024

def node(*args):
    shutil.copy(os.path.join(HERE, 'dogIO.mjs'), os.path.join(TOOLS, 'dogIO.mjs'))
    subprocess.run(['node', os.path.join(TOOLS, 'dogIO.mjs'), *args], check=True, cwd=TOOLS, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))

# ------------------------------------------------------------- dados do cão base
class Dog:
    def __init__(self):
        node('dump', os.path.join(MODELS, 'caramelo_default.glb'), work('dog.json'), work('dog_base.glb'))
        d = json.load(open(work('dog.json')))
        self.P = [Vector(p) for p in d['position']]
        self.N = [Vector(p).normalized() for p in d['normal']]
        self.J, self.W, self.I, self.names = d['joints'], d['weights'], d['indices'], d['jointNames']
        self.joint = {}
        for n, m in zip(self.names, d['ibm']):
            M = Matrix([[m[c * 4 + r] for c in range(4)] for r in range(4)])
            self.joint[n] = M.inverted().translation
        feet = [self.joint[n] for n in ('LeftHand', 'RightHand', 'LeftFoot', 'RightFoot')]
        up = self.joint['Hips'] - sum(feet, Vector()) / 4
        fwd = self.joint['Head'] - self.joint['Hips']
        axis = lambda v: Vector([math.copysign(1, v[i]) if i == max(range(3), key=lambda k: abs(v[k])) else 0 for i in range(3)])
        self.U = axis(up)
        fwd -= self.U * fwd.dot(self.U)
        self.F = axis(fwd)
        self.R = self.F.cross(self.U)
        self.O = self.joint['Hips'].copy()
        self.O -= self.R * self.O.dot(self.R)
        # coordenadas canônicas (r = lateral, f = frente, u = cima)
        self.C = [self.canon(p) for p in self.P]
        self.dom = [self.names[max(zip(self.W[i], self.J[i]))[1]] for i in range(len(self.P))]
        H = [c for c, n in zip(self.C, self.dom) if n == 'Head']
        q = lambda k, t: sorted(v[k] for v in H)[int(t * (len(H) - 1))]
        self.head = dict(r=(q(0, .02) + q(0, .98)) / 2, f0=q(1, 0), f1=q(1, 1), u0=q(2, 0), u1=q(2, .985),
                         w=(q(0, .97) - q(0, .03)) / 2)
        T = [c for c, n in zip(self.C, self.dom) if n in ('Spine', 'Spine1', 'Hips')]
        t = lambda k, a: sorted(v[k] for v in T)[int(a * (len(T) - 1))]
        self.torso = dict(f0=t(1, .01), f1=t(1, .99), u0=t(2, .02), u1=t(2, .99), w=(t(0, .98) - t(0, .02)) / 2)
        self.H = max(c[2] for c in self.C) - min(c[2] for c in self.C)

    def canon(self, p):
        d = p - self.O
        return Vector((d.dot(self.R), d.dot(self.F), d.dot(self.U)))

    def jc(self, n):
        return self.canon(self.joint[n])

    def mesh(self, c):
        return self.O + self.R * c[0] + self.F * c[1] + self.U * c[2]

    def vec(self, c):
        return self.R * c[0] + self.F * c[1] + self.U * c[2]

    def top_at(self, f, half=0.03):
        """altura do dorso em uma posição f"""
        vs = [c[2] for c in self.C if abs(c[1] - f) < half and abs(c[0]) < .05]
        return max(vs) if vs else 0

    def side_at(self, f, half=0.03):
        vs = [abs(c[0]) for c, n in zip(self.C, self.dom) if abs(c[1] - f) < half and n in ('Spine', 'Spine1', 'Hips')]
        return max(vs) if vs else .1

# ------------------------------------------------------------- construtor da roupa
class Costume:
    TORSO = (0, 0, 1024, 512)
    LEG = (0, 512, 512, 896)
    CLOTH = (512, 512, 1024, 896)

    def __init__(self, dog):
        self.d = dog
        self.pos, self.nrm, self.uv, self.j, self.w, self.idx = [], [], [], [], [], []
        self.sw = {}
        self.img = Image.new('RGB', (S, S), (128, 128, 128))
        self.pen = ImageDraw.Draw(self.img)

    def color(self, c):
        if isinstance(c, str):
            c = hexc(c)
        if c not in self.sw:
            self.sw[c] = len(self.sw)
            i = self.sw[c]
            x, y = (i % 16) * 64, 896 + (i // 16) * 64
            self.pen.rectangle([x, y, x + 63, y + 63], fill=c)
            self.pen.polygon([(x, y), (x + 42, y), (x, y + 42)], fill=mul(c, 1.13))
        i = self.sw[c]
        x, y = (i % 16) * 64, 896 + (i // 16) * 64
        return ((x + 8) / S, (y + 8) / S, (x + 56) / S, (y + 56) / S)

    def joint_weights(self, weights):
        items = sorted(weights.items(), key=lambda kv: -kv[1])[:4]
        tot = sum(v for _, v in items)
        j = [self.d.names.index(n) for n, _ in items] + [0] * (4 - len(items))
        w = [v / tot for _, v in items] + [0.0] * (4 - len(items))
        return j, w

    def spine_w(self, c):
        """peso suave ao longo da coluna para peças apoiadas no dorso"""
        a, b, h = self.d.jc('Spine1')[1], self.d.jc('Spine')[1], self.d.jc('Neck')[1]
        f = c[1]
        if f >= a:
            t = min(1, (f - a) / max(1e-4, h - a)) * .5
            return {'Spine1': 1 - t, 'Neck': t} if t > 0 else {'Spine1': 1}
        t = min(1, (a - f) / max(1e-4, a - b))
        return {'Spine1': 1 - t, 'Spine': t}

    def add(self, verts, faces, uvs, weight):
        """verts canônicos; faces (índices); uvs por vértice; weight = nome | dict | função(c)"""
        base = len(self.pos)
        acc = [Vector() for _ in verts]
        for f in faces:
            n = Vector()
            for k in range(1, len(f) - 1):
                n += (verts[f[k]] - verts[f[0]]).cross(verts[f[k + 1]] - verts[f[0]])
            for i in f:
                acc[i] += n
        for c, n, uv in zip(verts, acc, uvs):
            w = weight(c) if callable(weight) else ({weight: 1} if isinstance(weight, str) else weight)
            j, ww = self.joint_weights(w)
            self.pos.append(self.d.mesh(c))
            self.nrm.append(self.d.vec(n.normalized() if n.length else Vector((0, 0, 1))))
            self.uv.append(uv)
            self.j.append(j)
            self.w.append(ww)
        for f in faces:
            for k in range(1, len(f) - 1):
                self.idx += [base + f[0], base + f[k], base + f[k + 1]]

    def loft(self, rings, color, weight, seg=14, cap=True):
        """rings: [(centro, eixoA, eixoB)]"""
        u0, v0, u1, v1 = self.color(color)
        verts, uvs, faces = [], [], []
        for k, (c, a, b) in enumerate(rings):
            for i in range(seg):
                t = i / seg * math.tau
                verts.append(Vector(c) + Vector(a) * math.cos(t) + Vector(b) * math.sin(t))
                uvs.append((u0 + (u1 - u0) * i / seg, v0 + (v1 - v0) * k / max(1, len(rings) - 1)))
        for k in range(len(rings) - 1):
            for i in range(seg):
                j = (i + 1) % seg
                faces.append([k * seg + i, k * seg + j, (k + 1) * seg + j, (k + 1) * seg + i])
        if cap:
            faces.append([i for i in range(seg)][::-1])
            faces.append([(len(rings) - 1) * seg + i for i in range(seg)])
        self.add(verts, faces, uvs, weight)

    def tube(self, pts, radii, color, weight, seg=8):
        rings = []
        for i, p in enumerate(pts):
            d = (Vector(pts[min(i + 1, len(pts) - 1)]) - Vector(pts[max(i - 1, 0)])).normalized()
            a = d.orthogonal().normalized()
            rings.append((p, a * radii[i], d.cross(a) * radii[i]))
        self.loft(rings, color, weight, seg)

    def ball(self, c, r, color, weight, seg=10, keep=None):
        u0, v0, u1, v1 = self.color(color)
        c = Vector(c)
        r = (r, r, r) if isinstance(r, float) else r
        n = max(6, seg // 2 + 2)
        verts, uvs, faces = [], [], []
        for k in range(n + 1):
            ph = math.pi * k / n
            for i in range(seg + 1):
                t = i / seg * math.tau
                verts.append(c + Vector((r[0] * math.sin(ph) * math.cos(t), r[1] * math.sin(ph) * math.sin(t), r[2] * math.cos(ph))))
                uvs.append((u0 + (u1 - u0) * i / seg, v0 + (v1 - v0) * k / n))
        for k in range(n):
            for i in range(seg):
                a = k * (seg + 1) + i
                f = [a, a + seg + 1, a + seg + 2, a + 1]
                if keep and not keep(sum((verts[v] for v in f), Vector()) / 4 - c):
                    continue
                faces.append(f)
        self.add(verts, faces, uvs, weight)

    def sheet(self, grid, weight, region=None, color=None):
        """grid[linha][coluna] de pontos canônicos (capa, aba, faixa)"""
        rows, cols = len(grid), len(grid[0])
        if color:
            u0, v0, u1, v1 = self.color(color)
        else:
            u0, v0, u1, v1 = (x / S for x in region)
        verts = [Vector(p) for row in grid for p in row]
        uvs = [(u0 + (u1 - u0) * i / (cols - 1), v0 + (v1 - v0) * k / (rows - 1)) for k in range(rows) for i in range(cols)]
        faces = [[k * cols + i, (k + 1) * cols + i, (k + 1) * cols + i + 1, k * cols + i + 1]
                 for k in range(rows - 1) for i in range(cols - 1)]
        self.add(verts, faces, uvs, weight)

    def shell(self, joints, off=0.008, where=None, mode='torso', color=None):
        """roupa justa: duplica as faces do corpo dos ossos pedidos, infla pela normal e mantém os pesos"""
        d = self.d
        ids = {d.names.index(n) for n in joints}
        sel = [sum(w for j, w in zip(d.J[i], d.W[i]) if j in ids) > .42 and (where is None or where(d.C[i]))
               for i in range(len(d.P))]
        region = self.TORSO if mode == 'torso' else self.LEG
        t = d.torso
        axis_u = (t['u0'] + t['u1']) / 2
        front, back = d.jc('Neck')[1] + .05, t['f0'] - .03
        low = min(c[2] for c in d.C)
        remap = {}

        def uv_of(i):
            c = d.C[i]
            if color:
                u0, v0, u1, v1 = self.color(color)
                return ((u0 + u1) / 2, (v0 + v1) / 2)
            if mode == 'torso':
                u = math.atan2(c[0], c[2] - axis_u) / math.tau + .5  # .5 = dorso, 0/1 = barriga
                v = min(1, max(0, (front - c[1]) / (front - back)))
            else:
                u = (math.atan2(c[0] - math.copysign(.07, c[0]), c[1]) / math.tau) % 1
                v = min(1, max(0, (axis_u - c[2]) / (axis_u - low)))
            x0, y0, x1, y1 = region
            return ((x0 + u * (x1 - x0)) / S, (y0 + v * (y1 - y0)) / S)
        for k in range(0, len(d.I), 3):
            tri = d.I[k:k + 3]
            if sum(sel[i] for i in tri) < 2:
                continue
            uvs = [uv_of(i) for i in tri]
            width = (region[2] - region[0]) / S
            if not color and max(u for u, _ in uvs) - min(u for u, _ in uvs) > width * .5:
                uvs = [(u + width if u < region[0] / S + width * .5 else u, v) for u, v in uvs]
            for i, uv in zip(tri, uvs):
                key = (i, round(uv[0], 4))
                if key not in remap:
                    remap[key] = len(self.pos)
                    self.pos.append(d.P[i] + d.N[i] * off)
                    self.nrm.append(d.N[i])
                    self.uv.append(uv)
                    tot = sum(d.W[i]) or 1
                    self.j.append(d.J[i])
                    self.w.append([w / tot for w in d.W[i]])
                self.idx.append(remap[key])

    def band(self, f, off, width, color, weight=None, tilt=0.0, seg=28):
        """anel/cinto em volta do tronco na posição f (tilt = diagonal)"""
        d = self.d
        t = d.torso
        cu = (t['u0'] + t['u1']) / 2
        grid = []
        for k in (0, 1):
            row = []
            for i in range(seg + 1):
                a = i / seg * math.tau
                ff = f + math.sin(a) * tilt + (k - .5) * width
                pts = [c for c in d.C if abs(c[1] - ff) < .03 and abs(math.atan2(c[0], c[2] - cu) - math.atan2(math.sin(a), math.cos(a))) < .25]
                rad = max((math.hypot(c[0], c[2] - cu) for c in pts), default=t['w'])
                rad = min(rad, (t['u1'] - t['u0']) * .75) + off
                row.append(Vector((math.sin(a) * rad, ff, cu + math.cos(a) * rad)))
            grid.append(row)
        self.sheet(grid, weight or self.spine_w, color=color)

    def cape(self, f_start, f_end, spread=1.45, off=.018, flare=.03):
        """capa sobre o dorso caindo pelos lados"""
        d = self.d
        t = d.torso
        cu = (t['u0'] + t['u1']) / 2
        rows, cols = 14, 18
        grid = []
        for k in range(rows):
            s = k / (rows - 1)
            f = f_start + (f_end - f_start) * s
            top = d.top_at(min(f, t['f1'] - .04), .04) or t['u1']
            rx = max(d.side_at(max(t['f0'] + .05, min(f, t['f1'])), .05), t['w'] * .8) + off + flare * s
            rz = max(top - cu, .05) + off + .01 * s
            row = []
            for i in range(cols):
                a = (i / (cols - 1) * 2 - 1) * (spread + .25 * s)
                wave = 1 + .06 * s * math.sin(i * 1.9)
                row.append(Vector((math.sin(a) * rx * wave, f, cu + math.cos(a) * rz * wave)))
            grid.append(row)
        self.sheet(grid, self.spine_w, region=self.CLOTH)

    def export(self, path_json):
        json.dump(dict(position=[list(p) for p in self.pos], normal=[list(n) for n in self.nrm], uv=self.uv,
                       joints=self.j, weights=self.w, indices=self.idx), open(path_json, 'w'))

# ------------------------------------------------------------- pintura
def paint_base(k, region, base, seed=1):
    x0, y0, x1, y1 = region
    base = hexc(base)
    d = k.pen
    d.rectangle(region, fill=base)
    for x in range(x0, x1):
        e = abs((x - x0) / (x1 - x0) - .5) * 2
        if e > .4:
            d.line([(x, y0), (x, y1)], fill=mul(base, 1 - (e - .4) * .35))
    rnd = random.Random(seed)
    for _ in range(46):
        x, y = rnd.randint(x0 + 4, x1 - 48), rnd.randint(y0 + 8, y1 - 16)
        l = rnd.randint(16, 40)
        d.line([(x, y), (x + l // 2, y + rnd.randint(2, 8)), (x + l, y + rnd.randint(-2, 8))], fill=mul(base, .76), width=3)

def star(d, x, y, r, fill):
    pts = [(x + (r if i % 2 == 0 else r * .45) * math.cos(-math.pi / 2 + i * math.pi / 5),
            y + (r if i % 2 == 0 else r * .45) * math.sin(-math.pi / 2 + i * math.pi / 5)) for i in range(10)]
    d.polygon(pts, fill=fill, outline=INK)

def plaid(k, region, base, c1, c2):
    x0, y0, x1, y1 = region
    d = k.pen
    d.rectangle(region, fill=hexc(base))
    for x in range(x0, x1, 72):
        d.rectangle([x, y0, x + 28, y1], fill=hexc(c1))
    for y in range(y0, y1, 72):
        d.rectangle([x0, y, x1, y + 28], fill=hexc(c1))
    for x in range(x0, x1, 72):
        for y in range(y0, y1, 72):
            d.rectangle([x, y, x + 28, y + 28], fill=hexc(c2))
        d.line([(x + 50, y0), (x + 50, y1)], fill=hexc('#fde047'), width=3)

def stars_on(k, region, n, color, seed=3, r=20):
    rnd = random.Random(seed)
    x0, y0, x1, y1 = region
    for _ in range(n):
        star(k.pen, rnd.randint(x0 + 30, x1 - 30), rnd.randint(y0 + 30, y1 - 30), rnd.randint(r // 2, r), hexc(color))

def text_back(k, text, color, px, v=.55):
    """texto no dorso (u=.5) — visível pela câmera de perseguição; virado para quem vem atrás"""
    f = font(px)
    tile = Image.new('RGBA', (px * len(text), px + 24), (0, 0, 0, 0))
    ImageDraw.Draw(tile).text((tile.width // 2, tile.height // 2), text, font=f, anchor='mm', fill=hexc(color) + (255,),
                              stroke_width=6, stroke_fill=INK + (255,))
    for x, rot in ((512, 0), (512 - 190, 90), (512 + 190, -90)):
        t = tile.rotate(rot, expand=True)
        k.img.paste(t, (int(x - t.width / 2), int(512 * v - t.height / 2)), t)

# ------------------------------------------------------------- peças comuns
TORSO = ['Spine', 'Spine1', 'LeftShoulder', 'RightShoulder']
ARMS = ['LeftArm', 'RightArm']
FOREARMS = ['LeftForeArm', 'RightForeArm']
HIPS = ['Hips']
THIGHS = ['LeftUpLeg', 'RightUpLeg']
SHINS = ['LeftLeg', 'RightLeg']
PAWS = ['LeftHand', 'RightHand', 'LeftFoot', 'RightFoot']

class Head:
    def __init__(self, d):
        h = d.head
        self.c = Vector((h['r'], h['f0'] + (h['f1'] - h['f0']) * .36, h['u1'] - .012))
        self.w = max(.05, h['w'])
        self.h = h

    def at(self, r=0, f=0, u=0):
        return self.c + Vector((r, f, u)) * (self.w / .085)

def brim_hat(k, H, color, crown_r, crown_h, brim, ragged=False, band=None):
    s = H.w / .085
    c = H.at(0, -.005, -.004)
    seg = 24
    rnd = random.Random(5)
    out = []
    for i in range(seg + 1):
        a = i / seg * math.tau
        j = 1 + (rnd.uniform(-.09, .09) if ragged and i < seg else 0)
        out.append((math.cos(a) * brim * s * j, math.sin(a) * brim * s * j))
    k.sheet([[c + Vector((x, y, -.006 * s)) for x, y in out],
             [c + Vector((x / brim * crown_r, y / brim * crown_r, .008 * s)) for x, y in out]], 'Head', color=color)
    k.loft([(c + Vector((0, 0, z * s)), (r * s, 0, 0), (0, r * s, 0)) for z, r in
            ((.004, crown_r), (crown_h * .75, crown_r * .9), (crown_h, crown_r * .55))], color, 'Head', 18)
    if band:
        k.loft([(c + Vector((0, 0, z * s)), (crown_r * 1.04 * s, 0, 0), (0, crown_r * 1.04 * s, 0)) for z in (.008, .03)],
               band, 'Head', 18, cap=False)

def collar_ring(k, color, rad=.012):
    d = k.d
    n = d.jc('Neck')
    hd = d.jc('Head')
    c = n.lerp(hd, .25)
    axis = (hd - n).normalized()
    a = axis.orthogonal().normalized()
    b = axis.cross(a)
    near = [p for p in d.C if abs((p - c).dot(axis)) < .02 and (p - c).length < .18]
    R = sorted((p - c - axis * (p - c).dot(axis)).length for p in near)[int(len(near) * .9)] if near else .08
    pts = [c + (a * math.cos(i / 24 * math.tau) + b * math.sin(i / 24 * math.tau)) * (R + .004) for i in range(25)]
    k.tube(pts, [rad] * 25, color, 'Neck')
    return c, R

def chest_point(d, drop=0.0):
    n = d.jc('Neck')
    near = [p for p in d.C if abs(p[0]) < .03 and abs(p[2] - (n[2] - .05 - drop)) < .025]
    f = max((p[1] for p in near), default=n[1])
    return Vector((0, f + .012, n[2] - .05 - drop))

# ------------------------------------------------------------- as skins
def skin_rei(k, H):
    paint_base(k, k.CLOTH, '#c8102e')
    d = k.pen
    x0, y0, x1, y1 = k.CLOTH
    for r in ([x0, y0, x0 + 56, y1], [x1 - 56, y0, x1, y1], [x0, y1 - 74, x1, y1], [x0, y0, x1, y0 + 34]):
        d.rectangle(r, fill=(250, 248, 240))
    rnd = random.Random(2)
    for _ in range(90):
        x, y = rnd.choice([(rnd.randint(x0 + 6, x0 + 46), rnd.randint(y0, y1 - 14)), (rnd.randint(x1 - 50, x1 - 10), rnd.randint(y0, y1 - 14)),
                           (rnd.randint(x0, x1 - 10), rnd.randint(y1 - 66, y1 - 16))])
        d.ellipse([x, y, x + 7, y + 13], fill=INK)
    k.cape(k.d.jc('Neck')[1] - .01, k.d.torso['f0'] - .04, 1.5, .022, .045)
    c, R = collar_ring(k, '#fbfaf4', .026)
    k.ball(chest_point(k.d, .01), (.028, .014, .028), '#f5b301', 'Spine1')
    k.ball(chest_point(k.d, .01) + Vector((0, .014, 0)), .011, '#d11d48', 'Spine1')
    s = H.w / .085
    base = H.at(0, 0, .004)
    k.loft([(base + Vector((0, 0, z * s)), (r * s, 0, 0), (0, r * s, 0)) for z, r in ((0, .058), (.032, .066))], '#f5b301', 'Head', 24, cap=False)
    k.loft([(base + Vector((0, 0, z * s)), (.063 * s, 0, 0), (0, .063 * s, 0)) for z in (-.006, .005)], '#b45309', 'Head', 24, cap=False)
    k.ball(base + Vector((0, 0, .026 * s)), (.055 * s, .055 * s, .038 * s), '#b91c1c', 'Head', 16)
    for i in range(6):
        a = i / 6 * math.tau + math.pi / 2
        p = base + Vector((math.cos(a) * .064 * s, math.sin(a) * .064 * s, .03 * s))
        tip = p + Vector((math.cos(a) * .01 * s, math.sin(a) * .01 * s, .05 * s))
        k.tube([p, tip], [.017 * s, .002], '#fbbf24', 'Head', 6)
        k.ball(tip, .009 * s, '#fff3b0', 'Head', 8)
        k.ball(base + Vector((math.cos(a) * .066 * s, math.sin(a) * .066 * s, .016 * s)), .009 * s,
               ['#2563eb', '#dc2626', '#16a34a'][i % 3], 'Head', 8)

def skin_cangaceiro(k, H):
    paint_base(k, k.TORSO, '#7a4a24')
    d = k.pen
    for x in range(30, 1024, 90):
        for y in (60, 440):
            star(d, x, y, 22, hexc('#f3d9a4'))
    k.shell(['Spine1', 'LeftShoulder', 'RightShoulder'], .008)
    s = H.w / .085
    c = H.at(0, -.012, -.002)
    # chapéu meia-lua: copa + aba levantada na frente e atrás
    k.loft([(c + Vector((0, 0, z * s)), (r * s, 0, 0), (0, r * .9 * s, 0)) for z, r in ((0, .07), (.045, .062), (.062, .035))], '#8b5a2b', 'Head', 18)
    for sign in (1, -1):
        low, top = [], []
        for i in range(17):
            a = -1 + i / 8
            r = a * .13 * s
            f = sign * (.058 - .02 * a * a) * s
            low.append(c + Vector((r, f, (-.005 - .012 * a * a) * s)))
            top.append(c + Vector((r * .94, f + sign * .018 * s, (.105 - .085 * a * a) * s)))
        k.sheet([low, top], 'Head', color='#8b5a2b')
        k.tube(top, [.0055 * s] * 17, '#f3d9a4', 'Head', 6)
        for x, z in ((0, .055), (-.055, .035), (.055, .035)):
            p = c + Vector((x * s, sign * (.077) * s, z * s))
            for i in range(5):
                a = math.pi / 2 + i * math.tau / 5
                k.tube([p, p + Vector((math.cos(a) * .022, 0, math.sin(a) * .022)) * s], [.006 * s, .001], '#f7e7c0', 'Head', 5)
    for sx in (-1, 1):
        k.tube([H.at(sx * .07, 0, -.02), H.at(sx * .085, .03, -.09), H.at(sx * .06, .05, -.15)], [.005, .005, .004], '#5b3717', 'Head', 5)
    mid = (k.d.torso['f0'] + k.d.torso['f1']) / 2 + .05
    for tilt in (.07, -.07):
        k.band(mid, .016, .04, '#4a2c12', tilt=tilt)
    for i in range(12):
        a = i / 12 * math.tau
        f = mid + math.sin(a) * .07
        r = k.d.side_at(f) + .03
        k.tube([Vector((math.sin(a) * r, f - .015, (k.d.torso['u0'] + k.d.torso['u1']) / 2 + math.cos(a) * r)),
                Vector((math.sin(a) * r, f + .022, (k.d.torso['u0'] + k.d.torso['u1']) / 2 + math.cos(a) * r))], [.008, .006], '#eab308', k.spine_w, 6)
    for sx in (-1, 1):
        k.ball((sx * (k.d.side_at(mid - .08) + .03), mid - .08, k.d.torso['u0'] + .07), (.028, .06, .05), '#6b3f1d', 'Spine')

def tricorn(k, H):
    s = H.w / .085
    c = H.at(0, -.008, .002)
    k.loft([(c + Vector((0, 0, z * s)), (r * s, 0, 0), (0, r * .92 * s, 0)) for z, r in ((-.004, .066), (.05, .062), (.072, .034))], '#17171b', 'Head', 20)
    pts = [(math.cos(a) * .112, math.sin(a) * .112) for a in (math.pi / 2, math.pi / 2 + math.tau / 3, math.pi / 2 + 2 * math.tau / 3)]
    rim = []
    for i in range(3):
        a, b = Vector(pts[i]), Vector(pts[(i + 1) % 3])
        for t in range(8):
            u = t / 8
            p = a.lerp(b, u)
            rim.append(Vector((p.x, p.y, .012 + math.sin(u * math.pi) * .05)))
    rim.append(rim[0])
    k.sheet([[c + Vector((p.x * s, p.y * s, p.z * s)) for p in rim],
             [c + Vector((p.x * .5 * s, p.y * .5 * s, .004 * s)) for p in rim]], 'Head', color='#1f1f26')
    k.tube([c + Vector((p.x * s, p.y * s, p.z * s)) for p in rim], [.006 * s] * len(rim), '#eab308', 'Head', 6)
    k.ball(c + Vector((0, .066 * s, .046 * s)), (.022 * s, .01 * s, .022 * s), '#f4f4ee', 'Head')
    for sx in (-1, 1):
        k.tube([c + Vector((-.035 * s * sx, .075 * s, .012 * s)), c + Vector((.035 * s * sx, .075 * s, .04 * s))], [.006 * s, .006 * s], '#f4f4ee', 'Head', 6)

def eye_pos(k, H, side):
    """ponto na superfície da cabeça onde fica o olho"""
    h = k.d.head
    tu, tf = h['u1'] - (h['u1'] - h['u0']) * .34, h['f0'] + (h['f1'] - h['f0']) * .62
    cand = [c for c, n in zip(k.d.C, k.d.dom) if n == 'Head' and c[0] * side > .02 and abs(c[2] - tu) < .02 and abs(c[1] - tf) < .025]
    if not cand:
        return Vector((side * H.w * .6, tf, tu))
    p = max(cand, key=lambda c: side * c[0] + c[1] * .6)
    return p + Vector((side * .008, .008, 0))

def skin_pirata(k, H):
    paint_base(k, k.TORSO, '#f4efe2')
    d = k.pen
    for y in range(20, 512, 70):
        d.rectangle([0, y, 1024, y + 30], fill=hexc('#b91c1c'))
    k.shell(TORSO, .008)
    tricorn(k, H)
    e = eye_pos(k, H, 1)
    k.ball(e, (.014, .022, .022), '#0c0c0e', 'Head')
    k.tube([e, H.at(.03, .015, .0), H.at(-.075, -.02, -.02)], [.004] * 3, '#0c0c0e', 'Head', 5)
    collar_ring(k, '#dc2626', .017)
    mid = (k.d.torso['f0'] + k.d.torso['f1']) / 2 - .02
    k.band(mid, .016, .045, '#3b2410')
    k.ball((0, mid, k.d.top_at(mid) + .028), (.028, .03, .012), '#f5b301', k.spine_w)

def skin_astronauta(k, H):
    for reg in (k.TORSO, k.LEG):
        paint_base(k, reg, '#eef1f5')
        x0, y0, x1, y1 = reg
        for y in range(y0 + 80, y1, 118):
            k.pen.line([(x0, y), (x1, y)], fill=hexc('#8a93a5'), width=10)
    d = k.pen
    d.ellipse([230, 150, 320, 240], fill=hexc('#1d4ed8'), outline=INK, width=6)
    d.ellipse([704, 150, 794, 240], fill=hexc('#dc2626'), outline=INK, width=6)
    text_back(k, 'CRM-1', '#1d4ed8', 56, .7)
    k.shell(TORSO + HIPS + ARMS + THIGHS, .012)
    k.shell(FOREARMS + SHINS, .012, mode='leg')
    c, R = collar_ring(k, '#aab4c4', .024)
    s = H.w / .085
    hc = H.at(0, .02, -.055)
    # capacete aberto na frente, com aro dourado
    k.ball(hc, (.135 * s, .14 * s, .135 * s), '#f4f6fa', 'Head', 22, keep=lambda v: v.y < .045 * s and v.z > -.09 * s)
    ring = [hc + Vector((math.cos(a) * .128 * s, .045 * s, math.sin(a) * .128 * s)) for a in [i / 26 * math.tau for i in range(27)]]
    k.tube(ring, [.011 * s] * 27, '#f5b301', 'Head', 8)
    k.tube([hc + Vector((-.05 * s, -.02 * s, .13 * s)), hc + Vector((-.05 * s, -.04 * s, .2 * s))], [.006, .004], '#64748b', 'Head', 6)
    k.ball(hc + Vector((-.05 * s, -.04 * s, .205 * s)), .015, '#ef4444', 'Head')
    mid = (k.d.torso['f0'] + k.d.torso['f1']) / 2
    for sx in (-1, 1):
        k.loft([(Vector((sx * .05, mid + f, k.d.top_at(mid) + .045)), (.04, 0, 0), (0, 0, .045)) for f in (-.09, .07)], '#cbd5e1', k.spine_w)
        k.tube([Vector((sx * .05, mid - .09, k.d.top_at(mid) + .045)), Vector((sx * .05, mid - .15, k.d.top_at(mid) + .045))], [.022, .032], '#f97316', k.spine_w)

def skin_selecao(k, H):
    paint_base(k, k.TORSO, '#ffd60a')
    d = k.pen
    d.rectangle([0, 0, 1024, 40], fill=hexc('#15803d'))
    d.rectangle([0, 480, 1024, 512], fill=hexc('#15803d'))
    for x in (260, 764):
        d.rectangle([x - 8, 0, x + 8, 512], fill=hexc('#15803d'))
    text_back(k, '10', '#15803d', 170, .55)
    paint_base(k, k.LEG, '#ffd60a')
    k.shell(TORSO, .009)
    k.shell(ARMS, .009, mode='leg')
    collar_ring(k, '#15803d', .014)
    k.shell(SHINS + FOREARMS, .008, where=lambda c: c[2] < min(p[2] for p in k.d.C) + .14, color='#15803d')
    s = H.w / .085
    k.tube([H.at(math.cos(a) * .082, math.sin(a) * .082 - .005, -.028) for a in [i / 24 * math.tau for i in range(25)]],
           [.012 * s] * 25, '#15803d', 'Head', 6)

def skin_chef(k, H):
    paint_base(k, k.TORSO, '#f8fafc')
    d = k.pen
    for x in (60, 170, 854, 964):
        for y in range(70, 420, 90):
            d.ellipse([x - 18, y - 18, x + 18, y + 18], fill=hexc('#cbd5e1'), outline=INK, width=4)
    for x in (300, 724):
        d.polygon([(x - 60, 180), (x + 60, 180), (x, 330)], fill=hexc('#fbbf24'), outline=INK)
        d.rectangle([x - 66, 162, x + 66, 188], fill=hexc('#c2410c'), outline=INK)
        for px, py in ((-22, 210), (20, 214), (0, 262)):
            d.ellipse([x + px - 13, py - 13, x + px + 13, py + 13], fill=hexc('#dc2626'))
    k.shell(TORSO, .009)
    paint_base(k, k.LEG, '#f8fafc')
    k.shell(ARMS, .009, mode='leg')
    c, R = collar_ring(k, '#dc2626', .016)
    p = chest_point(k.d, .0)
    k.tube([p, p + Vector((.035, .006, -.07))], [.022, .004], '#dc2626', 'Spine1')
    k.tube([p, p + Vector((-.03, .006, -.065))], [.022, .004], '#dc2626', 'Spine1')
    s = H.w / .085
    base = H.at(0, -.005, -.005)
    k.loft([(base + Vector((0, 0, z * s)), (r * s, 0, 0), (0, r * s, 0)) for z, r in ((0, .062), (.075, .058))], '#f8fafc', 'Head', 20)
    k.ball(base + Vector((0, 0, .11 * s)), (.075 * s, .075 * s, .05 * s), '#ffffff', 'Head', 16)
    for i in range(6):
        a = i / 6 * math.tau
        k.ball(base + Vector((math.cos(a) * .05 * s, math.sin(a) * .05 * s, .105 * s)), .042 * s, '#ffffff', 'Head', 12)

def skin_mago(k, H):
    paint_base(k, k.CLOTH, '#5b21b6')
    stars_on(k, k.CLOTH, 34, '#fde047')
    k.cape(k.d.jc('Neck')[1], k.d.torso['f0'] - .03, 1.65, .02, .05)
    collar_ring(k, '#4c1d95', .022)
    k.ball(chest_point(k.d, .0), (.024, .012, .024), '#f5b301', 'Spine1')
    s = H.w / .085
    c = H.at(0, -.008, -.008)
    k.sheet([[c + Vector((math.cos(a) * .125 * s, math.sin(a) * .125 * s, -.004 * s)) for a in [i / 24 * math.tau for i in range(25)]],
             [c + Vector((math.cos(a) * .055 * s, math.sin(a) * .055 * s, .012 * s)) for a in [i / 24 * math.tau for i in range(25)]]], 'Head', color='#4c1d95')
    pts = [c + Vector(p) * s for p in ((0, 0, 0), (0, -.004, .07), (0, -.02, .14), (.01, -.05, .19), (.02, -.09, .2))]
    k.tube(pts, [r * s for r in (.064, .044, .025, .012, .002)], '#5b21b6', 'Head', 18)
    k.loft([(c + Vector((0, 0, z * s)), (.063 * s, 0, 0), (0, .063 * s, 0)) for z in (.008, .03)], '#f5b301', 'Head', 18, cap=False)
    for r, f, u in ((0, .052, .06), (.04, .022, .09), (-.035, .012, .11), (-.05, .01, .05)):
        k.ball(c + Vector((r, f, u)) * s, .012 * s, '#fde047', 'Head', 8)

def feather(k, root, tip, width, color, weight):
    root, tip = Vector(root), Vector(tip)
    d = (tip - root)
    side = d.cross(Vector((0, 1, 0)))
    if side.length < 1e-4:
        side = Vector((1, 0, 0))
    side.normalize()
    rows = []
    for i in range(7):
        t = i / 6
        w = math.sin(math.pi * min(.96, .08 + t * .9)) * width
        p = root + d * t + Vector((0, -.02 * t * t, 0))
        rows.append([p - side * w, p + Vector((0, .006, 0)), p + side * w])
    k.sheet(rows, weight, color=color)
    k.tube([root, root + d * .9], [.0035, .001], '#fef9c3', weight, 5)

def skin_carnaval(k, H):
    cols = ['#16a34a', '#facc15', '#2563eb', '#16a34a', '#facc15', '#2563eb', '#16a34a', '#facc15', '#2563eb']
    s = H.w / .085
    base = H.at(0, -.02, -.01)
    for i, col in enumerate(cols):
        a = -1.35 + i * 2.7 / (len(cols) - 1)
        feather(k, base, base + Vector((math.sin(a) * .2 * s, -.03 * s, math.cos(a) * .2 * s)), .03 * s, col, 'Head')
    band = [H.at(math.sin(a) * .078, math.cos(a) * .07, -.01) for a in [i / 20 * 3.6 - 1.8 for i in range(21)]]
    k.tube(band, [.012 * s] * 21, '#f5b301', 'Head', 8)
    k.ball(H.at(0, .075, .012), .024 * s, '#06b6d4', 'Head')
    mid = k.d.torso['f0'] + .12
    top = k.d.top_at(mid)
    for i in range(11):
        a = -1.4 + i * .28
        feather(k, (math.sin(a) * .05, mid, top - .005), (math.sin(a) * .24, mid - .14, top + math.cos(a) * .22), .034,
                cols[i % 3], k.spine_w)
    c, R = collar_ring(k, '#f5b301', .016)
    p = chest_point(k.d, .02)
    for i, col in enumerate(('#06b6d4', '#16a34a', '#2563eb', '#16a34a', '#06b6d4')):
        k.ball(p + Vector(((i - 2) * .034, -abs(i - 2) * .012, abs(i - 2) * .018)), .017, col, 'Spine1')
    for i, n in enumerate(PAWS):
        j = k.d.jc(n)
        ring = [j + Vector((math.cos(a) * .036, math.sin(a) * .036, .012)) for a in [i2 / 16 * math.tau for i2 in range(17)]]
        k.tube(ring, [.012] * 17, '#f5b301', n, 6)
        for q in range(5):
            a = q / 5 * math.tau
            feather(k, j + Vector((math.cos(a) * .034, math.sin(a) * .034, .012)),
                    j + Vector((math.cos(a) * .085, math.sin(a) * .085, .06)), .016, cols[q % 3], n)

def skin_junino(k, H):
    plaid(k, k.TORSO, '#dc2626', '#7f1d1d', '#111827')
    plaid(k, k.LEG, '#dc2626', '#7f1d1d', '#111827')
    d = k.pen
    for y in range(40, 500, 80):
        d.ellipse([20, y, 44, y + 24], fill=hexc('#f8fafc'), outline=INK, width=4)
    d.rectangle([150, 280, 250, 380], fill=hexc('#2563eb'), outline=INK, width=6)
    k.shell(TORSO, .009)
    k.shell(ARMS, .009, mode='leg')
    collar_ring(k, '#b91c1c', .013)
    brim_hat(k, H, '#e9b949', .062, .072, .14, ragged=True, band='#b91c1c')
    s = H.w / .085
    for i in range(40):
        a = i / 40 * math.tau
        p = H.at(math.cos(a) * .13, math.sin(a) * .13 - .005, -.012)
        k.tube([p, p + Vector((math.cos(a) * .035 * s, math.sin(a) * .035 * s, -.006))], [.0045, .001], '#f4cd6a', 'Head', 4)

def skin_ninja(k, H):
    for reg in (k.TORSO, k.LEG):
        paint_base(k, reg, '#23232b')
    d = k.pen
    d.line([(150, 0), (330, 512)], fill=hexc('#4b4b58'), width=16)
    d.line([(874, 0), (694, 512)], fill=hexc('#4b4b58'), width=16)
    for y in range(640, 896, 40):
        d.line([(0, y), (512, y + 24)], fill=hexc('#55555f'), width=9)
    text_back(k, 'NINJA', '#dc2626', 70, .72)
    k.shell(TORSO + HIPS + ARMS + THIGHS, .008)
    k.shell(FOREARMS + SHINS, .008, mode='leg')
    h = k.d.head
    span = h['u1'] - h['u0']
    k.shell(['Head'], .007, where=lambda c: c[2] < h['u1'] - span * .47 and c[1] > h['f0'] + (h['f1'] - h['f0']) * .45 and c[2] > h['u0'] + span * .12, color='#1b1b22')
    k.shell(['Head', 'Neck'], .006, where=lambda c: c[1] < h['f0'] + (h['f1'] - h['f0']) * .32, color='#23232b')
    s = H.w / .085
    ring = [H.at(math.cos(a) * .082, math.sin(a) * .078, -.026) for a in [i / 26 * math.tau for i in range(27)]]
    k.tube(ring, [.014 * s] * 27, '#dc2626', 'Head', 8)
    for off in (-.02, .025):
        k.tube([H.at(0, -.078, -.026), H.at(off, -.15, -.05), H.at(off * 2.4, -.22, -.04)], [.016, .012, .003], '#dc2626', 'Head', 6)
    k.band((k.d.torso['f0'] + k.d.torso['f1']) / 2 - .05, .014, .04, '#dc2626')

def skin_blindado(k, H):
    for reg in (k.TORSO, k.LEG):
        paint_base(k, reg, '#8d99ab')
        x0, y0, x1, y1 = reg
        for y in range(y0, y1, 100):
            k.pen.line([(x0, y), (x1, y)], fill=INK, width=8)
            k.pen.line([(x0, y + 10), (x1, y + 10)], fill=hexc('#dbe3ee'), width=6)
            for x in range(x0 + 30, x1, 80):
                k.pen.ellipse([x - 9, y + 28, x + 9, y + 46], fill=hexc('#f5b301'), outline=INK, width=3)
    k.shell(TORSO, .012)
    k.shell(ARMS + SHINS + FOREARMS, .01, mode='leg')
    collar_ring(k, '#b45309', .02)
    for n, sx in (('LeftArm', -1), ('RightArm', 1)):
        j = k.d.jc(n)
        side = 1 if j[0] > 0 else -1
        k.ball(j + Vector((side * .03, 0, .03)), (.06, .075, .055), '#64748b', n, 14)
        for i in range(3):
            p = j + Vector((side * .07, -.04 + i * .04, .06))
            k.tube([p, p + Vector((side * .04, 0, .05))], [.016, .001], '#f1f5f9', n, 6)
    mid = (k.d.torso['f0'] + k.d.torso['f1']) / 2
    for i in range(5):
        f = mid - .14 + i * .07
        p = Vector((0, f, k.d.top_at(f) + .01))
        k.tube([p, p + Vector((0, -.02, .065))], [.022, .001], '#f5b301', k.spine_w, 6)
    s = H.w / .085
    c = H.at(0, -.005, -.042)
    k.ball(c, (.096 * s, .1 * s, .075 * s), '#64748b', 'Head', 18, keep=lambda v: v.z > .012 * s)
    k.tube([c + Vector((0, f, math.sqrt(max(0, 1 - (f / (.1 * s)) ** 2)) * .08 * s)) for f in (-.09 * s, -.05 * s, 0, .05 * s, .09 * s)],
           [.012 * s] * 5, '#dc2626', 'Head', 8)

def skin_fenix(k, H):
    for reg in (k.TORSO, k.LEG):
        x0, y0, x1, y1 = reg
        for y in range(y0, y1):
            t = (y - y0) / (y1 - y0)
            k.pen.line([(x0, y), (x1, y)], fill=(255 - int(70 * t), 190 - int(150 * t), 30 + int(40 * t)))
        for row in range((y1 - y0) // 46):
            for i in range(-1, (x1 - x0) // 64 + 1):
                x, y = x0 + i * 64 + (row % 2) * 32, y0 + row * 46
                k.pen.arc([x, y - 20, x + 64, y + 46], 0, 180, fill=hexc('#ffe27a'), width=6)
    k.shell(TORSO, .007)
    collar_ring(k, '#fbbf24', .018)
    flame = ['#ef4444', '#f97316', '#fbbf24', '#fde68a']
    mid = k.d.jc('Spine1')[1]
    for side in (-1, 1):
        root = Vector((side * (k.d.side_at(mid) - .02), mid, k.d.top_at(mid) - .02))
        for i in range(9):
            t = i / 8
            tip = root + Vector((side * (.34 - .12 * t), -.04 - .34 * t, .26 - .22 * t))
            feather(k, root + Vector((side * .01 * i, -.012 * i, 0)), tip, .04, flame[i % 4], k.spine_w)
    tail = k.d.jc('Tail1')
    for i in range(6):
        a = -1 + i * .4
        feather(k, tail, tail + Vector((math.sin(a) * .13, -.16, .06 + math.cos(a) * .08)), .028, flame[i % 3], 'Tail1')
    s = H.w / .085
    for i in range(5):
        a = -.6 + i * .3
        feather(k, H.at(0, -.015, -.01), H.at(math.sin(a) * .1, -.09, .05 + math.cos(a) * .08), .018 * s, flame[i % 4], 'Head')

SKINS = {
    'caramelo_rei': skin_rei, 'caramelo_cangaceiro': skin_cangaceiro, 'caramelo_pirata': skin_pirata,
    'caramelo_astronauta': skin_astronauta, 'caramelo_selecao': skin_selecao, 'caramelo_chef': skin_chef,
    'caramelo_mago': skin_mago, 'caramelo_carnaval': skin_carnaval, 'caramelo_junino': skin_junino,
    'caramelo_ninja': skin_ninja, 'caramelo_novo1': skin_blindado, 'caramelo_novo2': skin_fenix,
}

# ------------------------------------------------------------- miniaturas
def render_thumb(glb, out, dog):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb)
    sc = bpy.context.scene
    for o in list(sc.objects):
        if o.name.startswith('Icosphere'):
            bpy.data.objects.remove(o)
        elif o.type == 'ARMATURE' and o.animation_data:
            o.animation_data_clear()
            for pb in o.pose.bones:
                pb.matrix_basis.identity()
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    pts = []
    for o in sc.objects:
        if o.type == 'MESH':
            ev = o.evaluated_get(dg)
            m = ev.to_mesh()
            pts += [ev.matrix_world @ v.co for v in m.vertices]
            ev.to_mesh_clear()
    # eixos no espaço da cena: (x,y,z) glTF -> (x,-z,y) Blender
    conv = lambda v: Vector((v.x, -v.z, v.y))
    F, U, R = conv(dog.F).normalized(), conv(dog.U).normalized(), conv(dog.R).normalized()
    lo = [min(p.dot(a) for p in pts) for a in (R, F, U)]
    hi = [max(p.dot(a) for p in pts) for a in (R, F, U)]
    center = R * (lo[0] + hi[0]) / 2 + F * (lo[1] + hi[1]) / 2 + U * (lo[2] + hi[2]) / 2
    size = max(hi[2] - lo[2], (hi[1] - lo[1]) * .9)
    view = (F * .78 + R * .6 + U * .28).normalized()
    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
    sc.collection.objects.link(cam)
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = size * 1.12
    cam.location = center + view * 4
    fw = -view
    right = fw.cross(U).normalized()
    cup = right.cross(fw)
    cam.rotation_euler = Matrix((right, cup, -fw)).transposed().to_euler()
    sc.camera = cam
    for o in sc.objects:
        if o.type == 'MESH':
            for slot in o.material_slots:
                nt = slot.material.node_tree
                tex = next((n for n in nt.nodes if n.type == 'TEX_IMAGE'), None)
                if tex:
                    outn = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
                    dif = nt.nodes.new('ShaderNodeBsdfDiffuse')
                    nt.links.new(tex.outputs['Color'], dif.inputs['Color'])
                    nt.links.new(dif.outputs[0], outn.inputs['Surface'])
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = 12
    sc.cycles.use_denoising = False
    sc.render.resolution_x = sc.render.resolution_y = 360
    sc.render.film_transparent = True
    sc.view_settings.view_transform = 'Standard'
    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
    sun.data.energy = 2.4
    sun.rotation_euler = (view + U * .9 - R * .3).to_track_quat('Z', 'Y').to_euler()
    sc.collection.objects.link(sun)
    sc.world = bpy.data.worlds.new('W')
    sc.world.use_nodes = True
    bg = sc.world.node_tree.nodes['Background']
    bg.inputs[0].default_value = (.85, .85, .9, 1)
    bg.inputs[1].default_value = .85
    sc.render.filepath = work('thumb.png')
    bpy.ops.render.render(write_still=True)
    fg = Image.open(work('thumb.png')).convert('RGBA')
    alpha = fg.split()[3].point(lambda a: 255 if a > 60 else 0)
    back = Image.new('RGBA', fg.size, (0, 0, 0, 0))
    back.paste((8, 5, 5, 255), (0, 0), alpha.filter(ImageFilter.MaxFilter(11)))
    back.alpha_composite(fg)
    back.save(out, quality=90)

def generate(ids=None, thumbnails=False):
    # No Blender interativo, preservar a cena aberta e as miniaturas de referência.
    dog = Dog()
    for sid in (ids or list(SKINS)):
        k = Costume(dog)
        SKINS[sid](k, Head(dog))
        k.export(work('costume.json'))
        k.img.convert('RGB').save(work('costume.jpg'), quality=88)
        out = os.path.join(MODELS, sid + '.glb')
        node('merge', work('dog_base.glb'), work('costume.json'), work('costume.jpg'), out)
        if thumbnails: render_thumb(out, os.path.join(THUMBS, sid + '.webp'), dog)
        print('OK', sid, len(k.pos), 'verts', os.path.getsize(out) // 1024, 'KB', flush=True)

if __name__ == '__main__':
    generate(sys.argv[1:], thumbnails=True)
