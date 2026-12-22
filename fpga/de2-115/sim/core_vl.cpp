// Ядро byte_core (GHDL -> Verilator) проходит сеанс TR-DOS из sim/dos.js: каждая выборка команды сверяется с журналом эмулятора,
// в конце — образы дисков.  core.exe папка
#include "Vbyte_core.h"
#include "verilated.h"
#include <cstdio>
#include <vector>
#include <string>
double sc_time_stamp() { return 0; }
static std::vector<uint8_t> rd(std::string f) { std::vector<uint8_t> v; FILE *h = fopen(f.c_str(), "rb"); if (!h) return v; fseek(h, 0, 2); v.resize(ftell(h)); rewind(h); fread(v.data(), 1, v.size(), h); fclose(h); return v; }
struct Key { int f, r, b, l; };
int main(int argc, char **argv) {
  std::string d = argv[1]; setvbuf(stdout, 0, _IONBF, 0); auto ref = rd(d + "/ref.bin"), mem = rd(d + "/sram0.bin"), want = rd(d + "/sram1.bin"); const uint32_t *R = (uint32_t *)ref.data(); size_t n = ref.size() / 8, i = 0;
  int m, ca, cb, fr, nk; FILE *h = fopen((d + "/run.txt").c_str(), "r"); fscanf(h, "%d%d%d%d%d", &m, &ca, &cb, &fr, &nk); std::vector<Key> k(nk); for (auto &x : k) fscanf(h, "%d%d%d%d", &x.f, &x.r, &x.b, &x.l); fclose(h);
  Vbyte_core v; v.reset = 1; v.m128 = m; v.pent = 0; v.compat = 0; v.kbd = ~0ull; v.joy = 0; v.ear = 0; v.pause = 0; v.beta = 1; v.dosrst = 1; v.nca = ca; v.ncb = cb; v.st_load = 1; for (int j = 0; j < 7; j++) v.st_cpu[j] = 0; v.st_io = 0x400 | (m ? 0x80 : 0); v.fm_ack = 0; v.clk = 0; v.eval();
  int f = -1, w = 0; uint32_t px = 0; bool id = false, md = true, start = false; /* id = false: ждать настоящего спада INT */ size_t bad = 0, writes = 0; FILE *o = fopen((d + "/result.txt").c_str(), "w");
  while (f < fr) {
    bool ce = v.ce7, in = v.t_int, m1 = v.t_m1; uint32_t a = v.t_a;             // значения перед фронтом, как в tb_core
    if (v.fm_ack) { v.fm_ack = 0; w = 0; } else if (v.fm_req && ++w == 5) { uint32_t p = v.fm_a; if (v.fm_we) { mem[p] = v.fm_d; writes++; } else v.fm_q = mem[p]; v.fm_ack = 1; }
    if (ce) px++;
    if (!in && id) { f++; if (f == 0) { start = true; px = 0; } uint64_t q = ~0ull; for (auto &x : k) if (f >= x.f && f < x.f + x.l) q &= ~(1ull << (x.r * 8 + x.b)); v.kbd = q; }
    id = in;
    if (f >= 0 && f < fr && !m1 && md && i < n) { if (!bad && (R[i * 2] != px || R[i * 2 + 1] != a)) { bad = i + 1; for (size_t j = i > 6 ? i - 6 : 0; j < i + 2; j++) fprintf(o, "  эмулятор %u:%04x\n", R[j * 2], R[j * 2 + 1]); fprintf(o, "  прошивка %u:%04x кадр %d\n", px, a, f); if (argc < 3) break; } i++; }
    md = m1; v.clk = 1; v.eval(); if (start) { v.reset = 0; v.st_load = 0; start = false; } v.clk = 0; v.eval();
  }
  size_t diff = 0; for (size_t j = 0; j < mem.size(); j++) diff += mem[j] != want[j];
  fprintf(o, "%s: команд совпало %zu из %zu, записано на диск байт %zu, образы %s\n", d.c_str(), bad ? bad - 1 : i, n, writes, diff ? "РАЗЛИЧАЮТСЯ" : "совпали"); if (diff) fprintf(o, "  различий %zu\n", diff); fclose(o); return 0;
}
