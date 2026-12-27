// Live cloth for the athletes' kit: position-based dynamics with small steps (XPBD, Macklin et al.).
// Every particle knows where plain skinning would put it and which patch of skin it lies over. It may roam only so far
// from the first and never dip below the second, so the cloth moves freely but cannot explode, tear or sink into the body.
// Purely visual: it never feeds back into the match simulation.
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>

namespace {
struct V { float x, y, z; };
inline V operator+(V a, V b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
inline V operator-(V a, V b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
inline V operator*(V a, float s) { return {a.x * s, a.y * s, a.z * s}; }
inline float dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline V cross(V a, V b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
inline float len(V a) { return std::sqrt(dot(a, a)); }

typedef float F4 __attribute__((vector_size(16)));
typedef int32_t I4 __attribute__((vector_size(16)));

struct Edge { int32_t a, b; float rest, k; };

struct Garment {
    int n = 0, ne = 0, nr = 0, nt = 0, nx = 0;
    // rest data
    V *rest, *skinP, *skinN;                 // particle, and the point of skin (plus normal) it covers
    uint8_t *joint, *sjoint; float *weight, *sweight; // 4 per particle: for the cloth itself, and for the skin below
    float *roam, *gap;                       // how far it may stray, how far it stays off the skin
    Edge* edge;
    int32_t *tri, *stStart, *stIndex; float* stWeight; // render mesh: triangles and subdivision stencils
    // state
    V *x, *v, *p, *goal, *goal0, *base, *base0, *nrm, *nrm0;
    int32_t* src;                            // drawn vertex -> welded render vertex (texture seams split vertices)
    V *outP, *outN, *drawP, *drawN;
    // a cloud of skin points for loose garments, whose cloth can swing over any part of the leg
    int nb = 0; V *bodyP = nullptr, *bodyN = nullptr, *b1 = nullptr, *b0 = nullptr, *m1 = nullptr, *m0 = nullptr; uint8_t* bj = nullptr; float* bw = nullptr;
    float *bx = nullptr, *by = nullptr, *bz = nullptr; int32_t* touch = nullptr; int turn = 0;
    bool fresh = true;
};
Garment G[16];
int count = 0;
float bone[64 * 12];                          // row-major 3x4, bind to world
uint32_t noise = 1;

template <class T> T* grab(int n) { T* p = static_cast<T*>(std::malloc(size_t(n) * sizeof(T))); std::memset(static_cast<void*>(p), 0, size_t(n) * sizeof(T)); return p; }

inline V skinPoint(const float* w, const uint8_t* j, V q, bool dir) {
    V o{0, 0, 0};
    for (int k = 0; k < 4; ++k) {
        const float a = w[k];
        if (a <= 0) continue;
        const float* m = bone + j[k] * 12;
        const float t = dir ? 0.f : 1.f;
        o.x += a * (m[0] * q.x + m[1] * q.y + m[2] * q.z + t * m[3]);
        o.y += a * (m[4] * q.x + m[5] * q.y + m[6] * q.z + t * m[7]);
        o.z += a * (m[8] * q.x + m[9] * q.y + m[10] * q.z + t * m[11]);
    }
    return o;
}
}  // namespace

extern "C" {
float* cl_bones() { return bone; }
void* cl_alloc(int bytes) { return std::malloc(size_t(bytes)); }
void cl_clear() { count = 0; }  // athletes are loaded once and reused, so nothing is freed

// Every array comes from cl_alloc and stays owned by the garment.
int cl_add(int n, float* rest, float* skinP, float* skinN, uint8_t* joint, float* weight, uint8_t* sjoint, float* sweight, float* roam, float* gap,
           int ne, int32_t* edges, float* edgeData, int nt, int32_t* tri, int nr, int32_t* stStart, int32_t* stIndex, float* stWeight, int nx, int32_t* src) {
    Garment& g = G[count];
    g.n = n; g.ne = ne; g.nt = nt; g.nr = nr;
    g.rest = reinterpret_cast<V*>(rest); g.skinP = reinterpret_cast<V*>(skinP); g.skinN = reinterpret_cast<V*>(skinN);
    g.joint = joint; g.weight = weight; g.sjoint = sjoint; g.sweight = sweight; g.roam = roam; g.gap = gap;
    g.tri = tri; g.stStart = stStart; g.stIndex = stIndex; g.stWeight = stWeight;
    g.edge = grab<Edge>(ne);
    for (int i = 0; i < ne; ++i) g.edge[i] = {edges[2 * i], edges[2 * i + 1], edgeData[2 * i], edgeData[2 * i + 1]};
    V** all[] = {&g.x, &g.v, &g.p, &g.goal, &g.goal0, &g.base, &g.base0, &g.nrm, &g.nrm0};
    for (V** a : all) *a = grab<V>(n);
    g.outP = grab<V>(nr); g.outN = grab<V>(nr); g.nx = nx; g.src = src; g.drawP = grab<V>(nx); g.drawN = grab<V>(nx);
    g.fresh = true;
    return count++;
}
void cl_body(int i, int n, float* pos, float* nor, uint8_t* joint, float* weight) {
    Garment& g = G[i];
    g.nb = n; g.bodyP = reinterpret_cast<V*>(pos); g.bodyN = reinterpret_cast<V*>(nor); g.bj = joint; g.bw = weight;
    V** all[] = {&g.b1, &g.b0, &g.m1, &g.m0};
    for (V** a : all) *a = grab<V>(n);
    g.bx = grab<float>(n); g.by = grab<float>(n); g.bz = grab<float>(n); g.touch = grab<int32_t>(g.n);
}
float* cl_positions(int i) { return &G[i].drawP->x; }
float* cl_normals(int i) { return &G[i].drawN->x; }
void cl_reset(int i) { G[i].fresh = true; }

// Advances one garment to the pose in cl_bones(). wind in m/s.
void cl_step(int id, float dt, int sub, float wx, float wy, float wz, float gravity) {
    Garment& g = G[id];
    const int n = g.n;
    for (int i = 0; i < n; ++i) {
        g.goal0[i] = g.goal[i]; g.base0[i] = g.base[i]; g.nrm0[i] = g.nrm[i];
        g.goal[i] = skinPoint(g.weight + 4 * i, g.joint + 4 * i, g.rest[i], false);
        g.base[i] = skinPoint(g.sweight + 4 * i, g.sjoint + 4 * i, g.skinP[i], false);
        V m = skinPoint(g.sweight + 4 * i, g.sjoint + 4 * i, g.skinN[i], true);
        g.nrm[i] = m * (1.f / std::fmax(len(m), 1e-6f));
    }
    for (int i = 0; i < g.nb; ++i) {
        g.b0[i] = g.b1[i]; g.m0[i] = g.m1[i];
        g.b1[i] = skinPoint(g.bw + 4 * i, g.bj + 4 * i, g.bodyP[i], false);
        const V m = skinPoint(g.bw + 4 * i, g.bj + 4 * i, g.bodyN[i], true);
        g.m1[i] = m * (1.f / std::fmax(len(m), 1e-6f));
    }
    if (g.fresh) {
        for (int i = 0; i < g.nb; ++i) { g.b0[i] = g.b1[i]; g.m0[i] = g.m1[i]; }
        for (int i = 0; i < n; ++i) { g.x[i] = g.goal[i]; g.v[i] = {0, 0, 0}; g.goal0[i] = g.goal[i]; g.base0[i] = g.base[i]; g.nrm0[i] = g.nrm[i]; }
        g.fresh = false;
        sub = 24; dt = 0.1f;                  // let it settle before anyone sees it
    }
    if (dt <= 0) return;
    // the nearest bit of leg for every particle. It changes slowly, so each particle looks again every fourth frame
    g.turn = (g.turn + 1) & 3;
    const bool all = sub == 24;
    for (int i = 0; i < g.nb; ++i) { g.bx[i] = g.b0[i].x; g.by[i] = g.b0[i].y; g.bz[i] = g.b0[i].z; }
    for (int i = all ? 0 : g.turn; g.nb && i < n; i += all ? 1 : 4) {
        if (g.roam[i] <= 0.02f) { g.touch[i] = -1; continue; }
        const V x = g.x[i];
        const F4 px = {x.x, x.x, x.x, x.x}, py = {x.y, x.y, x.y, x.y}, pz = {x.z, x.z, x.z, x.z};
        F4 best = {1e9f, 1e9f, 1e9f, 1e9f};
        I4 at = {0, 0, 0, 0}, now = {0, 1, 2, 3};
        for (int k = 0; k + 4 <= g.nb; k += 4) {
            F4 a, b, c;
            std::memcpy(&a, g.bx + k, 16); std::memcpy(&b, g.by + k, 16); std::memcpy(&c, g.bz + k, 16);
            a -= px; b -= py; c -= pz;
            const F4 d = a * a + b * b + c * c;
            const I4 less = d < best;
            best = reinterpret_cast<F4>((reinterpret_cast<I4>(d) & less) | (reinterpret_cast<I4>(best) & ~less));
            at = (now & less) | (at & ~less);
            now += 4;
        }
        int w = 0;
        for (int q = 1; q < 4; ++q) if (best[q] < best[w]) w = q;
        g.touch[i] = best[w] < 0.09f * 0.09f ? at[w] : -1;
    }
    const float h = dt / sub, ih = 1 / h;
    for (int s = 0; s < sub; ++s) {
        const float u = float(s + 1) / sub;
        noise = noise * 1664525u + 1013904223u;
        const float gust = 0.6f + 0.8f * float(noise >> 8) / 16777216.f;
        const float air = 1 - std::exp(-2.6f * h);
        for (int i = 0; i < n; ++i) {
            V v = g.v[i];
            v.x += (wx * gust - v.x) * air; v.y += (wy * gust - v.y) * air - gravity * h; v.z += (wz * gust - v.z) * air;
            g.p[i] = g.x[i];
            g.x[i] = g.x[i] + v * h;
        }
        for (int e = 0; e < g.ne; ++e) {
            const Edge& E = g.edge[e];
            V &a = g.x[E.a], &b = g.x[E.b];
            const float wa = g.roam[E.a] > 0.0015f ? 1.f : 0.f, wb = g.roam[E.b] > 0.0015f ? 1.f : 0.f, w = wa + wb;
            if (w == 0) continue;
            const V d = b - a;
            const float l = len(d);
            if (l < 1e-7f) continue;
            // k > 0: compliance of a stretch link. k < 0: a bending link, which only resists being folded shorter.
            float c = l - E.rest, comp = E.k;
            if (comp < 0) { if (c > 0) continue; comp = -comp; }
            const float corr = c / (l * (w + comp * ih * ih));
            a = a + d * (corr * wa); b = b - d * (corr * wb);
        }
        for (int i = 0; i < n; ++i) {
            const V goal = g.goal0[i] + (g.goal[i] - g.goal0[i]) * u, base = g.base0[i] + (g.base[i] - g.base0[i]) * u, m = g.nrm0[i] + (g.nrm[i] - g.nrm0[i]) * u;
            V x = g.x[i];
            V d = x - goal;
            const float r = g.roam[i], l = len(d);
            if (l > r) x = goal + d * (r / l);
            const float over = g.gap[i] - dot(x - base, m);
            if (over > 0) {                    // out of the body, and skin drags cloth along
                x = x + m * over;
                V slip = (x - g.p[i]) - (goal - (g.goal0[i] + (g.goal[i] - g.goal0[i]) * (u - 1.f / sub)));
                slip = slip - m * dot(slip, m);
                const float f = std::fmin(1.f, 0.35f * over / std::fmax(len(slip), 1e-6f) + 0.02f);
                x = x - slip * f;
            }
            if (g.nb && g.touch[i] >= 0) {
                const int k = g.touch[i];
                const V c = g.b0[k] + (g.b1[k] - g.b0[k]) * u, q = g.m0[k] + (g.m1[k] - g.m0[k]) * u;
                const float in = 0.009f * std::fmin(1.f, (g.roam[i] - 0.02f) * 30.f) - dot(x - c, q); // eases in below the shirt, which has to stay outside
                if (in > 0) x = x + q * in;
            }
            g.x[i] = x;
            V v = (x - g.p[i]) * ih;
            const float sp = len(v);
            if (sp > 60) v = v * (60 / sp);
            g.v[i] = v * 0.9985f;
        }
    }
    // render mesh: smooth subdivision of the particles, then normals
    for (int i = 0; i < g.nr; ++i) {
        V o{0, 0, 0};
        for (int k = g.stStart[i]; k < g.stStart[i + 1]; ++k) o = o + g.x[g.stIndex[k]] * g.stWeight[k];
        g.outP[i] = o; g.outN[i] = {0, 0, 0};
    }
    for (int t = 0; t < g.nt; ++t) {
        const int a = g.tri[3 * t], b = g.tri[3 * t + 1], c = g.tri[3 * t + 2];
        const V f = cross(g.outP[b] - g.outP[a], g.outP[c] - g.outP[a]);
        g.outN[a] = g.outN[a] + f; g.outN[b] = g.outN[b] + f; g.outN[c] = g.outN[c] + f;
    }
    for (int i = 0; i < g.nr; ++i) g.outN[i] = g.outN[i] * (1.f / std::fmax(len(g.outN[i]), 1e-12f));
    for (int i = 0; i < g.nx; ++i) { g.drawP[i] = g.outP[g.src[i]]; g.drawN[i] = g.outN[g.src[i]]; }
}
}
