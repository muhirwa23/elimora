"""Algojua v4 Tier-A parametric problem templates (Quantitative STEM & Finance).

Every template draws its numbers from ``random.Random(seed)``, so the same
(template_key, seed) always produces the same variant, and different seeds
produce different numbers. Answers are computed with SymPy, never by an LLM.
"""
from __future__ import annotations

import random
import re
from fractions import Fraction
from typing import Any, Callable

import sympy as sp

from sympy_engine import to_latex, to_plain

X = sp.Symbol("x")
R = sp.Rational


def lx(v: Any) -> str:
    if isinstance(v, tuple):
        return to_latex(v)
    if isinstance(v, Fraction):
        v = R(v.numerator, v.denominator)
    if isinstance(v, float):
        v = R(str(v))
    if isinstance(v, int):
        v = sp.Integer(v)
    return sp.latex(v)


def num(v: Any) -> str:
    if isinstance(v, Fraction):
        return str(v.numerator) if v.denominator == 1 else f"{v.numerator}/{v.denominator}"
    if isinstance(v, sp.Rational) and not v.is_Integer:
        return f"{v.p}/{v.q}"
    return str(v)


def signed(v: Any) -> str:
    """'+ 3' or '- 3' (for a term that follows another term)."""
    return f"- {num(-v)}" if v < 0 else f"+ {num(v)}"


def coef(c: Any, var: str = "x", first: bool = False) -> str:
    """Coefficient in front of a variable: 1x -> x, -1x -> -x."""
    a = -c if c < 0 else c
    body = var if a == 1 else f"{lx(a)}{var}"
    if c < 0:
        return f"-{body}" if first else f"- {body}"
    return body if first else f"+ {body}"


def money(v: Any) -> str:
    return f"{float(v):,.2f}"


def canon(v: Any) -> str:
    if isinstance(v, tuple):
        return to_plain(v)
    if not isinstance(v, sp.Basic):
        v = sp.sympify(v)
    return to_plain(v)


def I(v: int) -> sp.Integer:
    return sp.Integer(v)


def opt_signed(v: Any) -> str:
    """Like signed(), but a zero term is omitted entirely (no '+ 0')."""
    return "" if v == 0 else signed(v)


def opt_coef(c: Any, var: str = "x") -> str:
    """Like coef() for a following term, but a zero coefficient omits the term."""
    return "" if c == 0 else coef(c, var)


def plain(p: str) -> str:
    """Plain-text prompt derived from the LaTeX prompt (keeps $...$ math as-is without dollars)."""
    return p.replace("$", "")


NZ = lambda r, lo, hi: r.choice([i for i in range(lo, hi + 1) if i != 0])


# --------------------------------------------------------------------------- IGCSE 0580

def t_linear(r: random.Random) -> dict:
    x0 = NZ(r, -9, 9)
    a = r.randint(2, 9)
    b = NZ(r, -12, 12)
    c = r.randint(2, 6)
    d = r.randint(-8, 8)
    b += (-(a * x0 + b)) % c  # make (a x0 + b) divisible by c
    inner = a * x0 + b
    e = inner // c + d
    frac = f"\\dfrac{{{coef(a, 'x', True)} {opt_signed(b)}}}{{{c}}}"
    p = f"Solve for $x$: ${frac} {opt_signed(d)} = {e}$."
    p = re.sub(r"\s+", " ", p).replace("$ ", "$")
    rhs1 = e - d
    rhs2 = rhs1 * c
    steps = [
        f"Undo the ${signed(d).replace(' ', ' ')}$ term: $\\dfrac{{{a}x {signed(b)}}}{{{c}}} = {e} {signed(-d)} = {rhs1}$.",
        f"Multiply both sides by ${c}$: ${a}x {signed(b)} = {rhs1} \\times {c} = {rhs2}$.",
        f"Move ${b}$ to the other side: ${a}x = {rhs2} {signed(-b)} = {rhs2 - b}$.",
        f"Divide by ${a}$: $x = \\dfrac{{{rhs2 - b}}}{{{a}}} = {lx(R(rhs2 - b, a))}$.",
    ]
    eq_str = re.sub(r"\s+", " ", f"{frac} {opt_signed(d)} = {e}".strip())
    mp = f"Find the value of $x$ that satisfies ${eq_str}$."
    return dict(params=(a, b, c, d, e), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit=None, canonical=R(rhs2 - b, a), steps=steps)


def t_simultaneous(r: random.Random) -> dict:
    x0, y0 = r.randint(-6, 8), r.randint(-6, 8)
    a1, b1, a2, b2 = (NZ(r, -5, 5) for _ in range(4))
    while a1 * b2 - a2 * b1 == 0:
        b2 = NZ(r, -5, 5)
    c1, c2 = a1 * x0 + b1 * y0, a2 * x0 + b2 * y0
    e1 = f"{coef(a1, 'x', True)} {coef(b1, 'y')} = {c1}"
    e2 = f"{coef(a2, 'x', True)} {coef(b2, 'y')} = {c2}"
    p = f"Solve the simultaneous equations ${e1}$ and ${e2}$. Give your answer as $(x,\\ y)$."
    A = a1 * b2 - a2 * b1
    C = c1 * b2 - c2 * b1
    steps = [
        f"Make the $y$ coefficients equal in size: multiply equation (1) by ${b2}$ and equation (2) by ${b1}$.",
        f"Eliminate $y$: $({a1} \\times {b2} - {a2} \\times {b1})x = {c1} \\times {b2} - ({c2} \\times {b1})$, so ${A}x = {C}$ and $x = {lx(R(C, A))}$.",
        f"Substitute $x = {x0}$ into equation (1): ${a1} \\times ({x0}) {coef(b1, 'y')} = {c1}$, which gives $y = {y0}$.",
        f"Check in equation (2): ${a2} \\times ({x0}) + ({b2}) \\times ({y0}) = {c2}$. So $(x,\\ y) = ({x0},\\ {y0})$.",
    ]
    mp = f"Find the pair $(x,\\ y)$ that satisfies both ${e1}$ and ${e2}$."
    return dict(params=(a1, b1, c1, a2, b2, c2), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit=None, canonical=(I(x0), I(y0)), steps=steps)


def t_line(r: random.Random) -> dict:
    m = R(NZ(r, -6, 6), r.choice([1, 1, 2]))
    c = r.randint(-8, 8)
    x1 = r.randint(-5, 2)
    x2 = x1 + r.choice([1, 2, 3]) * m.q
    y1, y2 = m * x1 + c, m * x2 + c
    p = (f"A straight line passes through $A({x1},\\ {lx(y1)})$ and $B({x2},\\ {lx(y2)})$. "
         f"Find its gradient and its $y$-intercept. Give your answer as $(m,\\ c)$.")
    steps = [
        f"Gradient: $m = \\dfrac{{y_2 - y_1}}{{x_2 - x_1}} = \\dfrac{{{lx(y2)} - ({lx(y1)})}}{{{x2} - ({x1})}} = \\dfrac{{{lx(y2 - y1)}}}{{{x2 - x1}}} = {lx(m)}$.",
        f"Substitute point $A$ into $y = mx + c$: ${lx(y1)} = {lx(m)} \\times ({x1}) + c$.",
        f"So $c = {lx(y1)} - ({lx(m * x1)}) = {c}$.",
        f"Answer: $(m,\\ c) = \\left({lx(m)},\\ {c}\\right)$.",
    ]
    return dict(params=(x1, str(y1), x2, str(y2)), prompt=plain(p), promptLatex=p, unit=None,
                canonical=(m, I(c)), steps=steps)


def t_mensuration(r: random.Random) -> dict:
    shape = r.choice(["cylinder", "cone"])
    rad = r.randint(2, 12)
    h = r.randint(3, 20)
    if shape == "cylinder":
        vol = sp.pi * rad**2 * h
        p = f"A cylinder has radius ${rad}$ cm and height ${h}$ cm. Find its volume in terms of $\\pi$."
        steps = [
            "Volume of a cylinder: $V = \\pi r^2 h$.",
            f"Substitute: $V = \\pi \\times {rad}^2 \\times {h} = \\pi \\times {rad**2} \\times {h}$.",
            f"$V = {lx(vol)}$ cm$^3$.",
        ]
    else:
        h += (-(rad * rad * h)) % 3
        vol = sp.pi * R(rad**2 * h, 3)
        p = f"A cone has base radius ${rad}$ cm and perpendicular height ${h}$ cm. Find its volume in terms of $\\pi$."
        steps = [
            "Volume of a cone: $V = \\tfrac{1}{3}\\pi r^2 h$.",
            f"Substitute: $V = \\tfrac{{1}}{{3}}\\pi \\times {rad}^2 \\times {h} = \\tfrac{{1}}{{3}}\\pi \\times {rad**2 * h}$.",
            f"$V = {lx(vol)}$ cm$^3$.",
        ]
    return dict(params=(shape, rad, h), prompt=plain(p), promptLatex=p, unit="cm^3",
                canonical=vol, steps=steps)


def t_probability(r: random.Random) -> dict:
    red = r.randint(2, 8)
    blue = r.randint(2, 8)
    total = red + blue
    ans = R(red, total) * R(red - 1, total - 1)
    p = (f"A bag contains ${red}$ red and ${blue}$ blue counters. Two counters are taken at random without replacement. "
         f"Find the probability that both are red. Give your answer as an exact fraction.")
    steps = [
        f"There are ${red} + {blue} = {total}$ counters in total.",
        f"P(first red) $= \\dfrac{{{red}}}{{{total}}}$.",
        f"One red counter has been removed, so P(second red) $= \\dfrac{{{red - 1}}}{{{total - 1}}}$.",
        f"The events are dependent, so multiply along the branch: $\\dfrac{{{red}}}{{{total}}} \\times \\dfrac{{{red - 1}}}{{{total - 1}}} = {lx(ans)}$.",
    ]
    return dict(params=(red, blue), prompt=plain(p), promptLatex=p, unit=None, canonical=ans, steps=steps)


# --------------------------------------------------------------------------- IB Math AA SL

def t_geometric(r: random.Random) -> dict:
    a = NZ(r, -6, 8)
    q = r.choice([2, 3, -2, -3, R(1, 2), R(1, 3), R(-1, 2)])
    n = r.randint(4, 8)
    ask_sum = r.random() < 0.5
    if ask_sum:
        ans = sp.nsimplify(a * (1 - q**n) / (1 - q))
        p = f"A geometric sequence has first term ${a}$ and common ratio ${lx(q)}$. Find the sum of the first ${n}$ terms."
        steps = [
            "Sum of a geometric sequence: $S_n = \\dfrac{u_1(1 - r^n)}{1 - r}$.",
            f"Substitute: $S_{{{n}}} = \\dfrac{{{a}\\left(1 - \\left({lx(q)}\\right)^{{{n}}}\\right)}}{{1 - \\left({lx(q)}\\right)}}$.",
            f"$\\left({lx(q)}\\right)^{{{n}}} = {lx(q**n)}$, so $S_{{{n}}} = {lx(ans)}$.",
        ]
    else:
        ans = sp.nsimplify(a * q ** (n - 1))
        p = f"A geometric sequence has first term ${a}$ and common ratio ${lx(q)}$. Find the ${n}$th term."
        steps = [
            "nth term of a geometric sequence: $u_n = u_1 r^{n-1}$.",
            f"Substitute: $u_{{{n}}} = {a}\\left({lx(q)}\\right)^{{{n - 1}}}$.",
            f"$\\left({lx(q)}\\right)^{{{n - 1}}} = {lx(q**(n - 1))}$, so $u_{{{n}}} = {lx(ans)}$.",
        ]
    return dict(params=(a, str(q), n, ask_sum), prompt=plain(p), promptLatex=p, unit=None, canonical=ans, steps=steps)


def t_quadratic(r: random.Random) -> dict:
    a = r.choice([1, 1, 2, -1, 3])
    h = R(r.randint(-5, 5), r.choice([1, 1, 2]))
    k = r.randint(-9, 9)
    b = -2 * a * h
    c = a * h**2 + k
    D = sp.nsimplify(b**2 - 4 * a * c)
    p = (f"For the quadratic $f(x) = {coef(a, 'x^2', True)} {opt_coef(b, 'x')} {opt_signed(c)}$".replace('  ', ' ').replace(' $', '$') + " find the discriminant and the "
         f"coordinates of the vertex. Give your answer as $(D,\\ h,\\ k)$, where the vertex is $(h,\\ k)$.")
    steps = [
        f"Discriminant: $D = b^2 - 4ac = ({lx(b)})^2 - 4({a})({lx(c)}) = {lx(b**2)} - ({lx(4 * a * c)}) = {lx(D)}$.",
        f"Vertex x-coordinate: $x = -\\dfrac{{b}}{{2a}} = -\\dfrac{{{lx(b)}}}{{{2 * a}}} = {lx(h)}$.",
        f"Vertex y-coordinate: $f\\left({lx(h)}\\right) = {lx(k)}$.",
        f"Answer: $(D,\\ h,\\ k) = \\left({lx(D)},\\ {lx(h)},\\ {k}\\right)$.",
    ]
    q_expr = re.sub(r"\s+", " ", f"{coef(a, 'x^2', True)} {opt_coef(b, 'x')} {opt_signed(c)}".strip())
    mp = f"For $f(x) = {q_expr}$, find the curve's root-count indicator $D$ and the coordinates $(h,\\ k)$ where $f(x)$ reaches its lowest or highest value. Give your answer as $(D,\\ h,\\ k)$."
    return dict(params=(a, str(b), str(c)), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit=None, canonical=(D, sp.nsimplify(h), I(k)), steps=steps)


def t_log(r: random.Random) -> dict:
    kind = r.choice(["exp", "log"])
    if kind == "exp":
        base = r.choice([2, 3, 5])
        a = r.randint(1, 4)
        bb = r.randint(-5, 5)
        k = r.randint(1, 5)
        x0 = R(k - bb, a)
        p = f"Solve for $x$: ${base}^{{{coef(a, 'x', True)} {opt_signed(bb)}}} = {base**k}$.".replace('  ', ' ')
        steps = [
            f"Write the right-hand side as a power of ${base}$: ${base**k} = {base}^{{{k}}}$.",
            f"The bases are equal, so the exponents are equal: ${a}x {signed(bb)} = {k}$.",
            f"${a}x = {k} {signed(-bb)} = {k - bb}$, so $x = {lx(x0)}$.",
        ]
    else:
        base = r.choice([2, 3, 10])
        a = r.randint(1, 5)
        bb = r.randint(1, 9)
        k = r.randint(1, 3)
        x0 = R(base**k - bb, a)
        lb = "\\log" if base == 10 else f"\\log_{{{base}}}"
        p = f"Solve for $x$: ${lb}({coef(a, 'x', True)} {signed(bb)}) = {k}$."
        steps = [
            f"Rewrite in exponential form: ${a}x {signed(bb)} = {base}^{{{k}}} = {base**k}$.",
            f"${a}x = {base**k} - {bb} = {base**k - bb}$.",
            f"$x = {lx(x0)}$.",
        ]
    mp = p.replace("Solve for $x$:", "Find the value of $x$ that satisfies")
    return dict(params=(kind, base, a, bb, k), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit=None, canonical=x0, steps=steps)


def t_derivative(r: random.Random) -> dict:
    a = r.randint(1, 5)
    b = NZ(r, -4, 5)
    c = NZ(r, -4, 4)
    x0 = r.randint(-2, 3)
    f = c * (a * X + b) ** 3
    # d/dx c(ax + b)^3 = 3ac(ax + b)^2 (closed form; avoids the symbolic diff overhead)
    val = I(3 * a * c * (a * x0 + b) ** 2)
    lead = "" if c == 1 else ("-" if c == -1 else str(c))
    p = f"Let $f(x) = {lead}({coef(a, 'x', True)} {signed(b)})^3$. Find $f'({x0})$."
    steps = [
        "Chain rule: $\\dfrac{d}{dx}\\,[g(x)]^3 = 3[g(x)]^2 \\cdot g'(x)$.",
        f"Here $g(x) = {a}x {signed(b)}$ and $g'(x) = {a}$, so $f'(x) = {c} \\cdot 3 \\cdot {a}({a}x {signed(b)})^2 = {3 * a * c}({a}x {signed(b)})^2$.",
        f"Substitute $x = {x0}$: $f'({x0}) = {3 * a * c}({a * x0} {signed(b)})^2 = {3 * a * c} \\times ({a * x0 + b})^2 = {lx(val)}$.",
    ]
    return dict(params=(a, b, c, x0), prompt=plain(p), promptLatex=p, unit=None, canonical=val, steps=steps)


def t_integral(r: random.Random) -> dict:
    a = r.randint(1, 4)
    b = NZ(r, -4, 4)
    lo = r.randint(0, 2)
    hi = lo + r.randint(1, 3)
    f = a * X**2 + b * X
    # Antiderivative of a x^2 + b x and its definite value (closed form, identical to sp.integrate)
    F = R(a, 3) * X**3 + R(b, 2) * X**2
    val = F.subs(X, hi) - F.subs(X, lo)
    p = f"Evaluate the definite integral $\\int_{{{lo}}}^{{{hi}}} \\left({coef(a, 'x^2', True)} {coef(b, 'x')}\\right)\\,dx$."
    steps = [
        f"Find the antiderivative: $\\int ({a}x^2 {coef(b, 'x')})\\,dx = {lx(F)}$.",
        f"Evaluate at the limits: $\\left[{lx(F)}\\right]_{{{lo}}}^{{{hi}}} = \\left({lx(F.subs(X, hi))}\\right) - \\left({lx(F.subs(X, lo))}\\right)$.",
        f"Result: ${lx(val)}$.",
    ]
    return dict(params=(a, b, lo, hi), prompt=plain(p), promptLatex=p, unit=None, canonical=val, steps=steps)


# --------------------------------------------------------------------------- Rwanda NESA S6 Math & Physics

def t_limit(r: random.Random) -> dict:
    a = NZ(r, -5, 5)
    k = r.randint(2, 5)
    val = k * a ** (k - 1)
    p = f"Evaluate $\\lim_{{x \\to {a}}} \\dfrac{{x^{{{k}}} - ({a})^{{{k}}}}}{{x - ({a})}}$."
    steps = [
        "Substituting the value directly gives $\\dfrac{0}{0}$, an indeterminate form.",
        f"Factor the numerator with $x^{{{k}}} - a^{{{k}}} = (x - a)(x^{{{k - 1}}} + ax^{{{k - 2}}} + \\dots + a^{{{k - 1}}})$ and cancel $(x - a)$, or use L'Hopital's rule.",
        f"By L'Hopital's rule the limit equals $\\lim_{{x \\to {a}}} {k}x^{{{k - 1}}} = {k}({a})^{{{k - 1}}} = {val}$.",
    ]
    return dict(params=(a, k), prompt=plain(p), promptLatex=p, unit=None, canonical=I(val), steps=steps)


def t_substitution(r: random.Random) -> dict:
    a = r.randint(1, 4)
    b = r.randint(1, 6)
    n = r.randint(2, 4)
    hi = r.randint(1, 2)
    top = a * hi + b
    # int_0^hi (ax + b)^n dx = ((a hi + b)^(n+1) - b^(n+1)) / (a (n+1)) (closed form, identical to sp.integrate)
    val = R(top ** (n + 1) - b ** (n + 1), a * (n + 1))
    p = f"Evaluate $\\int_{{0}}^{{{hi}}} ({coef(a, 'x', True)} {signed(b)})^{{{n}}}\\,dx$ exactly."
    steps = [
        f"Substitute $u = {a}x {signed(b)}$: $du = {a}\\,dx$, so $dx = \\dfrac{{du}}{{{a}}}$.",
        f"Change the limits: $x = 0 \\Rightarrow u = {b}$ and $x = {hi} \\Rightarrow u = {top}$.",
        f"$\\dfrac{{1}}{{{a}}}\\int_{{{b}}}^{{{top}}} u^{{{n}}}\\,du = \\dfrac{{1}}{{{a}}}\\left[\\dfrac{{u^{{{n + 1}}}}}{{{n + 1}}}\\right]_{{{b}}}^{{{top}}} = \\dfrac{{{top**(n + 1)} - {b**(n + 1)}}}{{{a * (n + 1)}}} = {lx(val)}$.",
    ]
    return dict(params=(a, b, n, hi), prompt=plain(p), promptLatex=p, unit=None, canonical=val, steps=steps)


def t_determinant(r: random.Random) -> dict:
    size = r.choice([2, 3])
    M = sp.Matrix(size, size, lambda i, j: r.randint(-5, 6))
    det = M.det()
    rows = " \\\\ ".join(" & ".join(str(M[i, j]) for j in range(size)) for i in range(size))
    p = f"Find the determinant of $\\begin{{pmatrix}} {rows} \\end{{pmatrix}}$."
    if size == 2:
        steps = [
            "For $\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$, the determinant is $ad - bc$.",
            f"$\\det = ({M[0, 0]})({M[1, 1]}) - ({M[0, 1]})({M[1, 0]}) = {M[0, 0] * M[1, 1]} - ({M[0, 1] * M[1, 0]}) = {det}$.",
        ]
    else:
        m00 = M[1, 1] * M[2, 2] - M[1, 2] * M[2, 1]
        m01 = M[1, 0] * M[2, 2] - M[1, 2] * M[2, 0]
        m02 = M[1, 0] * M[2, 1] - M[1, 1] * M[2, 0]
        steps = [
            "Expand along the first row: $\\det = a_{11}M_{11} - a_{12}M_{12} + a_{13}M_{13}$.",
            f"The $2\\times 2$ minors are $M_{{11}} = {m00}$, $M_{{12}} = {m01}$ and $M_{{13}} = {m02}$.",
            f"$\\det = ({M[0, 0]})({m00}) - ({M[0, 1]})({m01}) + ({M[0, 2]})({m02}) = {det}$.",
        ]
    return dict(params=(size,) + tuple(M), prompt=plain(p), promptLatex=p, unit=None, canonical=I(det), steps=steps)


def t_suvat(r: random.Random) -> dict:
    u = r.randint(0, 15)
    a = NZ(r, -4, 5)
    t = r.randint(2, 8)
    ask_v = r.random() < 0.5
    if ask_v:
        ans = I(u + a * t)
        p = (f"An object starts with velocity ${u}$ m/s and moves in a straight line with constant acceleration ${a}$ m/s$^2$ "
             f"for ${t}$ s. Find its final velocity.")
        steps = [
            "Use $v = u + at$.",
            f"$v = {u} + ({a})({t}) = {u} {signed(a * t)}$.",
            f"$v = {ans}$ m/s.",
        ]
        unit = "m/s"
    else:
        ans = R(2 * u * t + a * t * t, 2)
        p = (f"An object starts with velocity ${u}$ m/s and moves in a straight line with constant acceleration ${a}$ m/s$^2$ "
             f"for ${t}$ s. Find its displacement.")
        steps = [
            "Use $s = ut + \\tfrac{1}{2}at^2$.",
            f"$s = ({u})({t}) + \\tfrac{{1}}{{2}}({a})({t})^2 = {u * t} {signed(R(a * t * t, 2))}$.",
            f"$s = {lx(ans)}$ m.",
        ]
        unit = "m"
    return dict(params=(u, a, t, ask_v), prompt=plain(p), promptLatex=p, unit=unit, canonical=ans, steps=steps)


def t_projectile(r: random.Random) -> dict:
    speed = r.choice([10, 20, 30, 40, 50])
    ang = r.choice([30, 45, 60])
    g = 10
    ask_range = r.random() < 0.5
    th = sp.rad(ang)
    if ask_range:
        val = sp.simplify(R(speed**2) * sp.sin(2 * th) / g)
        p = (f"A projectile is launched at ${speed}$ m/s at ${ang}^\\circ$ to the horizontal. Taking $g = 10$ m/s$^2$, "
             f"find its horizontal range. Give an exact value.")
        steps = [
            "Horizontal range: $R = \\dfrac{u^2 \\sin 2\\theta}{g}$.",
            f"$R = \\dfrac{{{speed}^2 \\sin {2 * ang}^\\circ}}{{10}} = \\dfrac{{{speed**2} \\times {lx(sp.sin(2 * th))}}}{{10}}$.",
            f"$R = {lx(val)}$ m.",
        ]
    else:
        val = sp.simplify(R(speed**2) * sp.sin(th) ** 2 / (2 * g))
        p = (f"A projectile is launched at ${speed}$ m/s at ${ang}^\\circ$ to the horizontal. Taking $g = 10$ m/s$^2$, "
             f"find the maximum height reached. Give an exact value.")
        steps = [
            "Maximum height: $H = \\dfrac{u^2 \\sin^2\\theta}{2g}$.",
            f"$H = \\dfrac{{{speed}^2 \\sin^2 {ang}^\\circ}}{{20}} = \\dfrac{{{speed**2} \\times {lx(sp.sin(th)**2)}}}{{20}}$.",
            f"$H = {lx(val)}$ m.",
        ]
    return dict(params=(speed, ang, ask_range), prompt=plain(p), promptLatex=p, unit="m", canonical=val, steps=steps)


def t_circuit(r: random.Random) -> dict:
    r1 = r.randint(2, 12)
    r2 = r.choice([2, 3, 4, 6, 8, 12])
    r3 = r.choice([2, 3, 4, 6, 8, 12])
    V = r.choice([6, 9, 12, 24])
    par = R(r2 * r3, r2 + r3)
    req = r1 + par
    cur = R(V) / req
    p = (f"A ${r1}\\,\\Omega$ resistor is connected in series with the parallel combination of a ${r2}\\,\\Omega$ and a "
         f"${r3}\\,\\Omega$ resistor. The circuit is connected to a ${V}$ V battery. Find the current drawn from the battery.")
    steps = [
        f"Parallel pair: $\\dfrac{{1}}{{R_p}} = \\dfrac{{1}}{{{r2}}} + \\dfrac{{1}}{{{r3}}}$, so $R_p = \\dfrac{{{r2} \\times {r3}}}{{{r2} + {r3}}} = {lx(par)}\\,\\Omega$.",
        f"Add the series resistor: $R = {r1} + {lx(par)} = {lx(req)}\\,\\Omega$.",
        f"Ohm's law: $I = \\dfrac{{V}}{{R}} = \\dfrac{{{V}}}{{{lx(req)}}} = {lx(cur)}$ A.",
    ]
    return dict(params=(r1, r2, r3, V), prompt=plain(p), promptLatex=p, unit="A", canonical=cur, steps=steps)


# --------------------------------------------------------------------------- Economics, Accounting & Finance

def t_equilibrium(r: random.Random) -> dict:
    b, d = r.randint(1, 5), r.randint(1, 5)
    P = r.randint(2, 20)
    Q = r.randint(5, 60)
    A = Q + b * P
    c = Q - d * P
    supply = f"{c} + {d}P" if c > 0 else (f"{d}P - {-c}" if c < 0 else f"{d}P")
    p = (f"The demand for a good is $Q_d = {A} - {b}P$ and the supply is $Q_s = {supply}$. "
         f"Find the market equilibrium price and quantity. Give your answer as $(P,\\ Q)$.")
    steps = [
        f"At equilibrium $Q_d = Q_s$: ${A} - {b}P = {c} + {d}P$.",
        f"Collect terms: ${A} - ({c}) = {b + d}P$, so ${A - c} = {b + d}P$ and $P = {P}$.",
        f"Substitute into demand: $Q = {A} - {b} \\times {P} = {Q}$.",
        f"Equilibrium: $(P,\\ Q) = ({P},\\ {Q})$.",
    ]
    return dict(params=(A, b, c, d), prompt=plain(p), promptLatex=p, unit=None, canonical=(I(P), I(Q)), steps=steps)


def t_elasticity(r: random.Random) -> dict:
    b = r.randint(1, 5)
    P = r.randint(2, 15)
    A = b * P + r.randint(5, 60)
    Q = A - b * P
    e = -R(b * P, Q)
    p = f"The demand for a good is $Q = {A} - {b}P$. Find the point price elasticity of demand at $P = {P}$."
    steps = [
        f"Find the quantity at $P = {P}$: $Q = {A} - {b} \\times {P} = {Q}$.",
        f"Differentiate demand: $\\dfrac{{dQ}}{{dP}} = -{b}$.",
        f"Point elasticity $= \\dfrac{{dQ}}{{dP}} \\times \\dfrac{{P}}{{Q}} = -{b} \\times \\dfrac{{{P}}}{{{Q}}} = {lx(e)}$.",
    ]
    return dict(params=(A, b, P), prompt=plain(p), promptLatex=p, unit=None, canonical=e, steps=steps)


def t_multiplier(r: random.Random) -> dict:
    mpc = r.choice([R(1, 2), R(3, 5), R(7, 10), R(3, 4), R(4, 5), R(9, 10)])
    G = r.choice([10, 20, 25, 40, 50, 100])
    k = 1 / (1 - mpc)
    dY = k * G
    p = (f"In a Keynesian economy the marginal propensity to consume is ${lx(mpc)}$. Government spending increases by "
         f"${G}$ billion. Find the spending multiplier and the resulting change in national income (GDP). "
         f"Give your answer as $(k,\\ \\Delta Y)$.")
    steps = [
        f"Multiplier: $k = \\dfrac{{1}}{{1 - MPC}} = \\dfrac{{1}}{{1 - {lx(mpc)}}} = {lx(k)}$.",
        f"Change in income: $\\Delta Y = k \\times \\Delta G = {lx(k)} \\times {G} = {lx(dY)}$.",
        f"Answer: $(k,\\ \\Delta Y) = \\left({lx(k)},\\ {lx(dY)}\\right)$.",
    ]
    return dict(params=(str(mpc), G), prompt=plain(p), promptLatex=p, unit=None, canonical=(k, dY), steps=steps)


def t_breakeven(r: random.Random) -> dict:
    vc = r.randint(3, 30)
    price = vc + r.randint(2, 25)
    cm = price - vc
    units = r.randint(50, 900)
    fc = cm * units
    p = (f"A business has fixed costs of {fc:,}. It sells each unit for {price}, and each unit has a variable cost of {vc}. "
         f"Find the contribution per unit and the break-even output in units. Give your answer as $(CM,\\ Q)$.")
    steps = [
        f"Contribution per unit = selling price $-$ variable cost per unit $= {price} - {vc} = {cm}$.",
        f"Break-even output $= \\dfrac{{\\text{{fixed costs}}}}{{\\text{{contribution per unit}}}} = \\dfrac{{{fc}}}{{{cm}}} = {units}$ units.",
        f"Answer: $(CM,\\ Q) = ({cm},\\ {units})$.",
    ]
    return dict(params=(fc, price, vc), prompt=plain(p), promptLatex=p, unit=None, canonical=(I(cm), I(units)), steps=steps)


def t_compound(r: random.Random) -> dict:
    P = r.choice([1000, 2000, 2500, 4000, 5000, 8000, 10000])
    rate = r.choice([2, 4, 5, 8, 10])
    n = r.randint(2, 5)
    fv = R(P) * (1 + R(rate, 100)) ** n
    p = (f"An amount of {P:,} is invested at {rate}% compound interest per year for {n} years. "
         f"Find the future value (give an exact value, or round to 2 decimal places).")
    steps = [
        "Compound interest future value: $FV = P(1 + r)^n$.",
        f"$FV = {P}(1 + {lx(R(rate, 100))})^{{{n}}} = {P} \\times {lx((1 + R(rate, 100))**n)}$.",
        f"$FV = {lx(fv)} \\approx {money(fv)}$.",
    ]
    mp = (f"You deposit {P:,} in an account that grows by {rate}% each year, with each year's growth reinvested. "
          f"How much is in the account after {n} years? (Give an exact value, or round to 2 decimal places.)")
    return dict(params=(P, rate, n), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit=None, canonical=fv, steps=steps, tolerance=ROUNDED_2DP_TOLERANCE)


def t_npv(r: random.Random) -> dict:
    I0 = r.choice([1000, 2000, 5000, 10000])
    c1 = r.choice([600, 800, 1200, 3000, 6000])
    c2 = r.choice([700, 900, 1500, 3500, 6500])
    rate = r.choice([5, 8, 10, 20])
    d = 1 + R(rate, 100)
    npv = -I0 + R(c1) / d + R(c2) / d**2
    p = (f"A project costs {I0:,} now and returns {c1:,} after one year and {c2:,} after two years. "
         f"The discount rate is {rate}% per year. Find the net present value (give an exact value, or round to 2 decimal places).")
    steps = [
        "$NPV = -I_0 + \\dfrac{C_1}{1 + r} + \\dfrac{C_2}{(1 + r)^2}$.",
        f"$NPV = -{I0} + \\dfrac{{{c1}}}{{{lx(d)}}} + \\dfrac{{{c2}}}{{{lx(d**2)}}} = -{I0} + {lx(sp.N(R(c1) / d, 8))} + {lx(sp.N(R(c2) / d**2, 8))}$ (rounded).",
        f"$NPV = {lx(npv)} \\approx {money(npv)}$.",
    ]
    mp = (f"A project requires {I0:,} today and pays back {c1:,} after one year and {c2:,} after two years. "
          f"At a required rate of {rate}% per year, what is the project's value today after subtracting its upfront cost? "
          f"(Give an exact value, or round to 2 decimal places.)")
    return dict(params=(I0, c1, c2, rate), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit=None, canonical=npv, steps=steps, tolerance=ROUNDED_2DP_TOLERANCE)


# --------------------------------------------------------------------------- Statistics & Computer Science

def t_zscore(r: random.Random) -> dict:
    data = [r.randint(2, 30) for _ in range(5)]
    data[0] += (-sum(data)) % 5
    mean = sum(data) // 5
    sd = r.choice([2, 3, 4, 5])
    xv = mean + r.choice([-3, -2, -1, 1, 2, 3]) * sd + r.choice([0, 0, 1])
    z = R(xv - mean, sd)
    vals = ", ".join(map(str, data))
    p = (f"A sample consists of the values {vals}, and the population standard deviation is ${sd}$. "
         f"Find the sample mean and the z-score of the value ${xv}$. Give your answer as $(\\bar{{x}},\\ z)$.")
    steps = [
        f"Sample mean: $\\bar{{x}} = \\dfrac{{{' + '.join(map(str, data))}}}{{5}} = \\dfrac{{{sum(data)}}}{{5}} = {mean}$.",
        f"Standardise: $z = \\dfrac{{x - \\bar{{x}}}}{{\\sigma}} = \\dfrac{{{xv} - {mean}}}{{{sd}}} = {lx(z)}$.",
        f"Answer: $(\\bar{{x}},\\ z) = \\left({mean},\\ {lx(z)}\\right)$.",
    ]
    return dict(params=tuple(data) + (sd, xv), prompt=plain(p), promptLatex=p, unit=None,
                canonical=(I(mean), z), steps=steps)


def t_bayes(r: random.Random) -> dict:
    prev = R(r.choice([1, 2, 5, 10]), 100)
    sens = R(r.choice([80, 90, 95, 99]), 100)
    fpr = R(r.choice([1, 2, 5, 10]), 100)
    post = prev * sens / (prev * sens + (1 - prev) * fpr)
    pc = lambda q: f"{float(q) * 100:g}\\%"
    p = (f"A condition affects ${pc(prev)}$ of a population. A test is positive for ${pc(sens)}$ of people who have the condition, "
         f"and gives a false positive for ${pc(fpr)}$ of people who do not. A person tests positive. "
         f"Find the probability that this person has the condition. Give your answer as an exact fraction.")
    steps = [
        "Bayes' theorem: $P(D \\mid +) = \\dfrac{P(+ \\mid D)P(D)}{P(+ \\mid D)P(D) + P(+ \\mid D^c)P(D^c)}$.",
        f"Numerator (true positives): ${lx(sens)} \\times {lx(prev)} = {lx(sens * prev)}$.",
        f"Add the false positives: ${lx(sens * prev)} + {lx(fpr)} \\times {lx(1 - prev)} = {lx(sens * prev + fpr * (1 - prev))}$.",
        f"$P(D \\mid +) = \\dfrac{{{lx(sens * prev)}}}{{{lx(sens * prev + fpr * (1 - prev))}}} = {lx(post)}$.",
    ]
    return dict(params=(str(prev), str(sens), str(fpr)), prompt=plain(p), promptLatex=p, unit=None, canonical=post, steps=steps)


def t_modular(r: random.Random) -> dict:
    kind = r.choice(["mod", "bin", "hex"])
    if kind == "mod":
        a = r.randint(3, 12)
        b = r.randint(3, 9)
        m = r.choice([5, 7, 8, 9, 11, 13])
        ans = pow(a, b, m)
        p = f"Find the remainder when ${a}^{{{b}}}$ is divided by ${m}$, that is, compute ${a}^{{{b}}} \\bmod {m}$."
        steps = [
            f"Reduce modulo ${m}$ as you go, so the numbers stay small: ${a} \\bmod {m} = {a % m}$.",
            f"Square and multiply, reducing modulo ${m}$ after each multiplication: ${a}^{{{b}}} = {a**b}$.",
            f"${a**b} = {a**b // m} \\times {m} + {ans}$, so ${a}^{{{b}}} \\bmod {m} = {ans}$.",
        ]
        params: tuple = (kind, a, b, m)
    elif kind == "bin":
        v = r.randint(17, 250)
        ans = v
        bits = bin(v)[2:]
        p = f"Convert the binary number ${bits}_2$ to decimal (base 10)."
        terms = " + ".join(f"2^{{{len(bits) - 1 - i}}}" for i, bt in enumerate(bits) if bt == "1")
        steps = [
            "Each binary digit is multiplied by a power of 2, starting with $2^0$ at the rightmost digit.",
            f"${bits}_2 = {terms}$.",
            f"Adding the place values gives ${v}$.",
        ]
        params = (kind, v)
    else:
        v = r.randint(17, 250)
        ans = v
        h = hex(v)[2:].upper()
        p = f"Convert the hexadecimal number ${h}_{{16}}$ to decimal (base 10)."
        steps = [
            "Each hexadecimal digit is multiplied by a power of 16, starting with $16^0$ at the rightmost digit.",
            f"${h}_{{16}} = {int(h[0], 16)} \\times 16 + {int(h[1], 16)}$ (A = 10, ..., F = 15).",
            f"$= {v}$.",
        ]
        params = (kind, v)
    return dict(params=params, prompt=plain(p), promptLatex=p, unit=None, canonical=I(ans), steps=steps)


# --------------------------------------------------------------------------- General finance & accounting math skills (v5)
# Universal quantitative skills (time value of money, fixed-income math, ratios). Original parametric
# problems; not tied to any exam body.

def _pct(q: Any) -> str:
    return f"{float(q) * 100:g}\\%"


# Absolute tolerance for answers that may be rounded to 2 decimal places. It is >= 0.0055 so both the
# half-up (5788.13) and half-even (5788.12) roundings of a half-cent value such as 5788.125 are accepted,
# while an answer that is off by a full cent (0.01) is still rejected. The engine treats any tolerance
# >= 0.005 as absolute (per element for pairs).
ROUNDED_2DP_TOLERANCE = 0.0055


def _money_tol(v: Any) -> float:
    return ROUNDED_2DP_TOLERANCE


def t_annuity(r: random.Random) -> dict:
    C = r.choice([500, 1000, 1500, 2000, 2500, 5000])
    rate = r.choice([4, 5, 6, 8, 10])
    n = r.randint(3, 6)
    i = R(rate, 100)
    pv = sp.simplify(C * (1 - (1 + i) ** (-n)) / i)
    fv = sp.simplify(C * ((1 + i) ** n - 1) / i)
    p = (f"An ordinary annuity pays {C:,} at the end of each year for {n} years. The interest rate is {rate}% per year. "
         f"Find the present value and the future value (at the time of the last payment) of the annuity. "
         f"Give your answer as $(PV,\\ FV)$, exact or rounded to 2 decimal places.")
    steps = [
        "Present value of an ordinary annuity: $PV = C\\,\\dfrac{1 - (1 + i)^{-n}}{i}$; future value: $FV = C\\,\\dfrac{(1 + i)^n - 1}{i}$.",
        f"$PV = {C}\\,\\dfrac{{1 - {lx(1 + i)}^{{-{n}}}}}{{{lx(i)}}} = {lx(pv)} \\approx {money(pv)}$.",
        f"$FV = {C}\\,\\dfrac{{{lx(1 + i)}^{{{n}}} - 1}}{{{lx(i)}}} = {lx(fv)} \\approx {money(fv)}$.",
        f"Answer: $(PV,\\ FV) = ({money(pv)},\\ {money(fv)})$.",
    ]
    mp = (f"A contract pays {C:,} at the end of each year for {n} years, with an annual rate of {rate}%. "
          f"Find the single lump sum today equivalent to all payments, and the accumulated total at the time of the final payment. "
          f"Give your answer as $(V_0,\\ V_T)$, exact or rounded to 2 decimal places.")
    return dict(params=(C, rate, n), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit=None, canonical=(pv, fv), steps=steps, tolerance=ROUNDED_2DP_TOLERANCE)


def t_irr(r: random.Random) -> dict:
    irr = r.choice([5, 8, 10, 12, 20, 25])
    I0 = r.choice([1000, 2000, 4000, 5000, 10000])
    g = 1 + R(irr, 100)
    # Choose C1 so that C2 = (I0 (1+r) - C1)(1+r) is a positive whole number (bounded search).
    candidates = []
    for c1 in range(10, int(I0 * g) - 10 + 1, 10):
        c2 = (I0 * g - c1) * g
        if c2 > 0 and c2.q == 1:
            candidates.append((c1, int(c2)))
    if not candidates:
        raise RuntimeError("no integer IRR cash flows")
    c1, c2 = r.choice(candidates)
    # C2 was built as (I0 g - C1) g, so x = g = 1 + r is the positive root of I0 x^2 - C1 x - C2 = 0.
    root = g
    ans = root - 1
    p = (f"A project costs {I0:,} now and returns {c1:,} after one year and {c2:,} after two years. "
         f"Find the internal rate of return (IRR) as a percentage. Give an exact value, or round to 2 decimal places.")
    steps = [
        f"Set NPV to zero: $-{I0} + \\dfrac{{{c1}}}{{1 + r}} + \\dfrac{{{c2}}}{{(1 + r)^2}} = 0$.",
        f"Let $x = 1 + r$ and multiply through by $x^2$: ${I0}x^2 - {c1}x - {c2} = 0$.",
        f"The quadratic formula gives the positive root $x = {lx(root)}$, so $r = {lx(ans)} = {_pct(ans)}$.",
    ]
    mp = (f"A project requires {I0:,} today and pays {c1:,} after one year and {c2:,} after two years. "
          f"Find the annual rate (as a percentage) at which the project breaks even in today's terms. "
          f"(Give an exact value, or round to 2 decimal places.)")
    return dict(params=(I0, c1, c2), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit="%", canonical=ans * 100, steps=steps, tolerance=ROUNDED_2DP_TOLERANCE, answerKind="percent")


def t_bond_price(r: random.Random) -> dict:
    F = r.choice([100, 1000])
    cpn = r.choice([4, 5, 6, 8, 10])
    y = r.choice([4, 5, 6, 8, 10, 12])
    freq = r.choice([1, 2])
    n_years = r.randint(2, 3) if freq == 1 else r.randint(1, 2)
    N = n_years * freq
    C = R(F * cpn, 100 * freq)
    per = R(y, 100 * freq)
    pv_coupons = sp.simplify(sum(C / (1 + per) ** t for t in range(1, N + 1)))
    price = sp.simplify(pv_coupons + F / (1 + per) ** N)
    freq_txt = "annually" if freq == 1 else "semiannually"
    yrs = f"{n_years} year" + ("s" if n_years > 1 else "")
    p = (f"A bond has a face value of {F:,} and pays a {cpn}% annual coupon {freq_txt}. It matures in {yrs}. "
         f"The yield is {y}% per year" + ("" if freq == 1 else " (compounded semiannually)")
         + ". Find the bond price (exact or rounded to 2 decimal places).")
    steps = [
        f"There are ${N}$ coupon periods; each coupon is $\\dfrac{{{F} \\times {lx(R(cpn, 100))}}}{{{freq}}} = {lx(C)}$ and the yield per period is ${_pct(per)}$.",
        f"Price = PV of coupons + PV of face value $= {lx(pv_coupons)} + \\dfrac{{{F}}}{{{lx(1 + per)}^{{{N}}}}}$.",
        f"Price $= {lx(price)} \\approx {money(price)}$.",
    ]
    per_txt = f"${lx(C)}$ at the end of each year" if freq == 1 else f"${lx(C)}$ every 6 months"
    mp = (f"A fixed-income note promises regular payments of {per_txt} plus a final repayment of {F:,} after {yrs}. "
          f"If investors require {y}% per year" + ("" if freq == 1 else " (compounded every 6 months)")
          + ", what is the fair amount to pay for this note today? (Exact or rounded to 2 decimal places.)")
    return dict(params=(F, cpn, y, freq, n_years), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit=None, canonical=price, steps=steps, tolerance=_money_tol(price))


def t_current_yield(r: random.Random) -> dict:
    F = 1000
    cpn = r.choice([4, 5, 6, 7, 8, 9, 10])
    price = r.choice([850, 900, 920, 950, 960, 1040, 1050, 1100, 1150, 1200])
    coupon = F * cpn // 100
    cy = R(coupon, price)
    p = (f"A bond with a face value of {F:,} pays a {cpn}% annual coupon and currently sells for {price:,}. "
         f"Find its current yield as a percentage (exact fraction, or rounded to 2 decimal places).")
    steps = [
        f"Annual coupon $= {F} \\times {lx(R(cpn, 100))} = {coupon}$.",
        "Current yield $= \\dfrac{\\text{annual coupon}}{\\text{current price}}$.",
        f"Current yield $= \\dfrac{{{coupon}}}{{{price}}} = {lx(cy)} \\approx {float(cy) * 100:.2f}\\%$.",
    ]
    mp = (f"A fixed-income security with a par repayment of {F:,} pays {coupon:,} in annual cash income and trades today at {price:,}. "
          f"What is its annual cash income as a percentage of today's trading price? (Exact fraction, or rounded to 2 decimal places.)")
    return dict(params=(cpn, price), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit="%", canonical=cy * 100, steps=steps, tolerance=ROUNDED_2DP_TOLERANCE, answerKind="percent")


def t_duration(r: random.Random) -> dict:
    F = 100
    cpn = r.choice([4, 5, 6, 8, 10])
    y = r.choice([5, 6, 8, 10])
    n = r.choice([2, 3])
    C = R(F * cpn, 100)
    yy = R(y, 100)
    cfs = [C] * (n - 1) + [C + F]
    pvs = [cf / (1 + yy) ** t for t, cf in enumerate(cfs, start=1)]
    price = sp.simplify(sum(pvs))
    dur = sp.simplify(sum(t * pv for t, pv in enumerate(pvs, start=1)) / price)
    p = (f"A bond with a face value of {F} pays a {cpn}% annual coupon and matures in {n} years. "
         f"The yield is {y}% per year. Find its Macaulay duration in years (exact or rounded to 2 decimal places).")
    steps = [
        "Macaulay duration $= \\dfrac{\\sum_t t \\cdot PV(CF_t)}{\\text{price}}$.",
        f"The price is ${' + '.join(lx(v) for v in pvs)} = {lx(price)}$.",
        f"Weighted sum $= {' + '.join(f'{t} \\times {lx(v)}' for t, v in enumerate(pvs, start=1))}$, so duration $= {lx(dur)} \\approx {float(dur):.2f}$ years.",
    ]
    return dict(params=(cpn, y, n), prompt=plain(p), promptLatex=p, unit="years", canonical=dur, steps=steps,
                tolerance=ROUNDED_2DP_TOLERANCE)


def t_hpr(r: random.Random) -> dict:
    p0 = r.choice([20, 25, 40, 50, 80, 100, 200])
    p1 = p0 + r.choice([-10, -5, -4, -2, 2, 4, 5, 8, 10, 15])
    if p1 <= 0:
        p1 = p0 + 2
    inc = r.choice([0, 1, 2, 3, 4, 5])
    hpr = R(p1 - p0 + inc, p0)
    income_txt = f" and receives a dividend of {inc} per share during the year" if inc else " and receives no dividend"
    p = (f"An investor buys a share for {p0}{income_txt}. At the end of the year the share is sold for {p1}. "
         f"Find the holding-period return as a percentage.")
    steps = [
        "Holding-period return $= \\dfrac{P_1 - P_0 + \\text{income}}{P_0}$.",
        f"HPR $= \\dfrac{{{p1} - {p0} + {inc}}}{{{p0}}} = \\dfrac{{{p1 - p0 + inc}}}{{{p0}}} = {lx(hpr)}$.",
        f"As a percentage: ${float(hpr) * 100:g}\\%$.",
    ]
    mp = (f"An investor buys a share for {p0}{income_txt}, and sells it a year later for {p1}. "
          f"What is the investor's total percentage gain over the year?")
    return dict(params=(p0, p1, inc), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit="%", canonical=hpr * 100, steps=steps, tolerance=ROUNDED_2DP_TOLERANCE, answerKind="percent")


def t_ratios(r: random.Random) -> dict:
    cl = r.choice([20, 25, 40, 50, 80, 100]) * 10
    inv = r.choice([2, 3, 4, 5, 6]) * cl // 10
    other = r.choice([4, 5, 6, 8, 10, 12, 15]) * cl // 10
    ca = inv + other
    cr = R(ca, cl)
    qr = R(ca - inv, cl)
    p = (f"A company has current assets of {ca:,}, of which inventory is {inv:,}, and current liabilities of {cl:,}. "
         f"Find the current ratio and the quick (acid-test) ratio. Give your answer as $(CR,\\ QR)$.")
    steps = [
        f"Current ratio $= \\dfrac{{\\text{{current assets}}}}{{\\text{{current liabilities}}}} = \\dfrac{{{ca}}}{{{cl}}} = {lx(cr)}$.",
        f"Quick assets $= {ca} - {inv} = {ca - inv}$.",
        f"Quick ratio $= \\dfrac{{{ca - inv}}}{{{cl}}} = {lx(qr)}$.",
        f"Answer: $(CR,\\ QR) = \\left({lx(cr)},\\ {lx(qr)}\\right)$.",
    ]
    mp = (f"A business holds {ca:,} in short-term resources (including {inv:,} of unsold stock) and owes {cl:,} due within a year. "
          f"Find (1) total short-term resources divided by short-term obligations, and "
          f"(2) short-term resources excluding unsold stock divided by short-term obligations. Give your answer as $(a,\\ b)$.")
    return dict(params=(ca, inv, cl), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit=None, canonical=(cr, qr), steps=steps)


def t_inventory(r: random.Random) -> dict:
    turn = r.choice([4, 5, 6, 8, 10, 12])
    avg = r.choice([500, 800, 1000, 1500, 2000, 2500])
    cogs = turn * avg
    days = R(365, turn)
    p = (f"A company has a cost of goods sold of {cogs:,} and an average inventory of {avg:,}. "
         f"Find the inventory turnover and the days in inventory (use 365 days). "
         f"Give your answer as $(\\text{{turnover}},\\ \\text{{days}})$.")
    steps = [
        f"Inventory turnover $= \\dfrac{{\\text{{cost of goods sold}}}}{{\\text{{average inventory}}}} = \\dfrac{{{cogs}}}{{{avg}}} = {turn}$.",
        f"Days in inventory $= \\dfrac{{365}}{{\\text{{turnover}}}} = \\dfrac{{365}}{{{turn}}} = {lx(days)}$.",
        f"Answer: $(\\text{{turnover}},\\ \\text{{days}}) = \\left({turn},\\ {lx(days)}\\right)$.",
    ]
    mp = (f"A retailer records {cogs:,} in annual cost of goods sold and holds {avg:,} of stock on average. "
          f"Find (1) how many times stock is sold and replaced per year, and "
          f"(2) the average number of days stock sits before sale (use 365 days). Give your answer as $(a,\\ b)$.")
    return dict(params=(cogs, avg), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit=None, canonical=(I(turn), days), steps=steps)


def t_wacc(r: random.Random) -> dict:
    we = r.choice([40, 50, 60, 70, 75, 80])
    wd = 100 - we
    re_ = r.choice([8, 10, 12, 14, 15, 16])
    rd = r.choice([4, 5, 6, 7, 8])
    tax = r.choice([20, 25, 30])
    wef, wdf, ref, rdf, tf = R(we, 100), R(wd, 100), R(re_, 100), R(rd, 100), R(tax, 100)
    wacc = wef * ref + wdf * rdf * (1 - tf)
    p = (f"A firm is financed by {we}% equity and {wd}% debt. The cost of equity is {re_}%, the cost of debt is {rd}%, "
         f"and the tax rate is {tax}%. Find the weighted average cost of capital (WACC) as a percentage.")
    steps = [
        "WACC $= w_E r_E + w_D r_D (1 - T)$.",
        f"WACC $= {lx(wef)} \\times {lx(ref)} + {lx(wdf)} \\times {lx(rdf)} \\times (1 - {lx(tf)})$.",
        f"WACC $= {lx(wef * ref)} + {lx(wdf * rdf * (1 - tf))} = {lx(wacc)} = {_pct(wacc)}$.",
    ]
    mp = (f"A company is funded {we}% by shareholders (who require {re_}% per year) and {wd}% by lenders "
          f"(charging {rd}% per year before tax). With a corporate tax rate of {tax}%, "
          f"what is the company's blended annual after-tax funding cost as a percentage?")
    return dict(params=(we, re_, rd, tax), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit="%", canonical=wacc * 100, steps=steps, tolerance=ROUNDED_2DP_TOLERANCE, answerKind="percent")


def t_capm(r: random.Random) -> dict:
    rf = r.choice([2, 3, 4, 5])
    prem = r.choice([4, 5, 6, 7, 8])
    beta = r.choice([R(1, 2), R(4, 5), R(6, 5), R(3, 2), I(2), R(3, 4)])
    er = R(rf, 100) + beta * R(prem, 100)
    p = (f"The risk-free rate is {rf}% and the market risk premium is {prem}%. A share has a beta of ${lx(beta)}$. "
         f"Using the CAPM, find the expected return of the share as a percentage.")
    steps = [
        "CAPM: $E(r) = r_f + \\beta \\times \\text{market risk premium}$.",
        f"$E(r) = {lx(R(rf, 100))} + {lx(beta)} \\times {lx(R(prem, 100))} = {lx(R(rf, 100))} + {lx(beta * R(prem, 100))}$.",
        f"$E(r) = {lx(er)} = {_pct(er)}$.",
    ]
    mp = (f"Government bills pay {rf}% per year and the broad equity market pays {prem}% above that. "
          f"A share has sensitivity $\\beta = {lx(beta)}$ to market moves. "
          f"What annual return should investors expect from this share, as a percentage?")
    return dict(params=(rf, prem, str(beta)), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit="%", canonical=er * 100, steps=steps, tolerance=ROUNDED_2DP_TOLERANCE, answerKind="percent")


def t_ddm_cost_of_equity(r: random.Random) -> dict:
    p0 = r.choice([20, 25, 40, 50, 80, 100])
    d1 = r.choice([1, 2, 3, 4, 5, 6])
    g = r.choice([2, 3, 4, 5, 6, 7])
    re_ = R(d1, p0) + R(g, 100)
    p = (f"A share currently trades at {p0} and is expected to pay a dividend of {d1} next year. "
         f"Dividends are expected to grow at a constant rate of {g}% per year. "
         f"Using the dividend growth (Gordon) model, find the cost of equity as a percentage.")
    mp = (f"A share trades at {p0} today. Next year it is expected to pay {d1} in cash to shareholders, "
          f"with that annual payout rising by {g}% each year forever. "
          f"What annual return (as a percentage) is implied by today's share price?")
    steps = [
        "Dividend growth model: $r_E = \\dfrac{D_1}{P_0} + g$.",
        f"$r_E = \\dfrac{{{d1}}}{{{p0}}} + {lx(R(g, 100))} = {lx(R(d1, p0))} + {lx(R(g, 100))}$.",
        f"$r_E = {lx(re_)} = {_pct(re_)}$.",
    ]
    return dict(params=(p0, d1, g), prompt=plain(p), promptLatex=p, mixedPrompt=plain(mp), mixedPromptLatex=mp,
                unit="%", canonical=re_ * 100, steps=steps, tolerance=ROUNDED_2DP_TOLERANCE, answerKind="percent")


# --------------------------------------------------------------------------- registry

TEMPLATES: dict[str, dict[str, Any]] = {}


def _reg(key: str, subject: str, topic: str, title: str, tags: list[str],
         build: Callable[[random.Random], dict], difficulty: int = 2,
         track_tags: list[str] | None = None, unverified_track_tags: list[str] | None = None,
         concept_lines: list[str] | None = None, *,
         method_family: str | None = None, accepted_method_families: list[str] | None = None,
         confusable_cluster: str | None = None, confusable_families: list[str] | None = None,
         prerequisite_ids: list[str] | None = None) -> None:
    family = method_family.strip() if isinstance(method_family, str) and method_family.strip() else None
    accepted: list[str] = []
    for f in ([family] if family else []) + list(accepted_method_families or []):
        if isinstance(f, str) and f.strip() and f.strip() not in accepted:
            accepted.append(f.strip())
    prereqs: list[str] = []
    for pid in prerequisite_ids or []:
        if pid not in prereqs:
            prereqs.append(pid)
    TEMPLATES[key] = dict(templateKey=key, syllabusCode=key, subject=subject, topic=topic, title=title,
                          methodTags=tags, difficulty=difficulty, build=build, tier="algojua_ip", isProof=False,
                          trackTags=list(track_tags or []), unverifiedTrackTags=list(unverified_track_tags or []),
                          conceptLines=list(concept_lines) if concept_lines else None,
                          methodFamily=family, acceptedMethodFamilies=accepted,
                          confusableCluster=(confusable_cluster.strip() or None) if isinstance(confusable_cluster, str) else None,
                          confusableFamilies=[f for f in dict.fromkeys(confusable_families or []) if f],
                          prerequisiteIds=prereqs)


# Track slugs: school tracks (nesa-s6, igcse-0580, ib-aa-sl), skill tracks (quant-finance,
# accounting-ratios, university-stem). Regional tracks (kcse-math, uneb-math, waec-math) are only
# listed as unverified, pending teacher review, and only where the topic genuinely matches.
_SEC_MATH = ["kcse-math", "uneb-math", "waec-math"]

_reg("IGCSE-0580-E2.5", "math", "Algebra", "Linear and fractional equations",
     ["clear_fraction", "collect_like_terms", "inverse_operations"], t_linear,
     track_tags=["igcse-0580"], unverified_track_tags=_SEC_MATH)
_reg("IGCSE-0580-E2.7", "math", "Algebra", "Simultaneous linear equations",
     ["elimination", "substitution"], t_simultaneous, 3,
     track_tags=["igcse-0580"], unverified_track_tags=_SEC_MATH)
_reg("IGCSE-0580-E3.2", "math", "Coordinate geometry", "Gradient and y-intercept of a straight line",
     ["gradient_formula", "substitute_point"], t_line,
     track_tags=["igcse-0580"], unverified_track_tags=_SEC_MATH)
_reg("IGCSE-0580-E5.3", "math", "Mensuration", "Volume of cylinders and cones",
     ["volume_formula", "substitute_values"], t_mensuration,
     track_tags=["igcse-0580"], unverified_track_tags=_SEC_MATH)
_reg("IGCSE-0580-E8.3", "math", "Probability", "Combined probability without replacement",
     ["dependent_events", "multiply_probabilities"], t_probability, 3,
     track_tags=["igcse-0580"], unverified_track_tags=_SEC_MATH)
_reg("IB-AA-SL-1.3", "math", "Sequences and series", "Geometric sequences: nth term and sum",
     ["geometric_nth_term", "geometric_sum"], t_geometric,
     track_tags=["ib-aa-sl"], unverified_track_tags=_SEC_MATH)
_reg("IB-AA-SL-2.4", "math", "Functions", "Quadratic discriminant and vertex",
     ["discriminant", "axis_of_symmetry"], t_quadratic, 3,
     track_tags=["ib-aa-sl"], unverified_track_tags=_SEC_MATH)
_reg("IB-AA-SL-2.9", "math", "Functions", "Exponential and logarithmic equations",
     ["same_base", "log_exp_form"], t_log, 3,
     track_tags=["ib-aa-sl"], unverified_track_tags=["uneb-math", "waec-math"])
_reg("IB-AA-SL-5.3", "math", "Calculus", "Chain rule derivative at a point",
     ["chain_rule", "power_rule", "evaluate_at_point"], t_derivative, 3,
     track_tags=["ib-aa-sl", "university-stem"], unverified_track_tags=["uneb-math"])
_reg("IB-AA-SL-5.5", "math", "Calculus", "Definite integrals",
     ["antiderivative", "evaluate_limits"], t_integral,
     track_tags=["ib-aa-sl", "university-stem"], unverified_track_tags=["uneb-math"])
_reg("NESA-S6-MATH-C1", "math", "Limits", "Limits with indeterminate forms",
     ["factorisation", "lhopital"], t_limit,
     track_tags=["nesa-s6", "university-stem"])
_reg("NESA-S6-MATH-C2", "math", "Integration", "Integration by substitution",
     ["substitution", "change_limits"], t_substitution, 3,
     track_tags=["nesa-s6", "university-stem"], unverified_track_tags=["uneb-math"])
_reg("NESA-S6-MATH-M1", "math", "Matrices", "Determinants of 2x2 and 3x3 matrices",
     ["determinant_2x2", "cofactor_expansion"], t_determinant,
     track_tags=["nesa-s6", "university-stem"], unverified_track_tags=["uneb-math"])
_reg("NESA-S6-PHY-K1", "physics", "Kinematics", "SUVAT equations",
     ["select_suvat_equation", "substitute_values"], t_suvat,
     track_tags=["nesa-s6"])
_reg("NESA-S6-PHY-M2", "physics", "Projectile motion", "Projectile range and maximum height",
     ["resolve_components", "projectile_formula"], t_projectile, 3,
     track_tags=["nesa-s6"])
_reg("NESA-S6-PHY-E1", "physics", "Electricity", "Series-parallel DC circuits",
     ["parallel_resistance", "series_resistance", "ohms_law"], t_circuit, 3,
     track_tags=["nesa-s6"])
_reg("ECON-MIC-1.2", "economics", "Markets", "Market equilibrium price and quantity",
     ["set_demand_equal_supply", "substitute_back"], t_equilibrium,
     track_tags=["university-stem"])
_reg("ECON-MIC-1.5", "economics", "Elasticity", "Point price elasticity of demand",
     ["differentiate_demand", "elasticity_formula"], t_elasticity, 3,
     track_tags=["university-stem"])
_reg("ECON-MAC-2.1", "economics", "Macroeconomic models", "Keynesian spending multiplier",
     ["multiplier_formula", "scale_by_injection"], t_multiplier,
     track_tags=["university-stem"])
_reg("ACC-FIN-1.1", "accounting", "Cost-volume-profit", "Contribution margin and break-even units",
     ["contribution_margin", "break_even_formula"], t_breakeven,
     track_tags=["accounting-ratios", "quant-finance", "university-stem"])
_reg("ACC-FIN-2.1", "accounting", "Time value of money", "Compound interest future value",
     ["compound_interest_formula"], t_compound,
     track_tags=["quant-finance", "university-stem"], unverified_track_tags=["kcse-math", "waec-math"])
_reg("ACC-FIN-2.3", "accounting", "Investment appraisal", "Net present value of cash flows",
     ["discount_cash_flows", "sum_present_values"], t_npv, 3,
     track_tags=["quant-finance", "university-stem"])
_reg("STAT-INF-1.1", "statistics", "Descriptive statistics", "Sample mean and z-score",
     ["sample_mean", "standardise"], t_zscore,
     track_tags=["university-stem", "quant-finance"], unverified_track_tags=["uneb-math"])
_reg("STAT-INF-2.2", "statistics", "Conditional probability", "Bayes' theorem posterior probability",
     ["bayes_theorem", "total_probability"], t_bayes, 3,
     track_tags=["university-stem", "quant-finance"])
_reg("CS-ALG-1.1", "cs", "Number representation", "Modular arithmetic and base conversion",
     ["modular_reduction", "place_value"], t_modular,
     track_tags=["university-stem"])

# v5: general finance & accounting math skills (universal quantitative skills, no exam-body branding).
_reg("fin_pv_fv_annuity", "accounting", "Time value of money", "Present and future value of an ordinary annuity",
     ["annuity_pv_formula", "annuity_fv_formula"], t_annuity, 3,
     track_tags=["quant-finance", "university-stem"],
     concept_lines=["An ordinary annuity pays the same amount at the end of every period.",
                    "Its present value discounts each payment back to today; its future value compounds each payment to the last payment.",
                    "Use PV = C(1 - (1+i)^-n)/i and FV = C((1+i)^n - 1)/i."])
_reg("fin_irr_two_period", "accounting", "Investment appraisal", "Internal rate of return of a two-period project",
     ["set_npv_zero", "quadratic_formula"], t_irr, 3,
     track_tags=["quant-finance", "university-stem"],
     concept_lines=["The IRR is the discount rate that makes a project's NPV exactly zero.",
                    "For two periods, substituting x = 1 + r turns the NPV equation into a quadratic.",
                    "Solve the quadratic and keep the positive root."])
_reg("fin_bond_price", "accounting", "Fixed-income math", "Price of an annual or semiannual coupon bond",
     ["discount_cash_flows", "coupons_per_period"], t_bond_price, 3,
     track_tags=["quant-finance", "university-stem"],
     concept_lines=["A bond's price is the present value of its future coupons plus the present value of its face value.",
                    "For semiannual coupons, halve the annual coupon and the annual yield, and double the number of years."])
_reg("fin_current_yield", "accounting", "Fixed-income math", "Bond current yield",
     ["annual_coupon", "ratio"], t_current_yield,
     track_tags=["quant-finance", "university-stem"],
     concept_lines=["Current yield compares a bond's annual coupon with the price you pay today.",
                    "Current yield = annual coupon / current price."])
_reg("fin_macaulay_duration", "accounting", "Fixed-income math", "Macaulay duration of a short coupon bond",
     ["present_value_weights", "weighted_average_time"], t_duration, 3,
     track_tags=["quant-finance", "university-stem"],
     concept_lines=["Macaulay duration is the weighted average time until a bond's cash flows are received.",
                    "Each weight is the present value of that cash flow divided by the bond price."])
_reg("fin_holding_period_return", "accounting", "Returns", "Holding-period return with income",
     ["capital_gain", "income_yield"], t_hpr,
     track_tags=["quant-finance", "university-stem"],
     concept_lines=["Holding-period return measures the total gain over the time you hold an investment.",
                    "HPR = (ending price - starting price + income) / starting price."])
_reg("acc_current_quick_ratios", "accounting", "Liquidity ratios", "Current ratio and quick ratio",
     ["current_ratio", "quick_ratio"], t_ratios,
     track_tags=["accounting-ratios", "university-stem"],
     concept_lines=["Liquidity ratios compare short-term assets with short-term liabilities.",
                    "Current ratio = current assets / current liabilities.",
                    "Quick ratio removes inventory: (current assets - inventory) / current liabilities."])
_reg("acc_inventory_turnover_days", "accounting", "Efficiency ratios", "Inventory turnover and days in inventory",
     ["inventory_turnover", "days_in_inventory"], t_inventory,
     track_tags=["accounting-ratios", "university-stem"],
     concept_lines=["Inventory turnover shows how many times inventory is sold and replaced in a year.",
                    "Turnover = cost of goods sold / average inventory; days in inventory = 365 / turnover."])
_reg("fin_wacc", "accounting", "Cost of capital", "Weighted average cost of capital with tax shield",
     ["capital_weights", "after_tax_cost_of_debt"], t_wacc, 3,
     track_tags=["quant-finance", "university-stem"],
     concept_lines=["WACC is the average return a firm must earn for its investors, weighted by funding source.",
                    "Interest on debt is tax-deductible, so debt enters at r_D(1 - T).",
                    "WACC = w_E r_E + w_D r_D (1 - T)."])
_reg("fin_capm_expected_return", "accounting", "Cost of capital", "CAPM expected return",
     ["beta_risk", "market_risk_premium"], t_capm,
     track_tags=["quant-finance", "university-stem"],
     concept_lines=["The CAPM says an asset's expected return rises with its sensitivity to market risk (beta).",
                    "Expected return = risk-free rate + beta x market risk premium."])
_reg("fin_ddm_cost_of_equity", "accounting", "Cost of capital", "Cost of equity via dividend growth model",
     ["dividend_growth_model", "cost_of_equity"], t_ddm_cost_of_equity,
     track_tags=["quant-finance", "university-stem"],
     concept_lines=["Under constant dividend growth, share price equals next year's dividend divided by (r_E - g).",
                    "Rearranging gives cost of equity: r_E = D_1 / P_0 + g."])



# --------------------------------------------------------------------------- v5.1 template metadata
# method_family: canonical method slug. prerequisite_ids: at most 2 existing template keys (hand-written).
# confusable_cluster: one of the 4 approved clusters; confusable_families is derived from the cluster.

MAX_PREREQUISITES = 2
CONFUSABLE_CLUSTERS = ("tvm_discounting", "ratios_returns", "equation_types", "cost_of_capital")

_METADATA: dict[str, dict[str, Any]] = {
    # Equation types
    "IGCSE-0580-E2.5": dict(method_family="linear_equation", confusable_cluster="equation_types"),
    "IGCSE-0580-E2.7": dict(method_family="simultaneous_equations", confusable_cluster="equation_types",
                            prerequisite_ids=["IGCSE-0580-E2.5"]),
    "IB-AA-SL-2.4": dict(method_family="quadratic_equation",
                         accepted_method_families=["quadratic_formula", "factoring", "completing_the_square"],
                         confusable_cluster="equation_types", prerequisite_ids=["IGCSE-0580-E2.5"]),
    "IB-AA-SL-2.9": dict(method_family="logarithmic_equation", accepted_method_families=["exponential_equation"],
                         confusable_cluster="equation_types", prerequisite_ids=["IGCSE-0580-E2.5"]),
    # Time value of money / discounting
    "ACC-FIN-2.1": dict(method_family="compound_interest", confusable_cluster="tvm_discounting"),
    "fin_pv_fv_annuity": dict(method_family="annuity_pv", accepted_method_families=["annuity_fv"],
                             confusable_cluster="tvm_discounting", prerequisite_ids=["ACC-FIN-2.1"]),
    "ACC-FIN-2.3": dict(method_family="npv", confusable_cluster="tvm_discounting", prerequisite_ids=["ACC-FIN-2.1"]),
    "fin_irr_two_period": dict(method_family="irr", confusable_cluster="tvm_discounting",
                              prerequisite_ids=["ACC-FIN-2.3", "IB-AA-SL-2.4"]),
    "fin_bond_price": dict(method_family="bond_pricing", confusable_cluster="tvm_discounting",
                          prerequisite_ids=["ACC-FIN-2.1", "fin_pv_fv_annuity"]),
    "fin_macaulay_duration": dict(method_family="macaulay_duration", prerequisite_ids=["fin_bond_price"]),
    # Ratios and returns
    "acc_current_quick_ratios": dict(method_family="current_ratio", accepted_method_families=["quick_ratio"],
                                    confusable_cluster="ratios_returns"),
    "acc_inventory_turnover_days": dict(method_family="inventory_turnover", confusable_cluster="ratios_returns"),
    "fin_current_yield": dict(method_family="current_yield", confusable_cluster="ratios_returns",
                             prerequisite_ids=["fin_bond_price"]),
    "fin_holding_period_return": dict(method_family="holding_period_return", confusable_cluster="ratios_returns"),
    # Cost of capital
    "fin_wacc": dict(method_family="wacc", confusable_cluster="cost_of_capital",
                    prerequisite_ids=["fin_capm_expected_return", "fin_ddm_cost_of_equity"]),
    "fin_capm_expected_return": dict(method_family="capm", confusable_cluster="cost_of_capital"),
    "fin_ddm_cost_of_equity": dict(method_family="dividend_growth", confusable_cluster="cost_of_capital",
                                  prerequisite_ids=["fin_holding_period_return"]),
    # Other upstream dependencies
    "IGCSE-0580-E3.2": dict(method_family="straight_line_gradient", prerequisite_ids=["IGCSE-0580-E2.5"]),
    "IGCSE-0580-E5.3": dict(method_family="mensuration_volume"),
    "IGCSE-0580-E8.3": dict(method_family="dependent_probability"),
    "IB-AA-SL-1.3": dict(method_family="geometric_sequence"),
    "IB-AA-SL-5.3": dict(method_family="chain_rule_derivative"),
    "IB-AA-SL-5.5": dict(method_family="definite_integral", prerequisite_ids=["IB-AA-SL-5.3"]),
    "NESA-S6-MATH-C1": dict(method_family="limits", prerequisite_ids=["IB-AA-SL-2.4"]),
    "NESA-S6-MATH-C2": dict(method_family="integration_by_substitution", prerequisite_ids=["IB-AA-SL-5.5"]),
    "NESA-S6-MATH-M1": dict(method_family="matrix_determinant"),
    "NESA-S6-PHY-K1": dict(method_family="suvat", prerequisite_ids=["IGCSE-0580-E2.5"]),
    "NESA-S6-PHY-M2": dict(method_family="projectile_motion", prerequisite_ids=["NESA-S6-PHY-K1"]),
    "NESA-S6-PHY-E1": dict(method_family="series_parallel_circuits"),
    "ECON-MIC-1.2": dict(method_family="market_equilibrium", prerequisite_ids=["IGCSE-0580-E2.5"]),
    "ECON-MIC-1.5": dict(method_family="price_elasticity", prerequisite_ids=["IGCSE-0580-E3.2", "ECON-MIC-1.2"]),
    "ECON-MAC-2.1": dict(method_family="spending_multiplier"),
    "ACC-FIN-1.1": dict(method_family="break_even_analysis"),
    "STAT-INF-1.1": dict(method_family="z_score"),
    "STAT-INF-2.2": dict(method_family="bayes_theorem", prerequisite_ids=["IGCSE-0580-E8.3"]),
    "CS-ALG-1.1": dict(method_family="modular_arithmetic"),
}


def _apply_metadata(key: str, meta: dict[str, Any]) -> None:
    t = TEMPLATES[key]
    family = meta.get("method_family")
    family = family.strip() if isinstance(family, str) and family.strip() else None
    accepted: list[str] = []
    for f in ([family] if family else []) + list(meta.get("accepted_method_families") or []):
        if isinstance(f, str) and f.strip() and f.strip() not in accepted:
            accepted.append(f.strip())
    t["methodFamily"] = family
    t["acceptedMethodFamilies"] = accepted
    cluster = meta.get("confusable_cluster")
    t["confusableCluster"] = cluster.strip() if isinstance(cluster, str) and cluster.strip() else None
    t["prerequisiteIds"] = list(dict.fromkeys(meta.get("prerequisite_ids") or []))


_METADATA_FINALIZED = False


def _finalize_metadata() -> None:
    """Apply hand-written metadata and derive confusable_families from each cluster (idempotent)."""
    global _METADATA_FINALIZED
    if _METADATA_FINALIZED:
        return
    for key, meta in _METADATA.items():
        if key in TEMPLATES:
            _apply_metadata(key, meta)
    members: dict[str, list[str]] = {}
    for t in TEMPLATES.values():
        if t["confusableCluster"] and t["methodFamily"]:
            fams = members.setdefault(t["confusableCluster"], [])
            if t["methodFamily"] not in fams:
                fams.append(t["methodFamily"])
    for t in TEMPLATES.values():
        explicit = list(t.get("confusableFamilies") or [])
        if t["confusableCluster"]:
            derived = [f for f in members.get(t["confusableCluster"], []) if f != t["methodFamily"]]
            t["confusableFamilies"] = list(dict.fromkeys(explicit + derived))
        else:
            t["confusableFamilies"] = explicit
    _METADATA_FINALIZED = True


def validate_template_metadata() -> dict[str, Any]:
    """Check v5.1 metadata invariants. Returns {ok, errors, templateCount, clusters, prerequisites}."""
    _finalize_metadata()
    errors: list[str] = []
    unknown_meta = sorted(k for k in _METADATA if k not in TEMPLATES)
    for k in unknown_meta:
        errors.append(f"metadata for unknown template {k}")
    prereq_edges = 0
    for key, t in TEMPLATES.items():
        prereqs = t["prerequisiteIds"]
        prereq_edges += len(prereqs)
        if len(prereqs) > MAX_PREREQUISITES:
            errors.append(f"{key}: more than {MAX_PREREQUISITES} prerequisites")
        if key in prereqs:
            errors.append(f"{key}: lists itself as a prerequisite")
        for pid in prereqs:
            if pid not in TEMPLATES:
                errors.append(f"{key}: prerequisite {pid} does not exist")
        if t["confusableCluster"]:
            if t["confusableCluster"] not in CONFUSABLE_CLUSTERS:
                errors.append(f"{key}: unknown confusable cluster {t['confusableCluster']}")
            if not t["methodFamily"]:
                errors.append(f"{key}: in cluster {t['confusableCluster']} without a method_family")
            elif t["methodFamily"] not in t["acceptedMethodFamilies"]:
                errors.append(f"{key}: method_family not in accepted_method_families")
        for f in t["confusableFamilies"]:
            if f == t["methodFamily"]:
                errors.append(f"{key}: lists its own method_family as confusable")
    # Cycle detection over prerequisite edges (DFS colours).
    colour: dict[str, int] = {}

    def visit(k: str, path: list[str]) -> None:
        colour[k] = 1
        for pid in TEMPLATES[k]["prerequisiteIds"]:
            if pid not in TEMPLATES:
                continue
            if colour.get(pid) == 1:
                errors.append("prerequisite cycle: " + " -> ".join(path + [k, pid]))
            elif not colour.get(pid):
                visit(pid, path + [k])
        colour[k] = 2

    for k in TEMPLATES:
        if not colour.get(k):
            visit(k, [])
    clusters: dict[str, dict[str, Any]] = {}
    for c in CONFUSABLE_CLUSTERS:
        ts = [t for t in TEMPLATES.values() if t["confusableCluster"] == c]
        clusters[c] = {
            "templates": [t["templateKey"] for t in ts],
            "methodFamilies": sorted({t["methodFamily"] for t in ts if t["methodFamily"]}),
        }
        if len(ts) < 2:
            errors.append(f"cluster {c}: fewer than 2 templates")
        if len(clusters[c]["methodFamilies"]) < 3:
            errors.append(f"cluster {c}: fewer than 3 distinct method families")
    return {
        "ok": not errors,
        "errors": errors,
        "templateCount": len(TEMPLATES),
        "clusters": clusters,
        "templatesWithPrerequisites": sum(1 for t in TEMPLATES.values() if t["prerequisiteIds"]),
        "prerequisiteEdges": prereq_edges,
    }


_finalize_metadata()


def list_templates() -> list[dict[str, Any]]:
    keys = ("templateKey", "syllabusCode", "subject", "topic", "title", "methodTags", "difficulty", "tier", "isProof",
            "trackTags", "unverifiedTrackTags",
            "methodFamily", "acceptedMethodFamilies", "confusableCluster", "confusableFamilies", "prerequisiteIds")
    _finalize_metadata()
    return [{k: (list(t[k]) if isinstance(t[k], list) else t[k]) for k in keys} for t in TEMPLATES.values()]


_BUILD_CACHE: dict[tuple[str, int], dict[str, Any]] = {}
_BUILD_CACHE_MAX = 4096


def _build(template_key: str, seed: int) -> dict[str, Any]:
    """Build (template_key, seed) once per process; results are treated as read-only by callers."""
    ck = (template_key, seed)
    hit = _BUILD_CACHE.get(ck)
    if hit is None:
        hit = TEMPLATES[template_key]["build"](random.Random(seed))
        if len(_BUILD_CACHE) >= _BUILD_CACHE_MAX:
            _BUILD_CACHE.clear()
        _BUILD_CACHE[ck] = hit
    return hit


def isomorphic_seed_for(template_key: str, seed: int) -> int:
    """Deterministic seed for the worked example, guaranteed to use different numbers than ``seed``."""
    base = _build(template_key, seed)
    cand = (seed * 1103515245 + 12345 + sum(ord(ch) for ch in template_key) * 7919) % (2**31 - 1)
    for _ in range(10000):
        if cand != seed:
            other = _build(template_key, cand)
            if repr(other["params"]) != repr(base["params"]) and other["promptLatex"] != base["promptLatex"]:
                return cand
        cand = (cand + 1) % (2**31 - 1)
    raise RuntimeError("could not find an isomorphic seed")


def generate_variant(template_key: str, seed: int) -> dict[str, Any]:
    t = TEMPLATES[template_key]
    v = _build(template_key, seed)
    iso = isomorphic_seed_for(template_key, seed)
    w = _build(template_key, iso)
    canonical = v["canonical"]
    return {
        "templateKey": t["templateKey"],
        "syllabusCode": t["syllabusCode"],
        "subject": t["subject"],
        "topic": t["topic"],
        "title": t["title"],
        "seed": seed,
        "prompt": v["prompt"],
        "promptLatex": v["promptLatex"],
        "mixedPrompt": v.get("mixedPrompt", v["prompt"]),
        "mixedPromptLatex": v.get("mixedPromptLatex", v["promptLatex"]),
        "unit": v["unit"],
        "methodTags": list(t["methodTags"]),
        "canonicalExpr": canon(canonical),
        "answerLatex": to_latex(canonical),
        "tolerance": float(v.get("tolerance", 1e-4)),
        "isomorphicSeed": iso,
        "isomorphicExample": {
            "seed": iso,
            "prompt": w["prompt"],
            "promptLatex": w["promptLatex"],
            "steps": list(w["steps"]),
            "finalAnswerLatex": to_latex(w["canonical"]),
        },
        "trackTags": list(t["trackTags"]),
        "unverifiedTrackTags": list(t["unverifiedTrackTags"]),
        "answerKind": v.get("answerKind", "number"),
        "walkthrough": build_walkthrough(template_key, w, iso),
    }


# --------------------------------------------------------------------------- Learn-Then-Prove novice walkthrough (v5)

def _concept_lines(t: dict[str, Any], w: dict[str, Any]) -> list[str]:
    """At most 3 short concept lines: explicit ones if registered, else topic/title + the method step."""
    if t.get("conceptLines"):
        lines = list(t["conceptLines"])
    else:
        lines = [f"{t['topic']}: {t['title']}."]
        if w["steps"]:
            lines.append(w["steps"][0])
    return [ln for ln in lines if ln][:3]


# Step labels use letters so the labels themselves never look like a numeric answer.
_STEP_LABELS = "abcdefghij"


def _reveals_answer(text: str, final_latex: str, final_plain: str) -> bool:
    """True if ``text`` contains the final answer (as LaTeX, or as a standalone plain value)."""
    if final_latex and final_latex in text:
        return True
    if len(final_plain) >= 2 and re.search(r"(?<![\d.])" + re.escape(final_plain) + r"(?![\d.])", text):
        return True
    return False


def _fallback_step(t: dict[str, Any], w: dict[str, Any], final_latex: str, final_plain: str) -> str:
    candidates = list(t.get("conceptLines") or [])
    candidates.append(f"Use the method for {t['topic'].lower()}: {t['title'].lower()}.")
    candidates.append("Use the method from the worked example and finish the last step.")
    candidates.append("Finish the last step.")
    for c in candidates:
        if c and not _reveals_answer(c, final_latex, final_plain):
            return c
    return "Finish the last step."


def build_walkthrough(template_key: str, w: dict[str, Any], iso_seed: int) -> dict[str, Any]:
    """Walkthrough built from the isomorphic worked example ``w`` (different numbers from the solo problem).

    Screen 3 is a 1-step completion: the worked example with every step except the last shown, and the
    student supplies the final result. Steps that already state the final answer are not shown.
    ``completionAnswerExpr`` is the answer key and must stay on the server.
    """
    t = TEMPLATES[template_key]
    final_latex = to_latex(w["canonical"])
    final_plain = canon(w["canonical"])
    shown = [s for s in w["steps"][:-1] if not _reveals_answer(s, final_latex, final_plain)]
    if not shown:
        # Every earlier step happened to contain the answer text (often only as part of a larger number,
        # e.g. answer 20 inside 2000). Show a method step instead so the completion screen is never empty.
        shown = [_fallback_step(t, w, final_latex, final_plain)]
    percent = w.get("answerKind") == "percent"
    ask = "Give the final answer" + (" as a percentage" if percent else "") + "."
    completion_latex = (
        f"Worked example: {w['promptLatex']} "
        + ("Steps so far: " + " ".join(f"[{_STEP_LABELS[i - 1]}] {s}" for i, s in enumerate(shown, start=1)) + " " if shown else "")
        + f"Complete the last step. {ask}"
    )
    return {
        "isomorphicSeed": iso_seed,
        "conceptLines": _concept_lines(t, w),
        "workedExample": {
            "seed": iso_seed,
            "prompt": w["prompt"],
            "promptLatex": w["promptLatex"],
            "steps": list(w["steps"]),
            "finalAnswerLatex": final_latex,
        },
        "completionPrompt": plain(completion_latex),
        "completionPromptLatex": completion_latex,
        "completionUnit": "%" if percent else w["unit"],
        "completionAnswerKind": "percent" if percent else "number",
        "completionAnswerExpr": final_plain,
        "completionAnswerLatex": final_latex,
        "completionTolerance": float(w.get("tolerance", 1e-4)),
    }
