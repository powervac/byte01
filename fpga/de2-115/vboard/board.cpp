// Виртуальная плата DE2-115. Прошивка целиком (верхний уровень byte_de2_115) переведена Verilator из тех же исходников VHDL,
// из которых Quartus собирает .sof. Здесь только то, что снаружи ПЛИС: монитор, клавиатура PS/2, лента, переключатели, светодиоды.
// Запуск без окна:  board.exe --shot кадров файл.bmp SW [клавиши: кадр:код кадр:-код ...]
#ifndef UNICODE
#define UNICODE
#endif
#include <windows.h>
#include <commdlg.h>
#include <atomic>
#include <deque>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#include <cstdio>
#include <cstdlib>
#include <cwctype>
#include <algorithm>
#include <array>
#include <cmath>
#include <shellapi.h>
#include "rec.h"
#include "Vbyte_de2_115.h"
#include "verilated.h"
double sc_time_stamp() { return 0; }
#ifndef OLD
#include "Vmc.h"
// Микрокод Z80 — логика без памяти: ответ зависит только от входов. Считает его сама модель, здесь запоминаются готовые ответы
static const uint64_t *mcode(uint32_t k) {
  struct Line { uint32_t k; uint64_t o[2]; }; static std::vector<Line> tab(1 << 14, Line{~0u, {0, 0}}); static Vmc m;
  Line &l = tab[(k * 0x9E3779B1u) >> 18]; if (l.k != k) { m.k = k; m.eval(); l = {k, {m.lo, m.hi}}; } return l.o;
}
extern "C" unsigned long long mcode_lo(unsigned k) { return mcode(k)[0]; }
extern "C" unsigned long long mcode_hi(unsigned k) { return mcode(k)[1]; }
#endif

static const int VW = 448, VH = 640;
static uint32_t work[VW * VH], shown[VW * VH];
static int shownW = 364, shownH = 572;
static std::mutex mx;
struct KeyByte { int b; uint32_t from; };                     // байт клавиатуры; не раньше кадра from
static std::deque<KeyByte> ps2q;
static std::vector<uint32_t> tapeNew; static std::atomic<bool> tapeSet{false};
static std::atomic<uint32_t> sw{0}, key{15}, ledr{0}, ledg{0}, frames{0};
static std::atomic<bool> quit{false}, tapeOn{false};
static std::atomic<uint64_t> ticks{0};
static std::atomic<int> recWant{0}, recState{0}; static std::atomic<double> recSec{0}; static std::wstring recPath; // запись: 0 нет, 1 идёт, 2 ошибка

// SD-карта в режиме SPI. Образ карты .img или папка: тогда файлы .trd и .scl из неё складываются в том FAT16, запись идёт в сами файлы
struct Card {
  struct File { uint32_t sec, len; std::wstring path; };
  std::vector<uint8_t> img; std::vector<File> files; std::wstring raw;
  std::deque<uint8_t> q; uint8_t cmd[6]; int nc = 0, n = 0, tries = 0; uint8_t in = 0, out = 255; bool idle = true, acmd = false, sck = false, wr = false; std::vector<uint8_t> w; uint32_t at = 0; uint32_t cid = 1;
  static std::vector<uint8_t> rd(const std::wstring &f) { std::vector<uint8_t> v; FILE *h = _wfopen(f.c_str(), L"rb"); if (!h) return v; _fseeki64(h, 0, SEEK_END); v.resize((size_t)_ftelli64(h)); rewind(h); v.resize(fread(v.data(), 1, v.size(), h)); fclose(h); return v; }
  void p16(size_t a, uint32_t v) { img[a] = v; img[a + 1] = v >> 8; }
  void p32(size_t a, uint32_t v) { p16(a, v); p16(a + 2, v >> 16); }
  bool load(const std::wstring &f) {
    size_t dot = f.rfind(L'.'), sl = f.find_last_of(L"\\/"); std::wstring e = dot == f.npos ? L"" : f.substr(dot); for (auto &c : e) c = towlower(c); cid = GetTickCount() | 1;
    if (e == L".img") { img = rd(f); raw = f; return img.size() >= 512; }
    std::wstring dir = sl == f.npos ? L"." : f.substr(0, sl); std::vector<std::wstring> names; WIN32_FIND_DATAW d; HANDLE h = FindFirstFileW((dir + L"\\*").c_str(), &d); if (h == INVALID_HANDLE_VALUE) return false;
    do { std::wstring m = d.cFileName; if (m.size() < 5 || (d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) continue; std::wstring x = m.substr(m.size() - 4); for (auto &c : x) c = towlower(c); if ((x == L".trd" || x == L".scl") && names.size() < 230) names.push_back(m); } while (FindNextFileW(h, &d)); FindClose(h);
    const uint32_t FAT = 1, FS = 64, ROOT = FAT + FS, RN = 4096, DATA = ROOT + RN / 16, SPC = 32; uint32_t clu = 2, ent = 0; img.assign(DATA * 512, 0);
    static const uint8_t bpb[] = {0xEB, 0x3C, 0x90, 'V', 'B', 'O', 'A', 'R', 'D', ' ', ' ', 0, 2, SPC, 1, 0, 1, RN & 255, RN >> 8, 0, 0, 0xF8, FS, 0}; memcpy(img.data(), bpb, sizeof bpb); memcpy(&img[54], "FAT16   ", 8); img[510] = 0x55; img[511] = 0xAA; p16(512, 0xFFF8); p16(514, 0xFFFF);
    for (size_t i = 0; i < names.size(); i++) {
      auto b = rd(dir + L"\\" + names[i]); uint32_t nk = (b.size() + SPC * 512 - 1) / (SPC * 512); if (b.empty() || b.size() > 4000000 || clu + nk > FS * 256) continue;
      char sn[12]; sprintf(sn, "FILE%04d%c%c%c", (int)i, towupper(names[i][names[i].size() - 3]), towupper(names[i][names[i].size() - 2]), towupper(names[i][names[i].size() - 1])); uint8_t sum = 0; for (int k = 0; k < 11; k++) sum = (sum >> 1 | sum << 7) + sn[k];
      std::wstring m = names[i]; int parts = (m.size() + 12) / 13; if (ent + parts + 1 > RN) break; static const int o[13] = {1, 3, 5, 7, 9, 14, 16, 18, 20, 22, 24, 28, 30};
      for (int k = parts; k; k--, ent++) { size_t a = ROOT * 512 + ent * 32; img[a] = k | (k == parts ? 64 : 0); img[a + 11] = 15; img[a + 13] = sum; for (int c = 0; c < 13; c++) { size_t z = (k - 1) * 13 + c; p16(a + o[c], z < m.size() ? m[z] : z == m.size() ? 0 : 0xFFFF); } }
      size_t a = ROOT * 512 + ent++ * 32; memcpy(&img[a], sn, 11); img[a + 11] = 32; p16(a + 26, clu); p32(a + 28, b.size()); files.push_back({DATA + (clu - 2) * SPC, (uint32_t)b.size(), dir + L"\\" + names[i]});
      for (uint32_t k = 0; k < nk; k++) p16(512 + (clu + k) * 2, k + 1 < nk ? clu + k + 1 : 0xFFFF);
      size_t z = img.size(); img.resize(z + nk * SPC * 512); memcpy(&img[z], b.data(), b.size()); clu += nk; }
    p32(32, img.size() / 512); return !files.empty();
  }
  void store() { memcpy(&img[at], &w[1], 512); uint32_t s = at / 512;
    if (!raw.empty()) { FILE *h = _wfopen(raw.c_str(), L"r+b"); if (h) { _fseeki64(h, at, SEEK_SET); fwrite(&img[at], 1, 512, h); fclose(h); } }
    for (auto &f : files) if (s >= f.sec && (uint64_t)(s - f.sec) * 512 < f.len) { FILE *h = _wfopen(f.path.c_str(), L"r+b"); if (h) { uint32_t o = (s - f.sec) * 512; fseek(h, o, SEEK_SET); fwrite(&img[at], 1, std::min<uint32_t>(512, f.len - o), h); fclose(h); } } }
  void byte(uint8_t b) {
    if (wr) { if (w.empty() && b == 255) return; w.push_back(b); if (w.size() == 515) { store(); wr = false; q = {0xE5, 0, 0, 0, 0xFF}; } return; }
    if (!nc && (b & 0xC0) != 0x40) return; cmd[nc++] = b; if (nc < 6) return; nc = 0;
    int c = cmd[0] & 63; uint32_t a = cmd[1] << 24 | cmd[2] << 16 | cmd[3] << 8 | cmd[4]; bool ac = acmd; acmd = false; uint8_t r1 = idle; uint64_t p = (uint64_t)a * 512;
    switch (c) { case 0: idle = true; tries = 0; q = {255, 1}; break; case 8: q = {255, 1, 0, 0, 1, 0xAA}; break; case 55: acmd = true; q = {255, r1}; break; case 41: if (ac && ++tries > 3) idle = false; q = {255, idle}; break;
      case 58: q = {255, r1, 0xC0, 0xFF, 0x80, 0}; break; case 13: case 16: q = {255, 0, 0}; break; case 10: q = {255, 0, 255, 0xFE}; for (int i = 0; i < 18; i++) q.push_back(cid >> (i & 3) * 8); break;
      case 17: if (p + 512 > img.size()) { q = {255, 0x20}; break; } q = {255, 0, 255, 0xFE}; q.insert(q.end(), &img[p], &img[p] + 512); q.push_back(1); q.push_back(2); break;
      case 24: if (p + 512 > img.size()) { q = {255, 0x20}; break; } q = {255, 0}; at = p; wr = true; w.clear(); break; default: q = {255, 4}; }
  }
  bool pins(bool cs, bool ck, bool mosi) {                      // -> уровень DAT0
    if (cs) { q.clear(); nc = n = 0; wr = false; out = 255; sck = ck; return true; }
    if (ck && !sck) { in = in << 1 | mosi; if (++n == 8) { n = 0; byte(in); out = 255; if (!q.empty()) { out = q.front(); q.pop_front(); } } }
    else if (!ck && sck) line = out >> (7 - n) & 1;
    sck = ck; return line; }
  bool line = true;
};
static Card *cardNew = nullptr; static std::atomic<bool> cardSet{false}, cardIn{false};

struct Board {
  std::vector<uint16_t> sram = std::vector<uint16_t>(1 << 20); Card *card = nullptr; uint32_t sdOld = 9;
  void mem() {                                                  // асинхронное ОЗУ платы и гнездо SD
    if (!v.SRAM_WE_N) { uint16_t &x = sram[v.SRAM_ADDR], d = v.SRAM_DQ__out; if (!v.SRAM_LB_N) x = (x & 0xFF00) | (d & 0xFF); if (!v.SRAM_UB_N) x = (x & 0xFF) | (d & 0xFF00); }
    if (!v.SRAM_OE_N) v.SRAM_DQ = sram[v.SRAM_ADDR];
    uint32_t s = (v.SD_DAT__out >> 3 & 1) | v.SD_CLK << 1 | v.SD_CMD << 2; if (s != sdOld) { sdOld = s; v.SD_DAT = 14 | (card ? card->pins(s & 1, s >> 1 & 1, s >> 2 & 1) : 1); }
  }
  Vbyte_de2_115 v; uint64_t t = 0;
  int x = 0, y = 0, maxx = 0; bool hs = true, vs = true, pc = false, bclk = false, line = false;
  int bit = -1, cur = 0; uint32_t ph = 0;                       // PS/2
  int n = 99; bool lr = true; int16_t ain = 0;                  // I2S от кодека
  std::vector<uint32_t> tape; size_t ti = 0; uint32_t tl = 0; bool lvl = false;
  std::deque<KeyByte> *q = &ps2q; bool frame = false; Rec *rec = nullptr;
  Board() { v.KEY = 15; v.PS2_CLK = 1; v.PS2_DAT = 1; v.I2C_SDAT = 0; v.SD_DAT = 15; v.CLOCK_50 = 0; v.eval(); }
  void ps2() {                                                  // бит 80 мкс: 2240 тактов
    if (bit < 0) { if ((t & 1023) || !q) return; std::lock_guard<std::mutex> g(mx); if (q->empty() || (int32_t)(frames - q->front().from) < 0) return; int b = q->front().b; q->pop_front();
      int p = 1; for (int i = 0; i < 8; i++) p ^= b >> i & 1; cur = b << 1 | p << 9 | 1 << 10; bit = 0; ph = 0; }
    if (ph == 0) v.PS2_DAT = bit < 11 ? cur >> bit & 1 : 1;
    if (ph == 560 && bit < 11) v.PS2_CLK = 0;
    if (ph == 1680) v.PS2_CLK = 1;
    if (++ph == 2240) { ph = 0; if (++bit == 13) bit = -1; }
  }
  FILE *hf = nullptr; uint64_t hh = 14695981039346656037ull;    // hash=файл: сумма всех выводов на каждом такте, чтобы сравнивать сборки
  void sum() {
    auto x = [&](uint64_t a) { hh = (hh ^ a) * 1099511628211ull; hh ^= hh >> 29; };
    x(v.LEDR | (uint64_t)v.LEDG << 18 | (uint64_t)v.VGA_R << 27 | (uint64_t)v.VGA_G << 35 | (uint64_t)v.VGA_B << 43 | (uint64_t)(v.VGA_HS | v.VGA_VS << 1 | v.VGA_CLK << 2 | v.VGA_BLANK_N << 3) << 51 | (uint64_t)(v.AUD_XCK | v.AUD_BCLK << 1 | v.AUD_DACLRCK << 2 | v.AUD_DACDAT << 3 | v.I2C_SCLK << 4) << 55);
    x(v.SRAM_ADDR | (uint64_t)v.SRAM_DQ__out << 20 | (uint64_t)(v.SRAM_OE_N | v.SRAM_WE_N << 1 | v.SRAM_LB_N << 2 | v.SRAM_UB_N << 3 | v.SD_CLK << 4 | v.SD_CMD << 5 | (v.SD_DAT__out >> 3 & 1) << 6 | (v.I2C_SDAT__en & 1) << 7) << 36);
    if (!(t & 65535)) fprintf(hf, "%llu %016llx\n", (unsigned long long)t, (unsigned long long)hh);
  }
  void step() {
    ps2(); v.CLOCK_50 = 0; v.eval(); if (hf) sum();             // внешние линии меняются на спаде такта
    v.CLOCK_50 = 1; v.eval(); mem();
    bool b = v.AUD_BCLK;                                        // WM8731: данные АЦП по спаду BCLK
    if (b && !bclk) { if (v.AUD_ADCLRCK != lr) { n = 0; lr = v.AUD_ADCLRCK; } else n++; }
    if (!b && bclk) v.AUD_ADCDAT = (n >= 0 && n < 16 && !lr) ? ain >> (15 - n) & 1 : 0;
    bclk = b; if (rec) rec->i2s(b, v.AUD_DACLRCK, v.AUD_DACDAT);
    if (ti < tape.size()) { if (tl) tl--; else { lvl = !lvl; ain = lvl ? 9000 : -9000; tl = tape[ti++] * 8 - 1; if (ti == tape.size()) { ain = 0; tapeOn = false; } } }
    bool p = v.VGA_CLK, h = v.VGA_HS, s = v.VGA_VS;             // монитор
    if (p && !pc && v.VGA_BLANK_N) { if (x < VW && y < VH) work[y * VW + x] = v.VGA_R << 16 | v.VGA_G << 8 | v.VGA_B; x++; line = true; }
    if (!h && hs) { if (line) { if (x > maxx) maxx = x; y++; } x = 0; line = false; }
    if (!s && vs) {
      if (y > 100) { std::lock_guard<std::mutex> g(mx); memcpy(shown, work, sizeof work); shownW = maxx < VW ? maxx : VW; shownH = y < VH ? y : VH; }
      if (rec && y > 100) rec->frame(t, work, VW, std::min(maxx, VW), std::min(y, VH));
      memset(work, 0, sizeof work); y = 0; maxx = 0; frames++; frame = true;
    }
    pc = p; hs = h; vs = s;
    t++;
  }
};

static std::vector<uint32_t> loadTap(const wchar_t *fn) {        // длительности импульсов в тактах 3,5 МГц
  std::vector<uint32_t> o; FILE *f = _wfopen(fn, L"rb"); if (!f) return o; std::vector<uint8_t> d; int c; while ((c = fgetc(f)) != EOF) d.push_back(c); fclose(f);
  for (size_t i = 0; i + 2 <= d.size();) { size_t n = d[i] | d[i + 1] << 8; i += 2; if (!n || i + n > d.size()) break;
    for (int k = 0; k < (d[i] < 128 ? 8063 : 3223); k++) o.push_back(2168); o.push_back(667); o.push_back(735);
    for (size_t j = 0; j < n; j++) for (int b = 7; b >= 0; b--) { int w = d[i + j] >> b & 1 ? 1710 : 855; o.push_back(w); o.push_back(w); }
    i += n; o.push_back(3500); o.push_back(3500000); }
  return o;
}
static void bmp(const char *fn, int w, int h, const uint32_t *px) {
  BITMAPFILEHEADER a{}; BITMAPINFOHEADER b{}; a.bfType = 0x4d42; a.bfOffBits = sizeof a + sizeof b; a.bfSize = a.bfOffBits + w * h * 4;
  b.biSize = sizeof b; b.biWidth = w; b.biHeight = -h; b.biPlanes = 1; b.biBitCount = 32; FILE *f = fopen(fn, "wb"); if (!f) return;
  fwrite(&a, sizeof a, 1, f); fwrite(&b, sizeof b, 1, f); fwrite(px, 4, (size_t)w * h, f); fclose(f);
}
static void saveBmp(const char *fn) {
  std::vector<uint32_t> o; for (int y = 0; y < shownH; y++) for (int x = 0; x < shownW * 2; x++) o.push_back(shown[y * VW + x / 2]); bmp(fn, shownW * 2, shownH, o.data());
}

static void simThread() {
  Board b;
  auto stop = [&] { if (!b.rec) return; bool ok = b.rec->close(); std::wstring f = b.rec->path; delete b.rec; b.rec = nullptr; recState = ok ? 0 : 2; if (ok && !quit) ShellExecuteW(0, 0, L"explorer.exe", (L"/select,\"" + f + L"\"").c_str(), 0, SW_SHOWNORMAL); };
  while (!quit) {
    if (recWant && !b.rec) { b.rec = new Rec; { std::lock_guard<std::mutex> g(mx); b.rec->path = recPath; } recSec = 0; recState = 1; }
    if (b.rec) { recSec = b.rec->seconds(); if (!recWant || b.rec->bad) { recWant = 0; stop(); } }
    b.v.SW = sw; b.v.KEY = key;
    if (tapeSet.exchange(false)) { std::lock_guard<std::mutex> g(mx); b.tape = tapeNew; b.ti = 0; b.tl = 28000000; tapeOn = !b.tape.empty(); }
    if (cardSet.exchange(false)) { std::lock_guard<std::mutex> g(mx); delete b.card; b.card = cardNew; cardNew = nullptr; cardIn = b.card != nullptr; b.sdOld = 9; }
    for (int i = 0; i < 20000; i++) b.step();
    ledr = b.v.LEDR; ledg = b.v.LEDG; ticks = b.t;
  }
  stop();
}
static void recToggle() {                                      // файл — в папке video рядом с программой
  if (recWant) { recWant = 0; return; } if (recState == 1) return;
  wchar_t e[1024]; GetModuleFileNameW(0, e, 1024); std::wstring d = e; d = d.substr(0, d.find_last_of(L'\\')) + L"\\video"; CreateDirectoryW(d.c_str(), 0); SYSTEMTIME t; GetLocalTime(&t); wchar_t n[64]; swprintf(n, 64, L"\\byte_%04d%02d%02d_%02d%02d%02d.mp4", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond);
  { std::lock_guard<std::mutex> g(mx); recPath = d + n; } recWant = 1;
}

// ---- окно ----
static const int SX = 20, SY = 44, SW_ = 728, SH = 588, BY = SY + SH + 14, CW = 772, CH = BY + 172;
static uint32_t keysDown = 0; static HFONT fS, fB; static double mhz = 0, fps = 0;
static const uint8_t S1[0x59] = {0, 0x76, 0x16, 0x1E, 0x26, 0x25, 0x2E, 0x36, 0x3D, 0x3E, 0x46, 0x45, 0x4E, 0x55, 0x66, 0x0D, 0x15, 0x1D, 0x24, 0x2D, 0x2C, 0x35, 0x3C, 0x43, 0x44, 0x4D, 0x54, 0x5B,
  0x5A, 0x14, 0x1C, 0x1B, 0x23, 0x2B, 0x34, 0x33, 0x3B, 0x42, 0x4B, 0x4C, 0x52, 0x0E, 0x12, 0x5D, 0x1A, 0x22, 0x21, 0x2A, 0x32, 0x31, 0x3A, 0x41, 0x49, 0x4A, 0x59, 0x7C, 0x11, 0x29, 0x58,
  0x05, 0x06, 0x04, 0x0C, 0x03, 0x0B, 0, 0x0A, 0x01, 0x09, 0x77, 0x7E, 0x6C, 0x75, 0x7D, 0x7B, 0x6B, 0x73, 0x74, 0x79, 0x69, 0x72, 0x7A, 0x70, 0x71, 0, 0, 0x61, 0x78, 0x07};
static bool held[512]; static uint32_t nextEv[512];            // короткое нажатие растягивается: модель медленнее руки
static void sendKey(int sc, bool ext, bool up) {               // код набора 1 от Windows -> набор 2, как у клавиатуры PS/2
  if (sc > 0x58 || !S1[sc]) return; int id = sc | (ext ? 256 : 0); if (held[id] == !up) return; held[id] = !up;
  std::lock_guard<std::mutex> g(mx); uint32_t f = frames; if (!ps2q.empty() && (int32_t)(ps2q.back().from - f) > 0) f = ps2q.back().from; if ((int32_t)(nextEv[id] - f) > 0) f = nextEv[id];
  nextEv[id] = f + (up ? 3 : 4); if (ext) ps2q.push_back({0xE0, f}); if (up) ps2q.push_back({0xF0, f}); ps2q.push_back({S1[sc], f});
}
static RECT swRect(int i) { int x = SX + (17 - i) * 41; return {x, BY + 78, x + 24, BY + 118}; }
static RECT keyRect(int i) { int x = SX + (3 - i) * 62; return {x, BY + 136, x + 54, BY + 164}; }
static RECT tapRect() { return {SX + 260, BY + 136, SX + 338, BY + 164}; }
static RECT recRect() { return {SX + 285, 9, SX + 395, 35}; }
static RECT sdRect() { return {SX + 344, BY + 136, SX + 424, BY + 164}; }
static void text(HDC d, int x, int y, const std::wstring &s, COLORREF c, UINT al = TA_LEFT) { SetTextColor(d, c); SetTextAlign(d, al); TextOutW(d, x, y, s.c_str(), (int)s.size()); }
static void box(HDC d, RECT r, COLORREF c) { HBRUSH b = CreateSolidBrush(c); FillRect(d, &r, b); DeleteObject(b); }
// окно любого размера: рисунок CW x CH вписывается в него целиком
struct Fit { float k, x, y; };
static Fit fit(int w, int h) { float k = std::min(w / (float)CW, h / (float)CH); if (k <= 0) k = 1; return {k, (w - CW * k) / 2, (h - CH * k) / 2}; }
// снимок с монитора в пикселях окна: каждая точка — среднее по накрытой площади, поэтому при сжатии строки не пропадают
static void picture(HDC d, Fit z) {
  static std::vector<uint32_t> src(VW * VH), out; int sw0, sh0; { std::lock_guard<std::mutex> g(mx); sw0 = shownW; sh0 = shownH; memcpy(src.data(), shown, sizeof shown); }
  int X = (int)(z.x + z.k * (SX + (SW_ - sw0 * 2) / 2) + .5f), Y = (int)(z.y + z.k * (SY + (SH - sh0) / 2) + .5f), W = (int)(sw0 * 2 * z.k + .5f), H = (int)(sh0 * z.k + .5f); if (W < 1 || H < 1) return;
  struct Cov { int i, n; float w[8]; }; auto map = [](int to, int from) { std::vector<Cov> v(to); float s = from / (float)to; for (int i = 0; i < to; i++) { float a = i * s, b = std::min((i + 1) * s, (float)from); Cov &c = v[i]; c.i = (int)a; c.n = 0; for (int k = c.i; k < b && k < from && c.n < 8; k++) c.w[c.n++] = (std::min(b, k + 1.f) - std::max(a, (float)k)) / (b - a); } return v; };
  auto cx = map(W, sw0), cy = map(H, sh0); out.resize((size_t)W * H);
  for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { float R = .5f, G = .5f, B = .5f; for (int j = 0; j < cy[y].n; j++) for (int i = 0; i < cx[x].n; i++) { float f = cy[y].w[j] * cx[x].w[i]; uint32_t p = src[(cy[y].i + j) * VW + cx[x].i + i]; R += f * (p >> 16 & 255); G += f * (p >> 8 & 255); B += f * (p & 255); }
    out[(size_t)y * W + x] = (uint32_t)std::min(R, 255.f) << 16 | (uint32_t)std::min(G, 255.f) << 8 | (uint32_t)std::min(B, 255.f); }
  BITMAPINFO b{}; b.bmiHeader.biSize = sizeof(BITMAPINFOHEADER); b.bmiHeader.biWidth = W; b.bmiHeader.biHeight = -H; b.bmiHeader.biPlanes = 1; b.bmiHeader.biBitCount = 32;
  XFORM one{1, 0, 0, 1, 0, 0}, t{z.k, 0, 0, z.k, z.x, z.y}; SetWorldTransform(d, &one); SetDIBitsToDevice(d, X, Y, W, H, 0, 0, 0, H, out.data(), &b, DIB_RGB_COLORS); SetWorldTransform(d, &t);
}
static void paint(HDC d, int w0 = CW, int h0 = CH) {
  box(d, {0, 0, w0, h0}, RGB(16, 56, 92)); Fit z = fit(w0, h0); XFORM t{z.k, 0, 0, z.k, z.x, z.y}; SetGraphicsMode(d, GM_ADVANCED); SetWorldTransform(d, &t); SetBkMode(d, TRANSPARENT); SelectObject(d, fB);
  text(d, SX, 12, L"DE2-115 · прошивка byte_de2_115", RGB(255, 255, 255));
  SelectObject(d, fS); wchar_t s[160]; double tm = ticks / 28e6;
  swprintf(s, 160, L"плата %.1f с   кадр %u   %.1f кадр/с   %.0f%% скорости", tm, frames.load(), fps, mhz / 28 * 100); text(d, CW - 20, 16, s, RGB(190, 215, 235), TA_RIGHT);
  { RECT q = recRect(); int st = recState; bool on = st == 1; int c = (int)(recSec * 10); wchar_t b[64]; swprintf(b, 64, on ? L"■ Стоп %d:%02d.%d" : st == 2 ? L"ошибка записи" : L"● Запись видео", c / 600, c / 10 % 60, c % 10);
    box(d, q, on ? RGB(200, 40, 30) : RGB(60, 62, 70)); text(d, (q.left + q.right) / 2, q.top + 5, b, RGB(255, 255, 255), TA_CENTER); }
  box(d, {SX, SY, SX + SW_, SY + SH}, 0);
  picture(d, z);
  uint32_t r = ledr, g = ledg, w = sw;
  for (int i = 0; i < 18; i++) { RECT q = swRect(i); int x = q.left; box(d, {x + 6, BY + 40, x + 18, BY + 54}, r >> i & 1 ? RGB(255, 40, 30) : RGB(70, 14, 14));
    text(d, x + 12, BY + 57, L"R" + std::to_wstring(i), RGB(200, 215, 230), TA_CENTER);
    box(d, q, RGB(20, 20, 24)); bool up = w >> i & 1; box(d, {q.left + 3, up ? q.top + 3 : q.top + 21, q.right - 3, up ? q.top + 19 : q.bottom - 3}, i < 6 ? RGB(235, 235, 235) : RGB(120, 120, 125));
    text(d, x + 12, q.bottom + 1, L"SW" + std::to_wstring(i), RGB(200, 215, 230), TA_CENTER); }
  static const wchar_t *gn[8] = {L"работа", L"PLL", L"лента", L"динамик", L"кодек", L"карта", L"диск", L"меню"};
  for (int i = 0; i < 9; i++) { int x = SX + (8 - i) * 81; box(d, {x, BY + 4, x + 12, BY + 18}, g >> i & 1 ? RGB(60, 255, 70) : RGB(12, 60, 20));
    text(d, x + 16, BY + 3, L"G" + std::to_wstring(i) + (i < 8 ? std::wstring(L" ") + gn[i] : L""), RGB(200, 215, 230)); }
  for (int i = 0; i < 4; i++) { RECT q = keyRect(i); box(d, q, key >> i & 1 ? RGB(60, 62, 70) : RGB(200, 90, 40)); text(d, (q.left + q.right) / 2, q.top + 6, i ? L"KEY" + std::to_wstring(i) : L"Сброс", RGB(255, 255, 255), TA_CENTER); }
  RECT q = tapRect(); box(d, q, tapeOn ? RGB(40, 120, 60) : RGB(60, 62, 70)); text(d, (q.left + q.right) / 2, q.top + 6, tapeOn ? L"играет" : L"лента .tap", RGB(255, 255, 255), TA_CENTER);
  q = sdRect(); box(d, q, cardIn ? RGB(40, 120, 60) : RGB(60, 62, 70)); text(d, (q.left + q.right) / 2, q.top + 6, L"SD-карта", RGB(255, 255, 255), TA_CENTER);
  text(d, SX + 432, BY + 132, L"SW0 48К · SW1 «Пентагон» · SW2 «Совмест.»", RGB(200, 215, 230));
  text(d, SX + 432, BY + 143, L"SW3 моно · SW4 без AY · SW5 без TR-DOS", RGB(200, 215, 230));
  text(d, SX + 432, BY + 154, L"SW0, 1, 5 действуют после сброса (F12) · F11 диски", RGB(200, 215, 230));
}
static void place(HWND h) {                                    // уместить окно на экране (без панели задач)
  RECT a, r{0, 0, CW, CH}; SystemParametersInfoW(SPI_GETWORKAREA, 0, &a, 0); AdjustWindowRect(&r, GetWindowLongW(h, GWL_STYLE), FALSE);
  int ex = r.right - r.left - CW, ey = r.bottom - r.top - CH, W = a.right - a.left, H = a.bottom - a.top; float k = std::min(1.f, std::min((W - ex) / (float)CW, (H - ey) / (float)CH));
  int w = (int)(CW * k) + ex, q = (int)(CH * k) + ey; SetWindowPos(h, 0, a.left + (W - w) / 2, a.top + (H - q) / 2, w, q, SWP_NOZORDER);
}
static LRESULT CALLBACK proc(HWND h, UINT m, WPARAM w, LPARAM l) {
  switch (m) {
  case WM_TIMER: { static uint64_t t0 = 0; static uint32_t f0 = 0; static DWORD m0 = GetTickCount(); DWORD now = GetTickCount();
    if (now - m0 >= 1000) { double s = (now - m0) / 1000.0; mhz = (ticks - t0) / 1e6 / s; fps = (frames - f0) / s; t0 = ticks; f0 = frames; m0 = now; } InvalidateRect(h, 0, FALSE); return 0; }
  case WM_ERASEBKGND: return 1;
  case WM_DISPLAYCHANGE: if (!IsZoomed(h) && !IsIconic(h)) place(h); break;
  case WM_PAINT: { PAINTSTRUCT p; HDC d = BeginPaint(h, &p), c = CreateCompatibleDC(d); RECT q; GetClientRect(h, &q); HBITMAP b = CreateCompatibleBitmap(d, q.right, q.bottom); HGDIOBJ o = SelectObject(c, b); paint(c, q.right, q.bottom); XFORM t{1, 0, 0, 1, 0, 0}; SetWorldTransform(c, &t); BitBlt(d, 0, 0, q.right, q.bottom, c, 0, 0, SRCCOPY); SelectObject(c, o); DeleteObject(b); DeleteDC(c); EndPaint(h, &p); return 0; }
  case WM_KEYDOWN: case WM_SYSKEYDOWN: case WM_KEYUP: case WM_SYSKEYUP:
    if (w == VK_F4 && (GetKeyState(VK_MENU) & 0x8000)) break;
    if (!((m == WM_KEYDOWN || m == WM_SYSKEYDOWN) && (l & 1 << 30))) sendKey(l >> 16 & 255, l >> 24 & 1, m == WM_KEYUP || m == WM_SYSKEYUP); return 0;
  case WM_KILLFOCUS: for (int i = 0; i < 512; i++) if (held[i]) sendKey(i & 255, i > 255, true); return 0;
  case WM_LBUTTONDOWN: { RECT q; GetClientRect(h, &q); Fit z = fit(q.right, q.bottom); POINT p{(int)(((short)LOWORD(l) - z.x) / z.k), (int)(((short)HIWORD(l) - z.y) / z.k)}; for (int i = 0; i < 18; i++) { RECT r = swRect(i); if (PtInRect(&r, p)) sw ^= 1u << i; }
    for (int i = 0; i < 4; i++) { RECT r = keyRect(i); if (PtInRect(&r, p)) { key &= ~(1u << i); SetCapture(h); } }
    RECT r = recRect(); if (PtInRect(&r, p)) recToggle();
    r = tapRect(); if (PtInRect(&r, p)) { wchar_t fn[1024] = L""; OPENFILENAMEW o{}; o.lStructSize = sizeof o; o.hwndOwner = h; o.lpstrFilter = L"TAP\0*.tap\0"; o.lpstrFile = fn; o.nMaxFile = 1024; o.Flags = OFN_FILEMUSTEXIST | OFN_NOCHANGEDIR;
      if (GetOpenFileNameW(&o)) { auto t = loadTap(fn); std::lock_guard<std::mutex> g(mx); tapeNew = t; tapeSet = true; } }
    r = sdRect(); if (PtInRect(&r, p)) { wchar_t fn[1024] = L""; OPENFILENAMEW o{}; o.lStructSize = sizeof o; o.hwndOwner = h; o.lpstrTitle = L"SD-карта: выберите любой .trd или .scl — картой станет вся его папка"; o.lpstrFilter = L"Диски TR-DOS, образ карты\0*.trd;*.scl;*.img\0"; o.lpstrFile = fn; o.nMaxFile = 1024; o.Flags = OFN_FILEMUSTEXIST | OFN_NOCHANGEDIR;
      if (GetOpenFileNameW(&o)) { Card *c = new Card; if (!c->load(fn)) { delete c; c = nullptr; } std::lock_guard<std::mutex> g(mx); delete cardNew; cardNew = c; cardSet = true; } } return 0; }
  case WM_LBUTTONUP: if (key != 15) { static uint64_t k; k = ticks; while (ticks - k < 60000 && !quit) Sleep(1); key = 15; ReleaseCapture(); } return 0;
  case WM_DESTROY: quit = true; PostQuitMessage(0); return 0; }
  return DefWindowProcW(h, m, w, l);
}
static void fonts() {
  fS = CreateFontW(-12, 0, 0, 0, 400, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI"); fB = CreateFontW(-15, 0, 0, 0, 600, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
}
int main(int argc, char **argv) {
  if (argc >= 5 && (std::string(argv[1]) == "--shot" || std::string(argv[1]) == "--ui")) {
    Board b; const char *dump = nullptr; int N = atoi(argv[2]); b.v.SW = atoi(argv[4]); std::vector<std::pair<int, int>> ev; for (int i = 5; i < argc; i++) { int f, c; if (!strncmp(argv[i], "card=", 5)) { b.card = new Card; std::string p = argv[i] + 5; if (!b.card->load(std::wstring(p.begin(), p.end()))) printf("card error\n"); cardIn = true; continue; } if (!strncmp(argv[i], "rec=", 4)) { std::string p = argv[i] + 4; b.rec = new Rec; b.rec->path = std::wstring(p.begin(), p.end()); continue; } if (!strncmp(argv[i], "hash=", 5)) { b.hf = fopen(argv[i] + 5, "w"); continue; } if (!strncmp(argv[i], "sram=", 5)) { dump = argv[i] + 5; continue; } if (sscanf(argv[i], "%d:%d", &f, &c) == 2) ev.push_back({f, c}); }
    DWORD t0 = GetTickCount(); int f = 0; while (f < N) { b.step(); if (b.frame) { b.frame = false; f++; for (auto &e : ev) if (e.first == f) { int c = abs(e.second); if (e.second < 0) ps2q.push_back({0xF0, 0}); ps2q.push_back({c, 0}); } } }
    if (argv[1][2] == 'u') {                                    // снимок всего окна; win=ШxВ — его размер
      int w0 = CW, h0 = CH; for (int i = 5; i < argc; i++) sscanf(argv[i], "win=%dx%d", &w0, &h0);
      sw = b.v.SW; ledr = b.v.LEDR; ledg = b.v.LEDG; ticks = b.t; fonts(); BITMAPINFO bi{}; bi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER); bi.bmiHeader.biWidth = w0; bi.bmiHeader.biHeight = -h0; bi.bmiHeader.biPlanes = 1; bi.bmiHeader.biBitCount = 32;
      void *px; HDC d = CreateCompatibleDC(0); HBITMAP hb = CreateDIBSection(d, &bi, DIB_RGB_COLORS, &px, 0, 0); SelectObject(d, hb); paint(d, w0, h0); GdiFlush(); bmp(argv[3], w0, h0, (uint32_t *)px);
    } else saveBmp(argv[3]);
    if (b.hf) fclose(b.hf); if (b.rec) { bool ok = b.rec->close(); printf("video %s, %.3f s\n", ok ? "ok" : "ERROR", b.rec->seconds()); }
    if (dump) { FILE *h = fopen(dump, "wb"); fwrite(b.sram.data(), 1, 1 << 21, h); fclose(h); }
    double s = (GetTickCount() - t0) / 1000.0; printf("%d frames, %.1f s, %.2f fps, %.1f MHz, LEDR %05x LEDG %03x, %dx%d\n", N, s, N / s, b.t / 1e6 / s, (unsigned)b.v.LEDR, (unsigned)b.v.LEDG, shownW, shownH); return 0;
  }
  // DE2-115.exe [образ.trd|.scl|.img] [кадр:код кадр:-код ...] — окно с картой в гнезде; без списка клавиш диск сам ставится
  // на A (F11, Enter, Esc) и остаётся меню 128
  bool keys = false, img = false;
  for (int i = 1; i < argc; i++) { int f, c; if (sscanf(argv[i], "%d:%d", &f, &c) == 2) { keys = true; std::lock_guard<std::mutex> g(mx); if (c < 0) ps2q.push_back({0xF0, (uint32_t)f}); ps2q.push_back({abs(c), (uint32_t)f}); }
    else { std::string p = argv[i]; Card *k = new Card; if (k->load(std::wstring(p.begin(), p.end()))) { cardNew = k; cardSet = true; img = true; } else delete k; } }
  if (img && !keys) for (auto e : std::vector<std::pair<int, int>>{{30, 120}, {36, -120}, {50, 90}, {54, -90}, {130, 118}, {136, -118}}) { std::lock_guard<std::mutex> g(mx); if (e.second < 0) ps2q.push_back({0xF0, (uint32_t)e.first}); ps2q.push_back({abs(e.second), (uint32_t)e.first}); }
  FreeConsole(); HINSTANCE hi = GetModuleHandle(0); WNDCLASSW c{}; c.lpfnWndProc = proc; c.hInstance = hi; c.lpszClassName = L"de2"; c.hCursor = LoadCursor(0, IDC_ARROW); RegisterClassW(&c);
  fonts();
  DWORD st = WS_OVERLAPPEDWINDOW;
  HWND h = CreateWindowW(L"de2", L"Виртуальная плата DE2-115 — прошивка «Байт»", st, 60, 20, CW, CH, 0, 0, hi, 0); place(h); ShowWindow(h, SW_SHOW); SetForegroundWindow(h); SetTimer(h, 1, 50, 0);
  std::thread t(simThread); MSG m; while (GetMessage(&m, 0, 0, 0)) { DispatchMessage(&m); } quit = true; t.join(); return 0;
}
