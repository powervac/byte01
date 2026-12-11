"""Проверка формул из byte_nowait.v без симулятора Verilog.

Читает assign и always прямо из файла и гоняет их с моделью шины Z80 и памяти.
Это проверка логики; задержки микросхем не моделируются.

    python3 cpld/check.py
"""
import os, random, re

SRC = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'byte_nowait.v'), encoding='utf-8').read()
SRC = re.sub(r'//.*', '', SRC)

def py(e):
    e = e.strip().replace("1'b1", '1')
    e = re.sub(r'\{8\{~(\w+)\}\}', r'(0 if \1 else 255)', e)
    e = re.sub(r'\{8\{(\w+)\}\}', r'(255 if \1 else 0)', e)
    if '?' in e:
        c, rest = e.split('?', 1)
        a, b = rest.split(':')
        return f'(({a.strip()}) if ({c.strip()}) else ({b.strip()}))'
    return e

comb = [(n, compile(py(e), n, 'eval')) for n, e in re.findall(r'assign\s+(\w+)\s*=\s*(.*?);', SRC)]
seq = {'posedge': [], 'negedge': []}
for edge, cond, n, e in re.findall(r'always @\((posedge|negedge) clk14\)\s*(?:if \((\w+)\)\s*)?(\w+)\s*<=\s*(.*?);', SRC):
    seq[edge].append((cond, n, compile(py(e), n, 'eval')))
delays = re.findall(r'lcell \w+ \(\.in\((\w+)\), \.out\((\w+)\)\);', SRC)
assert len(comb) >= 15 and len(seq['posedge']) == 4 and len(seq['negedge']) == 1 and len(delays) == 2

def settle(s):
    for _ in range(6):
        for src, dst in delays:
            s[dst] = s[src]
        for n, c in comb:
            s[n] = eval(c, {}, s) & (255 if n == 'q' else 1)

def clock(s, edge):
    new = {n: eval(c, {}, s) & 1 for cond, n, c in seq[edge] if not cond or s[cond]}
    s.update(new)
    settle(s)

def program():
    ops = [('nop', 1)]
    for _ in range(60):
        ops.append(random.choice([('m1', 4), ('rd', 3), ('wr', 3), ('nop', random.randint(1, 5))]))
    return ops + [('nop', 3)]

def bus(ops):
    n = sum(length for _, length in ops)
    sig = {k: [1] * (4 * n) for k in ('n_mreq', 'n_rd', 'n_rfsh', 'n_vsel')}
    samples, writes, t = {}, [], 0
    for kind, length in ops:
        b = 4 * t
        def low(name, a, z):
            for k in range(b + a, b + z):
                sig[name][k] = 0
        if kind != 'nop':
            low('n_vsel', 0, 4 * length)
        if kind == 'm1':
            low('n_mreq', 3, 8); low('n_rd', 3, 8); low('n_rfsh', 8, 16); low('n_mreq', 11, 15)
            samples[b + 8] = t + 1
        elif kind == 'rd':
            low('n_mreq', 3, 11); low('n_rd', 3, 11)
            samples[b + 10] = t + 1
        elif kind == 'wr':
            low('n_mreq', 3, 11)
            writes.append(t + 1)
        t += length
    return n, sig, samples, writes

def run_pentagon():
    n, sig, samples, writes = bus(program())
    s = dict.fromkeys(['k26', 'k32', 'k26h', 'cpu', 'tg', 'q', 'md', 'row47', 'ras0', 'cas0', 'we0',
                       'd47a', 'd47', 'lat_attr', 'lat_pix', 'old_ras', 'old_cas', 'old_we', 'old_20',
                       'old_24', 'old_n24', 'old_blk', 'le', 'sel20', 'sel24', 'blk'], 0)
    s.update(mode=1, cpuclk=0, n_mreq=1, n_rd=1, n_rfsh=1, n_vsel=1, tail=0, strobe=0, arb=0, req=0, vid=1)
    settle(s)
    bad, done_writes, video = [], [], []
    for k in range(4 * n):
        for half in (0, 1):
            before = (s['cas0'], s['lat_attr'], s['lat_pix'])
            if half == 0:
                clock(s, 'posedge')
                s['cpuclk'] = 1 if k % 4 < 2 else 0
                for name in sig:
                    s[name] = sig[name][k]
                settle(s)
                if k in samples and s['q'] != samples[k] % 256:
                    bad.append(('read late or wrong', k, s['q'], samples[k] % 256))
            else:
                clock(s, 'negedge')
            s['row47'] = s['ras0']
            settle(s)
            t = k // 4
            if before[0] and not s['cas0']:
                if s['ras0']:
                    bad.append(('CAS without RAS', k))
                if not s['we0']:
                    done_writes.append(t)
            # memory output carries the number of the T-state while CAS is low
            s['md'] = t % 256 if not s['cas0'] else 0xff - t % 256
            settle(s)
            for strobe, was, tg in (('lat_attr', before[1], 0), ('lat_pix', before[2], 1)):
                if not was and s[strobe]:
                    video.append((t, tg))
                    if before[0]:
                        bad.append(('video latch after CAS ended', k))
                    if not s['sel20'] or s['sel24'] != tg:
                        bad.append(('video latch with wrong address', k))
        if not s['blk']:
            bad.append(('contention not disabled', k))
    if done_writes != writes:
        bad.append(('writes differ', len(done_writes), len(writes)))
    for a in range(2, n - 8, 4):
        got = {tg for t, tg in video if a <= t < a + 4}
        if got != {0, 1}:
            bad.append(('video starved', a, got))
    return bad, len(samples), len(writes)

def run_normal():
    names = ['old_ras', 'old_cas', 'old_we', 'old_20', 'old_24', 'old_n24', 'old_blk']
    outs = ['ras0', 'cas0', 'we0', 'sel20', 'sel24', 'lat_pix', 'blk']
    pairs = [('old_ras', 'ras0'), ('old_cas', 'cas0'), ('old_we', 'we0'), ('old_20', 'sel20'),
             ('old_24', 'sel24'), ('old_24', 'lat_attr'), ('old_n24', 'lat_pix'), ('old_blk', 'blk')]
    bad = 0
    for _ in range(3000):
        s = {k: random.randint(0, 1) for k in names + outs + ['cpuclk', 'n_mreq', 'n_rd', 'n_rfsh', 'n_vsel',
             'row47', 'k26', 'k32', 'k26h', 'cpu', 'tg', 'lat_attr', 'd47a', 'd47', 'le', 'arb', 'req',
             'vid', 'strobe', 'tail']}
        s.update(mode=0, md=random.randint(0, 255), q=random.randint(0, 255))
        settle(s)
        bad += any(s[a] != s[b] for a, b in pairs) or s['q'] != s['md']
    return bad

random.seed(1)
total, reads, wr = [], 0, 0
for _ in range(500):
    bad, r, w = run_pentagon()
    total += bad; reads += r; wr += w
print(f'режим «Пентагон»: чтений {reads}, записей {wr}, нарушений {len(total)}')
for b in total[:8]:
    print('  ', b)
normal = run_normal()
print(f'обычный режим: отличий от прямого прохода {normal}')
raise SystemExit(1 if total or normal else 0)
