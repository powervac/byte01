// Запись видео MP4 (H.264 + AAC, кодеры самой Windows). Время кадров и звука берётся из тактов платы, а не с часов ПК:
// модель может считать сколь угодно медленно, готовый ролик идёт со скоростью настоящего компьютера.
#pragma once
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <mferror.h>
struct Rec {
  static constexpr double CLK = 28e6; static constexpr int RATE = 48000;
  IMFSinkWriter *w = nullptr; DWORD vs = 0, as = 0; int W = 0, H = 0; bool bad = false, live = false; uint64_t t0 = 0, last = 0, aout = 0; std::wstring path;
  std::vector<int16_t> pcm; double acc[2] = {0, 0}, fill = 0; // пересчёт 54687,5 Гц кодека в 48000: среднее по времени
  int sh = 0, nb = 99, cur[2] = {0, 0}; bool lr = true, bclk = false;
  static LONGLONG hns(uint64_t t) { return (LONGLONG)(t / CLK * 1e7 + .5); }
  bool ok(HRESULT h) { if (FAILED(h)) bad = true; return !bad; }
  bool open(int width, int height) {
    W = width & ~1; H = height & ~1; IMFAttributes *a = nullptr; IMFMediaType *o = nullptr, *i = nullptr;
    ok(CoInitializeEx(0, COINIT_MULTITHREADED) == RPC_E_CHANGED_MODE ? S_OK : S_OK); ok(MFStartup(MF_VERSION, MFSTARTUP_LITE));
    if (ok(MFCreateAttributes(&a, 1))) { a->SetUINT32(MF_SINK_WRITER_DISABLE_THROTTLING, 1); ok(MFCreateSinkWriterFromURL(path.c_str(), 0, a, &w)); }
    auto video = [&](IMFMediaType *m, const GUID &f) { m->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video); m->SetGUID(MF_MT_SUBTYPE, f); MFSetAttributeSize(m, MF_MT_FRAME_SIZE, W, H); MFSetAttributeRatio(m, MF_MT_FRAME_RATE, 50, 1); MFSetAttributeRatio(m, MF_MT_PIXEL_ASPECT_RATIO, 1, 1);
      m->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive); m->SetUINT32(MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT601); m->SetUINT32(MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235); };
    auto audio = [&](IMFMediaType *m, const GUID &f) { m->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Audio); m->SetGUID(MF_MT_SUBTYPE, f); m->SetUINT32(MF_MT_AUDIO_BITS_PER_SAMPLE, 16); m->SetUINT32(MF_MT_AUDIO_SAMPLES_PER_SECOND, RATE); m->SetUINT32(MF_MT_AUDIO_NUM_CHANNELS, 2); };
    if (!bad && ok(MFCreateMediaType(&o)) && ok(MFCreateMediaType(&i))) { video(o, MFVideoFormat_H264); o->SetUINT32(MF_MT_AVG_BITRATE, 8000000); video(i, MFVideoFormat_NV12); ok(w->AddStream(o, &vs)) && ok(w->SetInputMediaType(vs, i, 0)); }
    if (o) o->Release(); if (i) i->Release(); o = i = nullptr;
    if (!bad && ok(MFCreateMediaType(&o)) && ok(MFCreateMediaType(&i))) { audio(o, MFAudioFormat_AAC); o->SetUINT32(MF_MT_AUDIO_AVG_BYTES_PER_SECOND, 24000); audio(i, MFAudioFormat_PCM); i->SetUINT32(MF_MT_AUDIO_BLOCK_ALIGNMENT, 4); i->SetUINT32(MF_MT_AUDIO_AVG_BYTES_PER_SECOND, RATE * 4); ok(w->AddStream(o, &as)) && ok(w->SetInputMediaType(as, i, 0)); }
    if (o) o->Release(); if (i) i->Release(); if (a) a->Release();
    return !bad && ok(w->BeginWriting());
  }
  template <class F> void sample(DWORD stream, DWORD len, LONGLONG at, LONGLONG dur, F put) {
    IMFMediaBuffer *b = nullptr; IMFSample *s = nullptr; BYTE *p;
    if (ok(MFCreateMemoryBuffer(len, &b)) && ok(b->Lock(&p, 0, 0))) { put(p); b->Unlock(); b->SetCurrentLength(len); if (ok(MFCreateSample(&s))) { s->AddBuffer(b); s->SetSampleTime(at); s->SetSampleDuration(dur); ok(w->WriteSample(stream, s)); } }
    if (s) s->Release(); if (b) b->Release();
  }
  void i2s(bool b, bool l, bool d) {                            // выводы платы к кодеку: бит читается по фронту BCLK, первый — через такт после LRCK
    if (b && !bclk) { if (l != lr) { lr = l; nb = 0; sh = 0; } else if (nb < 16) { sh = sh << 1 | d; if (++nb == 16) { cur[l] = (int16_t)sh; if (l && live) pair(); } } } bclk = b; }
  void pair() {                                                 // отсчёт кодека длится 512 тактов
    double left = 512 * RATE / CLK; while (left > 0) { double k = std::min(left, 1 - fill); acc[0] += cur[0] * k; acc[1] += cur[1] * k; fill += k; left -= k; if (fill > 1 - 1e-9) { for (double &x : acc) { pcm.push_back((int16_t)std::lround(x)); x = 0; } fill = 0; } } }
  void frame(uint64_t t, const uint32_t *px, int stride, int sw, int sh_) { // конец кадра; первый вызов только запускает отсчёт
    if (bad) return; if (!live) { if (!open(sw * 2, sh_)) return; live = true; t0 = last = t; return; }
    int ox = (W / 2 - sw) / 2, oy = (H - sh_) / 4 * 2; auto at = [&](int x, int y) -> uint32_t { x -= ox; y -= oy; return x < 0 || y < 0 || x >= sw || y >= sh_ ? 0 : px[y * stride + x]; };
    sample(vs, W * H * 3 / 2, hns(last - t0), hns(t - t0) - hns(last - t0), [&](BYTE *p) { // точка экрана — 2 x 2 точки ролика, цвет не размывается
      auto c = [](uint32_t v, int k) { return (int)(v >> k & 255); }; BYTE *u = p + W * H;
      for (int y = 0; y < H; y++) for (int x = 0; x < W / 2; x++) { uint32_t v = at(x, y); int r = c(v, 16), g = c(v, 8), b = c(v, 0); p[y * W + x * 2] = p[y * W + x * 2 + 1] = (66 * r + 129 * g + 25 * b + 4224) >> 8;
        if (!(y & 1)) { BYTE *q = u + y / 2 * W + x * 2; q[0] = (-38 * r - 74 * g + 112 * b + 32896) >> 8; q[1] = (112 * r - 94 * g - 18 * b + 32896) >> 8; } } });
    last = t; if (size_t n = pcm.size() / 2) { auto h = [](uint64_t k) { return (LONGLONG)(k * 10000000 / RATE); }; sample(as, n * 4, h(aout), h(aout + n) - h(aout), [&](BYTE *p) { memcpy(p, pcm.data(), n * 4); }); aout += n; pcm.clear(); }
  }
  double seconds() const { return (last - t0) / CLK; }
  bool close() { if (w) { if (live && last > t0) ok(w->Finalize()); w->Release(); w = nullptr; } return live && last > t0 && !bad; }
};
