#!/usr/bin/env python3
"""Независимая сверка готовой платы (byte_ext128.kicad_pcb) со схемой: сама прослеживает медь от вывода к выводу,
не доверяя именам цепей в файле, и сравнивает с board.json. Заливка земли учитывается отдельно (через DRC KiCad)."""
import json, math, os, re, sys
from collections import defaultdict
os.chdir(os.path.dirname(os.path.abspath(__file__)))
def parse(t):
    st = [[]]
    for m in re.finditer(r'"((?:[^"\\]|\\.)*)"|([()])|([^\s()"]+)', t):
        if m[2] == '(': st.append([])
        elif m[2] == ')': x = st.pop(); st[-1].append(x)
        else: st[-1].append(m[1] if m[1] is not None else m[3])
    return st[0][0]
sub = lambda x, n: next((c for c in x if isinstance(c, list) and c and c[0] == n), None)
f = lambda x, n: [float(v) for v in sub(x, n)[1:] if re.match(r'-?[\d.]+$', str(v))]
pcb = parse(open(sys.argv[1] if len(sys.argv) > 1 else 'byte_ext128.kicad_pcb', encoding='utf-8').read())
want = json.load(open('board.json'))['parts']
items = []                                             # (слои, форма, имя); форма — отрезок с полушириной
pads = {}
for e in pcb:
    if e[0] == 'footprint':
        ref = next(c[2] for c in e if c[0] == 'property' and c[1] == 'Reference'); at = f(e, 'at'); a = math.radians(at[2] if len(at) > 2 else 0)
        for p in (c for c in e if c[0] == 'pad' and c[1]):
            x, y = f(p, 'at')[:2]; X, Y = at[0] + x * math.cos(a) + y * math.sin(a), at[1] - x * math.sin(a) + y * math.cos(a)
            w = min(f(p, 'size')) / 2; pads.setdefault((ref, p[1]), []).append(len(items)); items.append(('*', (X, Y, X, Y), w))
    elif e[0] == 'segment': items.append((sub(e, 'layer')[1], (*f(e, 'start'), *f(e, 'end')), f(e, 'width')[0] / 2))
    elif e[0] == 'via': x, y = f(e, 'at')[:2]; items.append(('*', (x, y, x, y), f(e, 'size')[0] / 2))
def pd(px, py, s):
    x1, y1, x2, y2 = s; dx, dy = x2 - x1, y2 - y1; L = dx * dx + dy * dy
    t = max(0, min(1, ((px - x1) * dx + (py - y1) * dy) / L)) if L else 0
    return math.hypot(px - x1 - t * dx, py - y1 - t * dy)
def dist(a, b):
    o = lambda p, q, r: (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); A, B, C, D = a[:2], a[2:], b[:2], b[2:]
    if o(A, B, C) * o(A, B, D) < 0 and o(C, D, A) * o(C, D, B) < 0: return 0
    return min(pd(*A, b), pd(*B, b), pd(*C, a), pd(*D, a))
par = list(range(len(items)))
def root(i):
    while par[i] != i: par[i] = par[par[i]]; i = par[i]
    return i
near = 9
for i, (l1, s1, w1) in enumerate(items):
    for j in range(i):
        l2, s2, w2 = items[j]
        if l1 != '*' and l2 != '*' and l1 != l2: continue
        d = dist(s1, s2) - w1 - w2
        if d <= 0.001: par[root(i)] = root(j)
grp = defaultdict(set)
for k, ii in pads.items():
    for i in ii: grp[root(i)].add(k)
net = {(r, n): v for r, p in want.items() for n, v in p['pads'].items()}
bad = []
for k in net:
    if k not in pads: bad.append(f'нет вывода {k}')
for g in grp.values():
    names = {net.get(k, f'свободный {k[0]}.{k[1]}') for k in g}
    if len(names) > 1: bad.append(f'замыкание {names}')
byname = defaultdict(set)
for k, v in net.items(): byname[v] |= {root(i) for i in pads.get(k, [])}
split = {n: len(s) for n, s in byname.items() if len(s) > 1}
for n, c in split.items(): bad.append(f'обрыв {n}: {c} частей')
print(f'выводов {len(net)}, цепей {len(byname)}, дорожек и переходов {len(items) - sum(map(len, pads.values()))}, ошибок {len(bad)}'); print(*bad[:20], sep='\n'); sys.exit(bool(bad))
