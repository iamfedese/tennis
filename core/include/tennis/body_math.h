// Vectors and rotations for the body. Double precision, and the same formulas the browser uses, so that the two
// versions can be compared number by number.
#pragma once
#include <algorithm>
#include <cmath>

namespace tennis::body {

constexpr double kPi = 3.14159265358979323846;

struct V3 {
    double x = 0, y = 0, z = 0;
    double dot(const V3& b) const { return x * b.x + y * b.y + z * b.z; }
    double lengthSq() const { return dot(*this); }
    double length() const { return std::sqrt(lengthSq()); }
};
inline V3 operator+(const V3& a, const V3& b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
inline V3 operator-(const V3& a, const V3& b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
inline V3 operator*(const V3& a, double s) { return {a.x * s, a.y * s, a.z * s}; }
inline V3 operator-(const V3& a) { return {-a.x, -a.y, -a.z}; }
inline V3& operator+=(V3& a, const V3& b) { return a = a + b; }
inline V3& operator-=(V3& a, const V3& b) { return a = a - b; }
inline V3& operator*=(V3& a, double s) { return a = a * s; }
inline V3 cross(const V3& a, const V3& b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
inline V3 mix(const V3& a, const V3& b, double t) { return {a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t}; }
inline double distance(const V3& a, const V3& b) { return (a - b).length(); }
inline V3 norm(const V3& a) {
    const double l = a.length();
    return a * (1 / (l > 0 ? l : 1));
}
inline V3 clampLength(const V3& a, double most) {
    const double l = a.length();
    return a * (1 / (l > 0 ? l : 1)) * std::min(most, l);
}

inline double clamp(double v, double a, double b) { return std::min(b, std::max(a, v)); }
inline double smooth(double a, double b, double v) {
    const double t = clamp((v - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
}
inline double damp(double a, double b, double k, double dt) { return a + (b - a) * (1 - std::exp(-k * dt)); }
inline double wrap(double a) { return a - std::floor(a / (2 * kPi) + 0.5) * 2 * kPi; }

struct Quat {
    double x = 0, y = 0, z = 0, w = 1;
    double dot(const Quat& b) const { return x * b.x + y * b.y + z * b.z + w * b.w; }
};
inline Quat operator*(const Quat& a, const Quat& b) {
    return {a.x * b.w + a.w * b.x + a.y * b.z - a.z * b.y, a.y * b.w + a.w * b.y + a.z * b.x - a.x * b.z,
            a.z * b.w + a.w * b.z + a.x * b.y - a.y * b.x, a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z};
}
inline V3 operator*(const Quat& q, const V3& v) {
    const double tx = 2 * (q.y * v.z - q.z * v.y), ty = 2 * (q.z * v.x - q.x * v.z), tz = 2 * (q.x * v.y - q.y * v.x);
    return {v.x + q.w * tx + q.y * tz - q.z * ty, v.y + q.w * ty + q.z * tx - q.x * tz, v.z + q.w * tz + q.x * ty - q.y * tx};
}
inline Quat inverse(const Quat& q) { return {-q.x, -q.y, -q.z, q.w}; }
inline Quat norm(const Quat& q) {
    const double l = std::sqrt(q.dot(q));
    return l == 0 ? Quat{} : Quat{q.x / l, q.y / l, q.z / l, q.w / l};
}
inline Quat axisAngle(const V3& axis, double a) {
    const double s = std::sin(a / 2);
    return {axis.x * s, axis.y * s, axis.z * s, std::cos(a / 2)};
}
inline Quat yaw(double a) { return axisAngle({0, 1, 0}, a); }
inline double angle(const Quat& a, const Quat& b) { return 2 * std::acos(std::abs(clamp(a.dot(b), -1, 1))); }
inline Quat slerp(const Quat& a, Quat b, double t) {
    if (t == 0) return a;
    if (t == 1) return b;
    double c = a.dot(b);
    if (c < 0) b = {-b.x, -b.y, -b.z, -b.w}, c = -c;
    if (c >= 1) return a;
    const double ss = 1 - c * c;
    double u = 1 - t, v = t;
    const bool near = ss <= 2.220446049250313e-16;
    if (!near) {
        const double s = std::sqrt(ss), h = std::atan2(s, c);
        u = std::sin((1 - t) * h) / s, v = std::sin(t * h) / s;
    }
    const Quat q{a.x * u + b.x * v, a.y * u + b.y * v, a.z * u + b.z * v, a.w * u + b.w * v};
    return near ? norm(q) : q;
}
// The shortest turn that takes unit vector a to unit vector b.
inline Quat between(const V3& a, const V3& b) {
    const double r = a.dot(b) + 1;
    if (r < 1e-8) return norm(std::abs(a.x) > std::abs(a.z) ? Quat{-a.y, a.x, 0, 0} : Quat{0, -a.z, a.y, 0});
    const V3 c = cross(a, b);
    return norm(Quat{c.x, c.y, c.z, r});
}
// Turn about y, then x, then z.
inline Quat euler(double x, double y, double z) {
    const double c1 = std::cos(x / 2), c2 = std::cos(y / 2), c3 = std::cos(z / 2), s1 = std::sin(x / 2), s2 = std::sin(y / 2), s3 = std::sin(z / 2);
    return {s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3};
}
inline Quat fromAxes(const V3& X, const V3& Y, const V3& Z) {
    const double t = X.x + Y.y + Z.z;
    if (t > 0) {
        const double s = 0.5 / std::sqrt(t + 1);
        return {(Y.z - Z.y) * s, (Z.x - X.z) * s, (X.y - Y.x) * s, 0.25 / s};
    }
    if (X.x > Y.y && X.x > Z.z) {
        const double s = 2 * std::sqrt(1 + X.x - Y.y - Z.z);
        return {0.25 * s, (Y.x + X.y) / s, (Z.x + X.z) / s, (Y.z - Z.y) / s};
    }
    if (Y.y > Z.z) {
        const double s = 2 * std::sqrt(1 + Y.y - X.x - Z.z);
        return {(Y.x + X.y) / s, 0.25 * s, (Z.y + Y.z) / s, (Z.x - X.z) / s};
    }
    const double s = 2 * std::sqrt(1 + Z.z - X.x - Y.y);
    return {(Z.x + X.z) / s, (Z.y + Y.z) / s, 0.25 * s, (X.y - Y.x) / s};
}
// The rotation that sends +y along y and +z as near to z as it can.
inline Quat basis(const V3& y, const V3& z) {
    const V3 Y = norm(y), X = norm(cross(Y, z));
    return fromAxes(X, Y, cross(X, Y));
}

}  // namespace tennis::body
