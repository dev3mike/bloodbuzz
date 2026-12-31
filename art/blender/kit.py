"""Modelling helpers. Shapes are added to one bmesh, each with a material and a vertex colour."""
import bpy, bmesh, math, random
import numpy as np
from mathutils import Vector, Matrix, Euler, noise


class Kit:
    """Collects geometry. UVs are box-projected in metres and scaled per material."""
    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.col = self.bm.loops.layers.float_color.new('Color')
        self.uv = self.bm.loops.layers.uv.new('UVMap')
        self.mats = []
        self.m = Matrix.Identity(4)
        self.stack = []

    # Placement
    def at(self, x=0, y=0, z=0, rz=0, rx=0, ry=0, s=1):
        kit = self
        class Ctx:
            def __enter__(_):
                kit.stack.append(kit.m.copy())
                kit.m = kit.m @ Matrix.LocRotScale(Vector((x, y, z)),
                    Euler((math.radians(rx), math.radians(ry), math.radians(rz))), Vector((s, s, s)))
            def __exit__(_, *a):
                kit.m = kit.stack.pop()
        return Ctx()

    def _mat(self, name):
        if name not in self.mats:
            self.mats.append(name)
        return self.mats.index(name)

    def add(self, verts, faces, mat, col=(1, 1, 1), smooth=True, uvs=None, shade=None):
        """verts in local space. uvs: optional function(local position, local normal) -> (u, v)."""
        mi = self._mat(mat)
        vs = [self.bm.verts.new(self.m @ Vector(v)) for v in verts]
        for f in faces:
            try:
                face = self.bm.faces.new([vs[i] for i in f])
            except ValueError:
                continue
            face.material_index = mi
            face.smooth = smooth
            face.normal_update()
            loc = [Vector(verts[i]) for i in f]
            n = (loc[1] - loc[0]).cross(loc[2] - loc[0]) if len(loc) > 2 else Vector((0, 0, 1))
            ax = max(range(3), key=lambda k: abs(n[k]))
            for l, p in zip(face.loops, loc):
                l[self.uv].uv = uvs(p, n) if uvs else ((p.y, p.z), (p.x, p.z), (p.x, p.y))[ax]
                k = shade(p) if shade else 1
                l[self.col] = (col[0] * k, col[1] * k, col[2] * k, 1)

    # Hard shapes
    def box(self, size, mat, col=(1, 1, 1), bevel=.004, seg=2, c=(0, 0, 0), smooth=True, uvs=None):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        for v in bm.verts:
            v.co = Vector((v.co[i] * size[i] + c[i] for i in range(3)))
        if bevel:
            bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(bevel, min(size) * .45), segments=seg,
                profile=.5, affect='EDGES')
        self._take(bm, mat, col, smooth, uvs)

    def _take(self, bm, mat, col, smooth=True, uvs=None, shade=None):
        bm.verts.index_update()
        self.add([v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], mat, col,
            smooth, uvs, shade)
        bm.free()

    def lathe(self, profile, mat, col=(1, 1, 1), n=32, uvs=None, shade=None, arc=360):
        """profile: (radius, height) from bottom to top."""
        full = arc == 360
        k = n if full else n + 1
        verts = [(r * math.cos(math.radians(arc) * i / n), r * math.sin(math.radians(arc) * i / n), z) for r,
            z in profile for i in range(k)]
        faces = []
        for j in range(len(profile) - 1):
            for i in range(n):
                a, b = j * k + i, j * k + (i + 1) % k
                # Share the centre vertex, so a disc stays one island in the light map.
                if profile[j][0] < 1e-6:
                    faces.append((j * k, b + k, a + k))
                elif profile[j + 1][0] < 1e-6:
                    faces.append((a, b, (j + 1) * k))
                else:
                    faces.append((a, b, b + k, a + k))
        R = max(r for r, _ in profile)
        self.add(verts, faces, mat, col, True, uvs or (lambda p, nn: (math.atan2(p.y, p.x) * R,
            p.z + math.hypot(p.x, p.y))), shade)

    def cyl(self, r, h, mat, col=(1, 1, 1), n=24, bevel=.003, r2=None, c=(0, 0, 0)):
        r2 = r if r2 is None else r2
        b = min(bevel, r * .4, r2 * .4, h * .4)
        with self.at(*c):
            self.lathe([(0, 0), (r - b, 0), (r, b), (r2, h - b), (r2 - b, h), (0, h)], mat, col, n)

    def tube(self, pts, r, mat, col=(1, 1, 1), n=10, taper=None, cap=True):
        P = [Vector(p) for p in pts]
        verts = []
        faces = []
        up = Vector((0, 0, 1))
        for i, p in enumerate(P):
            t = (P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]).normalized()
            if abs(t.dot(up)) > .97:
                up = Vector((1, 0, 0)) if abs(t.x) < .9 else Vector((0, 1, 0))
            a = t.cross(up).normalized()
            b = a.cross(t)
            up = b
            q = r * (taper(i / (len(P) - 1)) if taper else 1)
            verts += [tuple(p + (a * math.cos(2 * math.pi * k / n) + b * math.sin(2 * math.pi * k / n)) * q) for k in range(n)]
        for i in range(len(P) - 1):
            for k in range(n):
                faces.append((i * n + (k + 1) % n, i * n + k, (i + 1) * n + k, (i + 1) * n + (k + 1) % n))
        if cap:
            faces += [tuple(range(n)), tuple(reversed(range((len(P) - 1) * n, len(P) * n)))]
        self.add(verts, faces, mat, col, uvs=lambda p, nn: (p.x + p.y, p.z))

    # Soft shapes
    def cushion(self, size, mat, col=(1, 1, 1), r=.05, puff=.03, cuts=10, dents=(), wrinkle=.004, seed=0,
        c=(0, 0, 0)):
        """A stuffed block. dents: (x, y, radius, depth) pressed into the top."""
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=2)
        bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=cuts, use_grid_fill=True)
        h = Vector(size) / 2
        r = min(r, *(x * .98 for x in h))
        off = Vector((seed * 3.1, seed * 1.7, 0))
        for v in bm.verts:
            u = v.co.copy()
            p = Vector((u[i] * h[i] for i in range(3)))
            q = Vector((max(-(h[i] - r), min(h[i] - r, p[i])) for i in range(3)))
            d = p - q
            d = d.normalized() if d.length > 1e-6 else Vector((0, 0, 0))
            # Keep vertex spacing on flat areas and wrap it around the edges.
            p = q + d * r
            for i in range(3):
                j, k = (i + 1) % 3, (i + 2) % 3
                p[i] += math.copysign(puff, u[i]) * abs(u[i]) ** 3 * (1 - u[j] ** 2) * (1 - u[k] ** 2)
            if u.z > 0:
                for x, y, rad, dep in dents:
                    p.z -= dep * math.exp(-((p.x - x) ** 2 + (p.y - y) ** 2) / rad ** 2) * u.z
            if wrinkle:
                p += d * wrinkle * noise.fractal(p * 7 + off, 1, 2, 3)
            v.co = p + Vector(c)
        self._take(bm, mat, col)

    def sheet(self, fn, nu, nv, mat, col=(1, 1, 1), thick=0, uvs=None, shade=None):
        """A surface from fn(u, v) -> position, u and v from 0 to 1."""
        V = [fn(i / nu, j / nv) for j in range(nv + 1) for i in range(nu + 1)]
        F = [(j * (nu + 1) + i, j * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i + 1,
            (j + 1) * (nu + 1) + i) for j in range(nv) for i in range(nu)]
        if thick:
            n = len(V)
            mesh = bmesh.new()
            vs = [mesh.verts.new(v) for v in V]
            for f in F:
                mesh.faces.new([vs[i] for i in f])
            mesh.normal_update()
            V = V + [tuple(v.co - v.normal * thick) for v in mesh.verts]
            mesh.free()
            edge = [i for i in range(nu + 1)] + [j * (nu + 1) + nu for j in range(1,
                nv + 1)] + [nv * (nu + 1) + i for i in range(nu - 1, -1,
                    -1)] + [j * (nu + 1) for j in range(nv - 1, 0, -1)]
            F = F + [tuple(n + i for i in reversed(f)) for f in F] + [(b, a, a + n, b + n) for a,
                b in zip(edge, edge[1:] + edge[:1])]
        self.add(V, F, mat, col, uvs=uvs, shade=shade)

    def finish(self):
        bmesh.ops.delete(self.bm, geom=[v for v in self.bm.verts if not v.link_faces], context='VERTS')
        me = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(me)
        self.bm.free()
        ob = bpy.data.objects.new(self.name, me)
        bpy.context.scene.collection.objects.link(ob)
        for m in self.mats:
            me.materials.append(bpy.data.materials.get(m) or bpy.data.materials.new(m))
        return ob
