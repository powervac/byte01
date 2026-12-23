#!/usr/bin/env python3
"""Сверяет build/*.jed (ATF1508AS) с отчётом Quartus: сумма, JTAG, входы каждой ячейки, три слагаемых на шине данных;
и что проекты EPM7128S и ATF1508AS используют одни и те же выводы."""
import os, re, sys
from collections import Counter, defaultdict
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'build')); bad = []
t = open('byte_ext128_atf1508as.jed', errors='replace').read(); N = int(re.search(r'QF(\d+)', t)[1])
fuse = ['0'] * N
for m in re.finditer(r'L(\d+)\s+([01\s]+)\*', t): b = re.sub(r'\s', '', m[2]); a = int(m[1]); fuse[a:a + len(b)] = b
s = sum(int(''.join(fuse[i:i + 8])[::-1], 2) for i in range(0, N, 8)) & 0xffff
if s != int(re.search(r'\*\s*C([0-9A-Fa-f]{4})\*', t)[1], 16): bad.append('контрольная сумма')
if re.search(r'JTAG\) \*\s*L\d+ (\d+)', t)[1] != '1111': bad.append('JTAG выключен')
jed, terms = defaultdict(set), defaultdict(list)
for b, mc in re.findall(r'L\d+\s+([01\s]+)\*\s*NOTE PT \d of MC (\d+)', t):
    z = {i for i, c in enumerate(re.sub(r'\s', '', b)) if c == '0'}; jed[int(mc)] |= z; terms[int(mc)].append(z)
rep = open('byte_ext128_atf.fit.rpt', errors='replace').read(); rpt, out = {}, {}
for lc, i, o in re.findall(r'^;\s+[A-H]\s+; LC(\d+)\s*; ([^;]*);([^;]*);', rep, re.M):
    rpt[int(lc)] = {x.strip() for x in i.split(',')} - {'clk14', ''}; out[int(lc)] = o.strip()
if {32, 48, 96, 112} & set(rpt): bad.append(f'логика за выводами JTAG: {sorted({32, 48, 96, 112} & set(rpt))}')
for lab in range(8):
    mcs = range(16 * lab + 1, 16 * lab + 17); a, b = defaultdict(set), defaultdict(set)
    for mc in mcs:
        for x in rpt.get(mc, ()): a[x].add(mc)
        for i in jed.get(mc, ()): b[i].add(mc)
    ok = False
    for shift in (0, 1):
        p = defaultdict(set)
        for i, m in b.items(): p[(i + shift) // 2] |= m
        ok |= Counter(map(frozenset, p.values())) == Counter(map(frozenset, a.values()))
    print('блок', 'ABCDEFGH'[lab], 'сигналов', len(a), 'совпадает' if ok else 'НЕ совпадает')
    if not ok: bad.append('блок ' + 'ABCDEFGH'[lab]); print('  quartus', sorted(map(sorted, a.values())), '\n  jed', {k: sorted(v) for k, v in b.items()})
dout = [lc for lc, i in rpt.items() if 'rsel' in i and len(i) == 4 and re.fullmatch(r'd\d', out[lc])]
for lc in dout:
    if sorted(map(len, terms[lc])) != [1, 2, 2]: bad.append(f'{out[lc]}: слагаемых {[sorted(z) for z in terms[lc]]}')
print('выходов данных', len(dout))
if len(dout) != 8: bad.append('не нашлись выходы данных')
P = lambda f: {m[1]: m[0] for m in re.findall(r'^(\w+)\s*: (\d+)\s*: (?:input|output|bidir)', open(f, errors='replace').read(), re.M)}
A, B = P('byte_ext128.pin'), P('byte_ext128_atf.pin'); print('выводов', len(A))
if A != B: bad.append('выводы двух проектов расходятся')
print('ошибок', len(bad), *bad, sep='\n  '); sys.exit(bool(bad))
