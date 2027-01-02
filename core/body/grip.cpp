// Every finger finds the bend at which its flesh rests on the handle; then the thumb looks for the best way round the
// other side without running into the fingers. Hand space: the wrist is the origin.
#include "grip.h"

namespace tennis::body {
namespace {
constexpr double kHandle = 0.0172, kSize = 0.12, D = kPi / 180;
constexpr double kFlesh[4][3] = {{13.1, 12.4, 10.2}, {14.0, 12.2, 10.2}, {12.7, 10.9, 9.4}, {10.3, 8.6, 7.6}};  // half thickness, mm, for a hand of kSize

double segmentDistance(const V3& a, const V3& b, const V3& c, const V3& d) {
    const V3 u = b - a, v = d - c, w = a - c;
    const double A = u.dot(u), B = u.dot(v), C = v.dot(v), E = u.dot(w), F = v.dot(w), den = A * C - B * B;
    double s = den > 1e-12 ? clamp((B * F - C * E) / den, 0, 1) : 0;
    const double t = clamp((B * s + F) / C, 0, 1);
    s = clamp((B * t - E) / A, 0, 1);
    return (w + u * s - v * t).length();
}

template <size_t N, class Cost>
double descend(double (&x)[N], const Cost& cost) {
    double c = cost(x);
    for (double h = 0.3; h > 0.002;) {
        bool moved = false;
        for (double& v : x)
            for (double d : {h, -h}) {
                v += d;
                const double n = cost(x);
                if (n < c) c = n, moved = true;
                else v -= d;
            }
        if (!moved) h *= 0.5;
    }
    return c;
}
double beyond(double v, double lo, double hi) {
    const double l = std::max({lo * D - v, v - hi * D, 0.0});
    return 400 * l * l;
}
}  // namespace

Grip makeGrip(const V3* rest, int side) {
    const auto at = [&](int f, int j) { return rest[finger(side, f, j)] - rest[bone(side, Hand)]; };
    const V3 mid = at(1, 0), fin = norm(mid), across = norm(at(0, 0) - at(3, 0));
    const double k = mid.length() / kSize, hand = side == 1 ? -1 : 1;
    const V3 palm = norm(cross(fin, across) * hand), y = norm(across + fin * 0.5);
    const double depth = 0.006 + 0.16 * mid.length() + kHandle - 0.009;  // the handle lies diagonally across the palm, pressed into the flesh
    const V3 o = mid * 0.79 + palm * depth, a = o + y * -0.2, b = o + y * 0.3;
    Grip g;
    g.at = o, g.along = y;
    struct Bone { V3 a, b; double r; } flesh[12];

    for (int f = 0; f < 4; ++f) {
        const V3 J[3] = {at(f, 0), at(f, 1), at(f, 2)}, last = J[2] - J[1], s[3] = {J[1] - J[0], last, norm(last) * (0.021 * k)};
        const V3 axis = norm(cross(norm(s[0]), palm));
        const Quat spread = f == 0 ? axisAngle(palm, -hand * 8 * D) : Quat{};  // the first finger sits a little further up the handle
        const double r[3] = {kFlesh[f][0] * k / 1000, kFlesh[f][1] * k / 1000, kFlesh[f][2] * k / 1000};
        V3 P[4];
        const auto place = [&](const double (&x)[3]) {
            Quat q = spread;
            P[0] = J[0];
            for (int i = 0; i < 3; ++i) q = q * axisAngle(axis, x[i]), P[i + 1] = P[i] + q * s[i];
        };
        const auto cost = [&](const double (&x)[3]) {
            place(x);
            double c = 0;
            const double soft[3] = {4e3, 3e4, 5e4}, bend[3] = {88, 105, 72};
            for (int i = 0; i < 3; ++i) {
                const double d = segmentDistance(i ? P[i] : mix(P[0], P[1], 0.4), P[i + 1], a, b) - kHandle - r[i] + 0.003;
                c += (d < 0 ? 2.5e5 : soft[i]) * d * d;
            }
            const double tip = distance(P[3], y * (P[3] - o).dot(y) + o) - kHandle - r[2];  // the pad itself, not only the bone behind it
            c += (tip > 0 ? 3e4 : 2e5) * tip * tip;
            const double e = x[2] - 0.6 * x[1], n = x[1] - x[0] - 0.15;
            c += 0.5 * e * e + 0.4 * n * n;
            for (int i = 0; i < 3; ++i) c += beyond(x[i], -5, bend[i]);
            return c;
        };
        double x[3] = {}, low = 1e9;
        for (int u = 0; u <= 85; u += 17)
            for (int v = 5; v <= 105; v += 20) {
                const double t[3] = {u * D, v * D, v * 0.55 * D}, n = cost(t);
                if (n < low) low = n, x[0] = t[0], x[1] = t[1], x[2] = t[2];
            }
        descend(x, cost);
        place(x);
        for (int i = 0; i < 3; ++i) {
            g.pose[f][i] = (i ? Quat{} : spread) * axisAngle(axis, x[i]);
            flesh[f * 3 + i] = {P[i], P[i + 1], r[i]};
        }
    }

    const V3 T0 = at(4, 0), s1 = at(4, 1) - T0, s2 = at(4, 2) - at(4, 1), s3 = norm(s2) * (0.026 * k), bend = norm(cross(s1, s2));
    const V3 out = norm(s1), side2 = norm(cross(bend, out));
    const double rt[2] = {0.0125 * k, 0.0108 * k};
    const V3 far = norm(palm - y * palm.dot(y)), ahead = norm(fin - y * fin.dot(y));
    struct Thumb { Quat q; V3 a, b, c; };
    const auto place = [&](const double (&x)[5]) {
        Thumb t;
        t.q = axisAngle(bend, x[0]) * axisAngle(side2, x[1]) * axisAngle(out, x[2]);
        t.a = T0 + t.q * s1;
        const Quat q2 = t.q * axisAngle(bend, x[3]);
        t.b = t.a + q2 * s2;
        t.c = t.b + (q2 * axisAngle(bend, x[4])) * s3;
        return t;
    };
    const double index = (flesh[1].a - o).dot(y), middle = (flesh[4].a - o).dot(y);
    const V3 want = o + y * ((index + middle) / 2) + far * (kHandle + rt[1]) + ahead * 0.006;
    const auto cost = [&](const double (&x)[5]) {
        const Thumb t = place(x);
        double c = 900 * (t.c - want).lengthSq() * 10;
        const Bone parts[2] = {{t.a, t.b, rt[0]}, {t.b, t.c, rt[1]}};
        for (const Bone& p : parts) {
            const double d = segmentDistance(p.a, p.b, a, b) - kHandle - p.r + 0.001;
            c += (d < 0 ? 9e4 : 6e3) * d * d;
            for (const Bone& e : flesh) {
                const double v = segmentDistance(p.a, p.b, e.a, e.b) - p.r - e.r + 0.003;
                if (v < 0) c += 4e4 * v * v;
            }
        }
        const double ease[5] = {0.5, 0.5, 1.2, 0.35, 0.35}, lim[5][2] = {{-50, 50}, {-50, 50}, {-40, 40}, {-10, 60}, {-12, 78}};
        for (int i = 0; i < 5; ++i) c += 0.12 * ease[i] * x[i] * x[i] + beyond(x[i], lim[i][0], lim[i][1]);
        return c;
    };
    const double starts[6][5] = {{0, 0, 0, 0.3, 0.3}, {0.5, 0, 0, 0.5, 0.5}, {-0.4, 0.4, 0, 0.5, 0.6}, {-0.4, -0.4, 0, 0.5, 0.6}, {0.3, 0.6, 0.3, 0.6, 0.8}, {0.3, -0.6, -0.3, 0.6, 0.8}};
    double low = 1e9;
    for (const auto& s : starts) {
        double x[5] = {s[0], s[1], s[2], s[3], s[4]};
        const double c = descend(x, cost);
        if (c < low) low = c, g.pose[4][0] = place(x).q, g.pose[4][1] = axisAngle(bend, x[3]), g.pose[4][2] = axisAngle(bend, x[4]);
    }
    return g;
}

}  // namespace tennis::body
