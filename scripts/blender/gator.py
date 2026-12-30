"""
Jacaré-açu "brutamontes" do Caramelo Run (bpy). Focinho para +Y no Blender (-Z no glTF).
Nós exportados: GatorBody, GatorJaw (pivô na dobradiça), GatorTail1 > GatorTail2.
Uso: python3 scripts/blender/gator.py
"""
import bpy, bmesh, math, os, random, sys
from mathutils import Vector
from PIL import Image, ImageDraw

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'public/models/animais/alligator/alligator.glb')
os.makedirs(os.path.dirname(OUT), exist_ok=True)
S = 1024
INK = (14, 20, 8)
rnd = random.Random(11)

# ---------- textura pintada: metade de cima = couro escamado, faixa de baixo = cores lisas
img = Image.new('RGB', (S, S), (62, 88, 36))
d = ImageDraw.Draw(img)
for y in range(0, 768):
    t = y / 768
    belly = abs((t * 2) - 1)  # u: 0.5 = dorso
for x in range(S):
    u = x / S
    k = abs(u - .5) * 2  # 0 dorso, 1 barriga
    c = (34, 52, 24) if k < .28 else (66, 92, 36) if k < .66 else (176, 164, 92)
    d.line([(x, 0), (x, 768)], fill=c)
for row in range(0, 768, 34):
    for col in range(-1, S // 40 + 1):
        x = col * 40 + (row // 34 % 2) * 20 + rnd.randint(-3, 3)
        k = abs((x + 20) / S - .5) * 2
        dark = (20, 32, 14) if k < .66 else (120, 108, 58)
        hi = (84, 112, 48) if k < .66 else (214, 204, 130)
        d.rounded_rectangle([x, row, x + 36, row + 30], 9, outline=dark, width=4)
        d.line([(x + 8, row + 7), (x + 24, row + 6)], fill=hi, width=3)
for _ in range(60):  # manchas e cicatrizes
    x, y = rnd.randint(150, 870), rnd.randint(0, 740)
    d.ellipse([x, y, x + rnd.randint(14, 34), y + rnd.randint(10, 24)], fill=(22, 34, 15))
for x, y in ((300, 90), (690, 180), (420, 560)):
    for i in range(3):
        d.line([(x + i * 24, y), (x + i * 24 - 30, y + 90)], fill=(188, 150, 118), width=7)
SW = {}
def sw(c):
    if c not in SW:
        SW[c] = len(SW)
        i = SW[c]
        x = i * 96
        d.rectangle([x, 830, x + 95, 930], fill=c)
        d.polygon([(x, 830), (x + 60, 830), (x, 890)], fill=tuple(min(255, int(v * 1.12)) for v in c))
    i = SW[c]
    return (i * 96 + 24, 850, i * 96 + 70, 900)

HIDE, BELLY, DARK, TOOTH, MOUTH, EYE, TONGUE = (58, 84, 32), (170, 158, 88), (24, 36, 16), (244, 236, 204), (122, 22, 34), (250, 190, 12), (196, 70, 86)

class Mesh:
    def __init__(self):
        self.v, self.f, self.uv = [], [], []

    def add(self, verts, faces, uvs):
        base = len(self.v)
        self.v += verts
        for f, u in zip(faces, uvs):
            self.f.append([base + i for i in f])
            self.uv.append(u)

    def loft(self, rings, seg=28, v0=0.0, v1=1.0, color=None, flat_bottom=1.0, flat_top=1.0):
        """rings: [(y, z, rx, rz)] ao longo de Y; u=.5 é o dorso"""
        verts = []
        for y, z, rx, rz in rings:
            for i in range(seg + 1):
                a = i / seg * math.tau - math.pi
                s, c = math.sin(a), math.cos(a)
                sx = math.copysign(abs(s) ** .8, s)
                verts.append(Vector((sx * rx, y, z + c * rz * (flat_bottom if c < 0 else flat_top))))
        faces, uvs = [], []
        n = len(rings)
        def UV(i, k):
            if color:
                x0, y0, x1, y1 = sw(color)
                return ((x0 + x1) / 2 / S, 1 - (y0 + y1) / 2 / S)
            return (i / seg, 1 - (v0 + (v1 - v0) * k / (n - 1)) * 768 / S)
        for k in range(n - 1):
            for i in range(seg):
                a = k * (seg + 1) + i
                faces.append([a, a + 1, a + seg + 2, a + seg + 1])
                uvs.append([UV(i, k), UV(i + 1, k), UV(i + 1, k + 1), UV(i, k + 1)])
        for k in (0, n - 1):
            idx = [k * (seg + 1) + i for i in range(seg)]
            faces.append(idx)
            uvs.append([UV(seg // 2, k)] * seg)
        self.add(verts, faces, uvs)

    def cone(self, base, tip, r, color, seg=6, flat=1.0):
        base, tip = Vector(base), Vector(tip)
        dirv = (tip - base).normalized()
        a = dirv.orthogonal().normalized()
        b = dirv.cross(a)
        x0, y0, x1, y1 = sw(color)
        uv = ((x0 + x1) / 2 / S, 1 - (y0 + y1) / 2 / S)
        verts = [base + (a * math.cos(i / seg * math.tau) * flat + b * math.sin(i / seg * math.tau)) * r for i in range(seg)] + [tip]
        faces = [[i, (i + 1) % seg, seg] for i in range(seg)] + [list(range(seg))]
        self.add(verts, faces, [[uv] * len(f) for f in faces])

    def ball(self, c, r, color, seg=14):
        c = Vector(c)
        rings = []
        for k in range(9):
            ph = -math.pi / 2 + math.pi * k / 8
            rings.append((c.y + r[1] * math.sin(ph), c.z, r[0] * math.cos(ph) + 1e-4, r[2] * math.cos(ph) + 1e-4))
        base = len(self.v)
        self.loft(rings, seg, color=color)
        for i in range(base, len(self.v)):
            self.v[i].x += c.x

body, jaw, tail1, tail2 = Mesh(), Mesh(), Mesh(), Mesh()

# tronco largo e musculoso + pescoço grosso
body.loft([(-1.25, .50, .30, .27), (-.95, .52, .52, .38), (-.5, .55, .70, .47), (0, .56, .74, .50),
           (.45, .56, .72, .49), (.8, .57, .60, .42), (1.1, .60, .52, .36), (1.35, .64, .50, .33)], 32, .2, .7, flat_bottom=.8)
# crânio e maxila superior: focinho largo com a ponta bulbosa
body.loft([(1.25, .68, .50, .28), (1.55, .72, .53, .28), (1.85, .66, .40, .20), (2.3, .63, .30, .14),
           (2.72, .63, .25, .12), (2.98, .65, .29, .13), (3.14, .64, .18, .08)], 28, .7, .95, flat_bottom=.35)
# palato
body.loft([(1.3, .61, .40, .025), (2.2, .59, .25, .025), (2.95, .60, .21, .02)], 14, color=MOUTH)
for s in (-1, 1):
    # arco da sobrancelha bem fechado (cara de mau) + olhos
    body.ball((s * .27, 1.62, .95), (.17, .2, .13), HIDE)
    body.ball((s * .30, 1.76, .97), (.095, .06, .072), EYE)
    body.ball((s * .29, 1.815, .965), (.016, .018, .062), DARK)
    body.cone((s * .46, 1.74, 1.02), (s * .10, 1.90, .99), .072, DARK, 8)
    body.cone((s * .36, 1.56, 1.04), (s * .48, 1.30, 1.16), .07, DARK)
    body.ball((s * .10, 3.02, .77), (.075, .085, .06), DARK)
    # dentes de cima irregulares (os maiores na frente)
    for i in range(12):
        y = 1.55 + i * .132
        w = .46 - (y - 1.55) * .42 if y < 2.1 else .27 - max(0, y - 2.1) * .06
        if y > 2.85:
            w = .28
        big = i in (3, 8, 10)
        body.cone((s * w, y, .62), (s * (w + .025), y + .015, .62 - (.2 if big else .12)), .05 if big else .034, TOOTH)
    # pernas dianteiras e traseiras fortes, com garras
    for yy, sc in ((.78, 1.0), (-.78, 1.1)):
        limb = Mesh()
        pts = [Vector((s * .55, yy, .50)), Vector((s * .98, yy + .04, .34)), Vector((s * 1.05, yy + .2, .08))]
        for p0, p1, r0, r1 in ((pts[0], pts[1], .24 * sc, .15 * sc), (pts[1], pts[2], .15 * sc, .11 * sc)):
            dv = (p1 - p0)
            a = dv.orthogonal().normalized()
            b = dv.normalized().cross(a)
            verts = [p + (a * math.cos(i / 12 * math.tau) + b * math.sin(i / 12 * math.tau)) * r for p, r in ((p0, r0), (p1, r1)) for i in range(12)]
            faces = [[i, (i + 1) % 12, 12 + (i + 1) % 12, 12 + i] for i in range(12)]
            x0, y0, x1, y1 = sw(HIDE)
            body.add(verts, faces, [[((x0 + x1) / 2 / S, 1 - (y0 + y1) / 2 / S)] * 4] * 12)
        body.ball((pts[1].x, pts[1].y, pts[1].z), (.155 * sc, .155 * sc, .15 * sc), HIDE)
        body.ball((s * 1.07, yy + .27, .07), (.17 * sc, .2 * sc, .07), HIDE)
        for t in range(4):
            tx = s * 1.07 + (t - 1.5) * .085
            body.cone((tx, yy + .40, .07), (tx + (t - 1.5) * .04, yy + .60, .02), .04, TOOTH)
# placas de armadura no dorso (duas fileiras grandes)
for i in range(15):
    y = -1.2 + i * .165
    h = .14 + .07 * math.sin(i / 14 * math.pi)
    ztop = .56 + .50 * max(.55, math.sin((i + 2.5) / 19 * math.pi)) * .93
    for s in (-1, 1):
        body.cone((s * .17, y, ztop - .05), (s * .22, y - .09, ztop + h), .08, DARK, 4, .55)
        body.cone((s * .46, y + .06, ztop - .17), (s * .55, y - .01, ztop - .04), .05, DARK, 4, .6)

# mandíbula (coordenadas locais à dobradiça)
HINGE = Vector((0, 1.38, .57))
jaw.loft([(-.12, -.10, .42, .14), (.2, -.12, .47, .15), (.5, -.12, .34, .12), (.95, -.10, .25, .09),
          (1.34, -.08, .21, .08), (1.60, -.07, .24, .085), (1.72, -.06, .13, .05)], 24, .72, .93, flat_top=.3)
jaw.loft([(-.05, -.055, .36, .02), (.85, -.055, .21, .02), (1.62, -.035, .17, .015)], 12, color=MOUTH)
jaw.loft([(.05, -.04, .15, .035), (.75, -.035, .13, .035), (1.3, -.03, .06, .02)], 12, color=TONGUE)
for s in (-1, 1):
    for i in range(11):
        y = .22 + i * .14
        w = max(.19, .43 - y * .26) if y < 1.3 else .22
        big = i in (2, 7, 10)
        jaw.cone((s * w, y, -.05), (s * (w + .02), y + .01, -.05 + (.19 if big else .11)), .046 if big else .03, TOOTH)

# cauda em 2 segmentos, com crista
P1, P2 = Vector((0, -1.15, .50)), Vector((0, -2.2, .40))
tail1.loft([(.12, .02, .36, .30), (-.3, -.01, .31, .28), (-.65, -.05, .24, .24), (-1.05, -.10, .17, .19)], 24, .05, .2)
tail2.loft([(.04, 0, .17, .19), (-.4, -.04, .11, .16), (-.85, -.06, .065, .13), (-1.3, -.06, .012, .05)], 20, 0, .08)
for i in range(6):
    tail1.cone((0, -i * .18, .29 - i * .022), (0, -i * .18 - .1, .46 - i * .028), .09, DARK, 4, .4)
    tail2.cone((0, -i * .19, .17 - i * .018), (0, -i * .19 - .11, .34 - i * .03), .08, DARK, 4, .35)

tex = '/tmp/gator.png'
img.save(tex)
bpy.ops.wm.read_factory_settings(use_empty=True)
mat = bpy.data.materials.new('Gator')
mat.use_nodes = True
tn = mat.node_tree.nodes.new('ShaderNodeTexImage')
tn.image = bpy.data.images.load(tex)
mat.node_tree.links.new(tn.outputs['Color'], mat.node_tree.nodes['Principled BSDF'].inputs['Base Color'])

def obj(name, m, loc, parent=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in m.v], [], m.f)
    uvl = me.uv_layers.new(name='UVMap')
    for fi, poly in enumerate(me.polygons):
        for k, loop in enumerate(poly.loop_indices):
            uvl.data[loop].uv = m.uv[fi][k]
        poly.use_smooth = True
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    try:
        me.set_sharp_from_angle(angle=math.radians(48))
    except Exception:
        pass
    me.materials.append(mat)
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    if parent:
        o.parent = parent[0]
        o.location = Vector(loc) - parent[1]
    else:
        o.location = loc
    return o

root = obj('GatorBody', body, (0, 0, 0))
obj('GatorJaw', jaw, HINGE, (root, Vector((0, 0, 0))))
t1 = obj('GatorTail1', tail1, P1, (root, Vector((0, 0, 0))))
obj('GatorTail2', tail2, P2, (t1, P1))
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_yup=True, export_image_format='JPEG', export_jpeg_quality=88)
print('OK gator', os.path.getsize(OUT) // 1024, 'KB')

if '--preview' in sys.argv:
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = 10
    sc.cycles.use_denoising = False
    sc.render.resolution_x, sc.render.resolution_y = 900, 480
    sc.view_settings.view_transform = 'Standard'
    bpy.data.objects['GatorJaw'].rotation_euler.x = -.45
    cam = bpy.data.objects.new('C', bpy.data.cameras.new('C'))
    sc.collection.objects.link(cam)
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = 6.2
    cam.location = (7, 5.5, 3.6)
    cam.rotation_euler = (Vector((0, .2, .5)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.camera = cam
    sun = bpy.data.objects.new('S', bpy.data.lights.new('S', 'SUN'))
    sun.data.energy = 3
    sun.rotation_euler = (math.radians(40), math.radians(20), math.radians(70))
    sc.collection.objects.link(sun)
    sc.world = bpy.data.worlds.new('W')
    sc.world.use_nodes = True
    sc.world.node_tree.nodes['Background'].inputs[0].default_value = (.35, .55, .65, 1)
    sc.render.filepath = os.path.join(ROOT, '_ref_gator.png')
    bpy.ops.render.render(write_still=True)
