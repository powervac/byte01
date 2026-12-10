# Net tracer for the vector schematic PDF.  usage: python nets.py file.pdf x y [x y ...]  (points in PDF pt)
import sys, math, pymupdf as fitz
from collections import defaultdict
EPS = 0.6
def load(path):
    p = fitz.open(path)[0]
    segs, dots = [], []
    for g in p.get_drawings():
        if g.get('fill') is not None: continue
        items = [it for it in g['items'] if it[0] == 'l']
        r = g['rect']
        if len(items) >= 10 and 3.0 < r.width < 5.0 and 3.0 < r.height < 5.0:
            dots.append(((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2)); continue
        for it in items:
            a, b = it[1], it[2]
            if abs(a.x - b.x) < 1e-3 and abs(a.y - b.y) < 1e-3: continue
            segs.append((a.x, a.y, b.x, b.y))
    return p, segs, dots
def on_seg(px, py, s, eps=EPS):
    x1, y1, x2, y2 = s
    dx, dy = x2 - x1, y2 - y1; L2 = dx * dx + dy * dy
    t = ((px - x1) * dx + (py - y1) * dy) / L2
    if t < -0.001 or t > 1.001: return None
    cx, cy = x1 + t * dx, y1 + t * dy
    return t if math.hypot(px - cx, py - cy) < eps else None
def build(segs, dots):
    n = len(segs); par = list(range(n))
    def f(i):
        while par[i] != i: par[i] = par[par[i]]; i = par[i]
        return i
    def u(a, b): par[f(a)] = f(b)
    grid = defaultdict(list); G = 8
    for i, s in enumerate(segs):
        x0, x1 = sorted((s[0], s[2])); y0, y1 = sorted((s[1], s[3]))
        for gx in range(int(x0 // G) - 1, int(x1 // G) + 2):
            for gy in range(int(y0 // G) - 1, int(y1 // G) + 2): grid[(gx, gy)].append(i)
    dotset = defaultdict(list)
    for d in dots: dotset[(int(d[0] // G), int(d[1] // G))].append(d)
    def neardot(x, y):
        for gx in range(int(x // G) - 1, int(x // G) + 2):
            for gy in range(int(y // G) - 1, int(y // G) + 2):
                for d in dotset[(gx, gy)]:
                    if math.hypot(d[0] - x, d[1] - y) < 1.5: return True
        return False
    for i, s in enumerate(segs):
        for (px, py) in ((s[0], s[1]), (s[2], s[3])):
            for j in grid[(int(px // G), int(py // G))]:
                if j == i: continue
                t = segs[j]
                if math.hypot(t[0] - px, t[1] - py) < EPS or math.hypot(t[2] - px, t[3] - py) < EPS:
                    u(i, j); continue
                tt = on_seg(px, py, t)
                if tt is not None and neardot(px, py): u(i, j)
    # dots joining crossing segments
    for d in dots:
        hits = [j for j in grid[(int(d[0] // G), int(d[1] // G))] if on_seg(d[0], d[1], segs[j], 1.0) is not None]
        for j in hits[1:]: u(hits[0], j)
    return f
def net_of(segs, f, x, y):
    best, bd = None, 1e9
    for i, s in enumerate(segs):
        x1, y1, x2, y2 = s; dx, dy = x2 - x1, y2 - y1; L2 = dx*dx+dy*dy
        if L2 < 16 or (abs(dx) > 0.01 and abs(dy) > 0.01): continue  # skip glyph strokes
        t = max(0, min(1, ((x - x1) * dx + (y - y1) * dy) / L2))
        dd = math.hypot(x - x1 - t * dx, y - y1 - t * dy)
        if dd < bd: bd, best = dd, i
    r = f(best)
    return [segs[i] for i in range(len(segs)) if f(i) == r], bd
def snap(segs, x, y, horiz=None):
    # nearest point on a wire segment (optionally only horizontal/vertical ones)
    best, bd = None, 1e9
    for s in segs:
        if horiz is True and abs(s[1] - s[3]) > 0.01: continue
        if horiz is False and abs(s[0] - s[2]) > 0.01: continue
        x1, y1, x2, y2 = s; dx, dy = x2 - x1, y2 - y1; L2 = dx*dx+dy*dy
        t = max(0, min(1, ((x - x1) * dx + (y - y1) * dy) / L2))
        d = math.hypot(x - x1 - t * dx, y - y1 - t * dy)
        if d < bd: bd, best = d, (x1 + t * dx, y1 + t * dy)
    return best, bd
def draw(page, net, out, pt=None, margin=40, maxw=1800):
    xs = [v for s in net for v in (s[0], s[2])]; ys = [v for s in net for v in (s[1], s[3])]
    r = fitz.Rect(min(xs) - margin, min(ys) - margin, max(xs) + margin, max(ys) + margin)
    zoom = min(4.0, maxw / r.width, 1400 / r.height)
    sh = page.new_shape()
    for s in net: sh.draw_line((s[0], s[1]), (s[2], s[3]))
    sh.finish(color=(1, 0, 0), width=1.6)
    if pt: sh.draw_circle(pt, 3); sh.finish(color=(0, 0, 1), width=1.2)
    sh.commit()
    page.get_pixmap(clip=r, matrix=fitz.Matrix(zoom, zoom)).save(out)
    return r
if __name__ == '__main__' and sys.argv[2] == 'draw':
    # nets.py file.pdf draw x y out.png
    p, segs, dots = load(sys.argv[1]); f = build(segs, dots)
    a = sys.argv[3:]
    for k in range(0, len(a), 3):
        x, y, out = float(a[k]), float(a[k + 1]), a[k + 2]
        pg = fitz.open(sys.argv[1])[0]
        net, bd = net_of(segs, f, x, y)
        r = draw(pg, net, out, (x, y))
        print(out, 'dist', round(bd, 2), 'segs', len(net), 'clip', [round(v) for v in r])
    sys.exit()
if __name__ == '__main__':
    p, segs, dots = load(sys.argv[1])
    f = build(segs, dots)
    a = [float(v) for v in sys.argv[2:]]
    for k in range(0, len(a), 2):
        net, bd = net_of(segs, f, a[k], a[k + 1])
        cnt = defaultdict(int)
        for s in net:
            for pt in ((round(s[0], 1), round(s[1], 1)), (round(s[2], 1), round(s[3], 1))): cnt[pt] += 1
        ends = sorted(pt for pt, c in cnt.items() if c == 1)
        print(f'net @({a[k]},{a[k+1]}) dist={bd:.2f} segs={len(net)} ends={ends}')
