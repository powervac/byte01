"""Строит плату byte_ext128.kicad_pcb из board.json. Запускать питоном из KiCad: python make_pcb.py [build|finish]
build  — расстановка и .dsn для Freerouting;  finish — принять .ses, залить землю."""
import json, os, re, sys, pcbnew as k
HERE = os.path.dirname(os.path.abspath(__file__)); os.chdir(HERE)
LIB = os.environ.get('KICAD_FP', r'G:\KiCad10\share\kicad\footprints')
mm = k.FromMM; V = lambda x, y: k.VECTOR2I(mm(x), mm(y)); W = H = 100
data = json.load(open('board.json', encoding='utf-8')); parts, label = data['parts'], data['label']
# центр корпуса (x, y) и поворот
POS = {'D1': (38, 37, 0), 'D3': (66.5, 17.6, 0), 'D4': (66.5, 47.6, 0), 'D5': (66.5, 77.6, 0), 'D2': (81.5, 33, 0), 'D6': (30, 77, 90),
 'J1': (3, 40.5, 0), 'J2': (97, 40.5, 0), 'J3': (30, 3, 90), 'J4': (62, 97, 90), 'J5': (15, 97, 90), 'J6': (35, 97, 90), 'J7': (86, 92, 0), 'J8': (84, 66, 90)}
CAPS = {}
exec(open('place.py', encoding='utf-8').read())

def build():
    b = k.BOARD(); b.SetCopperLayerCount(2)
    ds = b.GetDesignSettings(); nc = ds.m_NetSettings.GetDefaultNetclass()
    nc.SetClearance(mm(0.2)); nc.SetTrackWidth(mm(0.25)); nc.SetViaDiameter(mm(0.7)); nc.SetViaDrill(mm(0.35))
    pw = k.NETCLASS('POWER'); pw.SetClearance(mm(0.2)); pw.SetTrackWidth(mm(0.6)); pw.SetViaDiameter(mm(0.9)); pw.SetViaDrill(mm(0.4))
    ds.m_NetSettings.SetNetclass('POWER', pw)
    for n in ('+5V', 'GND'): ds.m_NetSettings.SetNetclassPatternAssignment(n, 'POWER')
    ds.m_CopperEdgeClearance = mm(0.4)
    nets = {}
    for n in sorted({n for p in parts.values() for n in p['pads'].values()}):
        nets[n] = k.NETINFO_ITEM(b, n); b.Add(nets[n])
    for ref, p in parts.items():
        lib, name = p['fp'].split(':'); f = k.FootprintLoad(os.path.join(LIB, lib + '.pretty'), name)
        if not f: raise SystemExit(f'нет корпуса {p["fp"]}')
        f.SetReference(ref); f.SetValue(p['val']); b.Add(f); f.SetFPID(k.LIB_ID(lib, name))
        x, y, r = POS[ref]; f.SetPosition(V(0, 0)); f.SetOrientationDegrees(r)
        bb = k.BOX2I(); first = True
        for pad in f.Pads():
            q = pad.GetBoundingBox(); bb = q if first else bb; bb.Merge(q); first = False
        c = bb.GetCenter(); f.SetPosition(V(x, y) - c)
        seen = set()
        for pad in f.Pads():
            n = p['pads'].get(pad.GetNumber()); seen.add(pad.GetNumber())
            if n: pad.SetNet(nets[n])
        if set(p['pads']) - seen: raise SystemExit(f'{ref}: нет выводов {set(p["pads"]) - seen}')
        f.Value().SetVisible(False)
        t = f.Reference(); t.SetTextSize(V(0.9, 0.9)); t.SetTextThickness(mm(0.14))
        if ref[0] == 'D':
            t.SetPosition(V(x, y) if ref in ('D1', 'D6') else V(x - 0.9, y)); f.Value().SetVisible(True); v = f.Value(); v.SetLayer(k.F_SilkS)
            v.SetTextSize(V(1, 1)); v.SetTextThickness(mm(0.15))
            dx, dy = (0, 2) if ref in ('D1', 'D6') else (0.9, 0); v.SetPosition(V(x + dx, y + dy)); 
            if ref not in ('D1', 'D6'): v.SetTextAngleDegrees(90 - r); t.SetTextAngleDegrees(90 - r)
        elif ref[0] in 'RC': t.SetPosition(V(x + 3.6 if ref in ('C14', 'C15') else x, y - 4.2 if ref == 'C16' else y))
    for x, y in ((4, 4), (96, 4), (4, 96), (96, 96)):
        f = k.FootprintLoad(os.path.join(LIB, 'MountingHole.pretty'), 'MountingHole_3.2mm_M3'); f.SetReference('H'); f.Reference().SetVisible(False); f.Value().SetVisible(False)
        b.Add(f); f.SetPosition(V(x, y)); f.SetAttributes(f.GetAttributes() | k.FP_EXCLUDE_FROM_BOM | k.FP_EXCLUDE_FROM_POS_FILES)
    s = edge = k.PCB_SHAPE(b, k.SHAPE_T_RECT); s.SetStart(V(0, 0)); s.SetEnd(V(W, H)); s.SetLayer(k.Edge_Cuts); s.SetWidth(mm(0.1)); b.Add(s)
    def text(s, x, y, a=0, size=0.9, just=0, layer=k.F_SilkS):
        t = k.PCB_TEXT(b); t.SetText(s); t.SetPosition(V(x, y)); t.SetLayer(layer); t.SetTextSize(V(size, size)); t.SetTextThickness(mm(size * 0.15))
        t.SetTextAngleDegrees(a); t.SetHorizJustify((k.GR_TEXT_H_ALIGN_LEFT, k.GR_TEXT_H_ALIGN_CENTER, k.GR_TEXT_H_ALIGN_RIGHT)[just]); b.Add(t)
    for ref, p in parts.items():
        if not p.get('wires'): continue
        f = b.FindFootprintByReference(ref); f.Reference().SetVisible(False)
        for pad in f.Pads():
            c = pad.GetPosition(); x, y = c.x / 1e6, c.y / 1e6; s = label[p['pads'][pad.GetNumber()]]
            if ref == 'J1': text(s, x + 1.6, y, 0, 0.8)
            elif ref == 'J2': text(s, x - 1.6, y, 0, 0.8, 2)
            elif ref == 'J3': text(s, x, y + 1.6, 90, 0.8, 2)
            else: text(s, x, y - 1.6, 90, 0.8)
    for s, x, y, z in TEXTS: text(s, x, y, 0, z, 1)
    b.Save('byte_ext128.kicad_pcb')
    # трассировщику отдаём контур на 0,5 мм меньше, чтобы дорожки не подходили к краю
    edge.SetStart(V(.5, .5)); edge.SetEnd(V(W - .5, H - .5)); b.Save('route.kicad_pcb')
    b = k.LoadBoard('route.kicad_pcb'); print('dsn', k.ExportSpecctraDSN(b, 'byte_ext128.dsn'))

def routes(b):
    # встроенный ImportSpecctraSES без окна программы зависает, поэтому .ses читается здесь; единица 0,1 мкм
    t = open('byte_ext128.ses', encoding='utf-8').read(); assert '(resolution um 10)' in t
    tok = re.findall(r'"[^"]*"|[()]|[^\s()]+', t[t.index('(network_out'):]); i = 0; net = None
    P = lambda x, y: k.VECTOR2I(round(float(x) * 100), -round(float(y) * 100))
    while i < len(tok):
        if tok[i] == '(' and tok[i + 1] == 'net': net = b.FindNet(tok[i + 2].strip('"')); assert net, tok[i + 2]
        elif tok[i] == '(' and tok[i + 1] == 'path':
            layer, w = b.GetLayerID(tok[i + 2]), max(mm(0.2), round(float(tok[i + 3]) * 100)); j = tok.index(')', i); c = tok[i + 4:j]; c = [P(*c[n:n + 2]) for n in range(0, len(c), 2)]
            for p, q in zip(c, c[1:]):
                s = k.PCB_TRACK(b); s.SetStart(p); s.SetEnd(q); s.SetWidth(w); s.SetLayer(layer); s.SetNet(net); b.Add(s)
        elif tok[i] == '(' and tok[i + 1] == 'via':
            d, h = map(int, re.search(r'_(\d+):(\d+)_um', tok[i + 2]).groups()); v = k.PCB_VIA(b); v.SetPosition(P(tok[i + 3], tok[i + 4])); v.SetWidth(d * 1000); v.SetDrill(h * 1000); v.SetNet(net); b.Add(v)
        i += 1

def finish():
    b = k.LoadBoard('byte_ext128.kicad_pcb'); routes(b)
    for layer in (k.F_Cu, k.B_Cu):
        z = k.ZONE(b); z.SetLayer(layer); z.SetNet(b.FindNet('GND')); o = z.Outline(); o.NewOutline()
        for x, y in ((.5, .5), (W - .5, .5), (W - .5, H - .5), (.5, H - .5)): o.Append(mm(x), mm(y))
        z.SetLocalClearance(mm(0.25)); z.SetMinThickness(mm(0.25)); z.SetThermalReliefGap(mm(0.3)); z.SetThermalReliefSpokeWidth(mm(0.5))
        z.SetIslandRemovalMode(k.ISLAND_REMOVAL_MODE_ALWAYS); b.Add(z)
    k.ZONE_FILLER(b).Fill(b.Zones()); b.Save('byte_ext128_routed.kicad_pcb')
    t = b.GetTracks(); b.BuildConnectivity()
    print('дорожек', sum(x.GetClass() == 'PCB_TRACK' for x in t), 'переходов', sum(x.GetClass() == 'PCB_VIA' for x in t), 'не разведено', b.GetConnectivity().GetUnconnectedCount(False))
(build if sys.argv[1] == 'build' else finish)()
