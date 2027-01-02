#include "recordings.h"
#include <cstring>

namespace tennis::body {

const char* const kKindNames[kKinds] = {"forehand", "backhand", "serve", "ready", "idle", "smash", "fvolley", "bvolley", "slice", "chop"};

Moment::Moment() {
    fill(0);
    for (int q : {kHips, kChest, kHead, kRacket}) (*this)[q + 3] = 1;
    for (int s : {0, 1}) (*this)[kArm[s] + 1] = (*this)[kArm[s] + 4] = -1, (*this)[kKnee[s] + 2] = 1;
    (*this)[2] = 1;
}

namespace {
void blendQ(Moment& a, const Moment& b, int o, double t) {
    double d = 0;
    for (int i = o; i < o + 4; ++i) d += a[i] * b[i];
    const double s = d < 0 ? -1 : 1;
    d = 0;
    for (int i = o; i < o + 4; ++i) a[i] += (b[i] * s - a[i]) * t, d += a[i] * a[i];
    d = 1 / std::sqrt(d > 0 ? d : 1);
    for (int i = o; i < o + 4; ++i) a[i] *= d;
}
void blendDir(Moment& a, const Moment& b, int o, double t) {
    double d = 0;
    for (int i = o; i < o + 3; ++i) a[i] += (b[i] - a[i]) * t, d += a[i] * a[i];
    d = 1 / std::sqrt(d > 0 ? d : 1);
    for (int i = o; i < o + 3; ++i) a[i] *= d;
}
void blendOne(Moment& a, const Moment& b, int o, double t) { a[o] += (b[o] - a[o]) * t; }

struct Reader {
    const uint8_t *p, *end;
    bool ok = true;
    void bytes(void* to, size_t n) {
        if (size_t(end - p) < n) { ok = false; std::memset(to, 0, n); return; }
        std::memcpy(to, p, n);
        p += n;
    }
    template <class T> T get() { T v; bytes(&v, sizeof v); return v; }
    template <class T> void list(std::vector<T>& to, size_t n) {
        if (size_t(end - p) < n * sizeof(T)) { ok = false; to.clear(); return; }
        to.resize(n);
        bytes(to.data(), n * sizeof(T));
    }
};
}  // namespace

void blend(Moment& a, const Moment& b, double u, double l) {
    if (u > 0) {
        for (int q : {kChest, kHead, kRacket}) blendQ(a, b, q, u);
        for (int s : {0, 1}) blendDir(a, b, kArm[s], u), blendDir(a, b, kArm[s] + 3, u);
        blendOne(a, b, kTwo, u), blendOne(a, b, kGrip, u);
    }
    if (l > 0) {
        for (int i : {0, 1, 2}) blendOne(a, b, i, l);
        blendQ(a, b, kHips, l);
        for (int s : {0, 1}) {
            const int f = kFoot[s];
            blendDir(a, b, kKnee[s], l);
            for (int i : {0, 1, 2, 4}) blendOne(a, b, f + i, l);
            a[f + 3] += wrap(b[f + 3] - a[f + 3]) * l;
            blendOne(a, b, kDown[s], l);
        }
    }
}

void Clip::sample(double t, Moment& out) const {
    double f = (t - t0) * rate;
    f = loop ? std::fmod(std::fmod(f, n) + n, n) : std::min(n - 1.0, std::max(0.0, f));
    const int i = int(f), j = loop ? (i + 1) % n : std::min(n - 1, i + 1);
    const double u = f - i;
    const float *a = &d[size_t(i) * kPoseSize], *b = &d[size_t(j) * kPoseSize];
    for (int k = 0; k < kPoseSize; ++k) out[k] = a[k] + (double(b[k]) - a[k]) * u;
    for (int q : {kHips, kChest, kHead, kRacket}) {
        double s = 0, w = 0;
        for (int k = q; k < q + 4; ++k) s += double(a[k]) * b[k];
        s = s < 0 ? -1 : 1;
        for (int k = q; k < q + 4; ++k) out[k] = a[k] * (1 - u) + b[k] * u * s, w += out[k] * out[k];
        w = 1 / std::sqrt(w > 0 ? w : 1);
        for (int k = q; k < q + 4; ++k) out[k] *= w;
    }
}

Recordings::Recordings() : d_(new Data) {}
Recordings::~Recordings() = default;

bool Recordings::load(const void* data, size_t size) {
    *d_ = Data{};
    Reader r{static_cast<const uint8_t*>(data), static_cast<const uint8_t*>(data) + size};
    if (r.get<uint32_t>() != 0x314d5347u) return false;  // "GSM1"
    d_->frames = r.get<int32_t>();
    if (d_->frames < 2 || d_->frames > 10000) return false;
    for (Cycle& c : d_->gait) {
        c.speedX = r.get<double>(), c.speedZ = r.get<double>(), c.time = r.get<double>();
        r.list(c.hip, d_->frames);
        for (auto& k : c.contact) r.list(k, d_->frames);
        r.list(c.q, size_t(d_->frames) * kGaitBones * 4);
    }
    for (auto& side : d_->limb)
        for (V3& v : side) v.x = r.get<double>(), v.y = r.get<double>(), v.z = r.get<double>();
    const double rate = r.get<double>(), scale = r.get<double>();
    const int count = r.get<int32_t>();
    for (int i = 0; i < count && r.ok; ++i) {
        Clip c;
        c.kind = r.get<int32_t>(), c.loop = r.get<int32_t>() != 0, c.n = r.get<int32_t>();
        c.t0 = r.get<double>(), c.release = r.get<double>(), c.rate = rate;
        if (c.kind < 0 || c.kind >= kKinds || c.n < 2) return false;
        c.t1 = c.t0 + (c.n - 1) / rate;
        std::vector<int16_t> q;
        r.list(q, size_t(c.n) * 50);
        if (!r.ok) return false;
        c.d.resize(size_t(c.n) * kPoseSize);
        for (int f = 0; f < c.n; ++f) {
            const int16_t* from = &q[size_t(f) * 50];
            float* to = &c.d[size_t(f) * kPoseSize];
            for (int k = 0; k < 49; ++k) to[k] = float(from[k] / scale);
            const int down = int(std::floor(from[49] * 1000 / scale + 0.5));
            to[49] = float(down & 1), to[50] = float(down >> 1);
        }
        d_->by[c.kind].push_back(std::move(c));
    }
    for (const auto& k : d_->by)
        if (k.empty()) return false;
    return r.ok && r.p == r.end;
}

}  // namespace tennis::body
