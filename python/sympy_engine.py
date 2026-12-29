#!/usr/bin/env python3
"""Algojua v4 deterministic math engine (JSON on stdin -> JSON on stdout).

Actions:
  {"action": "list"}
  {"action": "variant", "templateKey": "IGCSE-0580-E2.5", "seed": 42}
  {"action": "grade", "submittedLatex": "\\frac{1}{2}", "canonicalExpr": "1/2", "tolerance": 1e-4}
  {"action": "localize_error", "originalEq": "2x + 5 = 17", "studentSteps": ["2x = 12", "x = 6"], "variable": "x"}

Student input is never evaluated as Python: LaTeX / plain math is normalised to a small
arithmetic syntax, tokenised, and parsed by a recursive-descent parser that builds SymPy
objects directly. There is no eval/exec/sympify on user strings.
"""
from __future__ import annotations

import json
import math
import os
import re
import sys
from typing import Any

import sympy
from sympy import Integer, Rational

MAX_INPUT_LEN = 300
MAX_TOKENS = 200
MAX_EXPONENT = 256
MAX_FACTORIAL = 20
MAX_DIGITS = 30
# A grading tolerance >= this value is an absolute tolerance; smaller values are relative.
ABSOLUTE_TOLERANCE_MIN = 0.005


class ParseFailure(Exception):
    """The submitted answer could not be read as a mathematical expression."""


# --------------------------------------------------------------------------- normalisation

_TEXT_CMD = re.compile(
    r"\\(?:text|textrm|textit|textbf|mathrm|mathbf|mathit|mathsf|operatorname|mbox|hbox|units)\s*\{([^{}]*)\}"
)
_DROP_CMDS = [
    "\\displaystyle", "\\textstyle", "\\limits", "\\left", "\\right",
    "\\bigl", "\\bigr", "\\Bigl", "\\Bigr", "\\biggl", "\\biggr", "\\Biggl", "\\Biggr",
    "\\big", "\\Big", "\\bigg", "\\Bigg",
]
_SPACES = ["\\qquad", "\\quad", "\\enspace", "\\thinspace", "\\,", "\\;", "\\:", "\\ ", "\\!"]
_UNICODE = {
    "\u2212": "-", "\u2013": "-", "\u2014": "-", "\u2010": "-", "\u2011": "-",
    "\u00d7": "*", "\u22c5": "*", "\u00b7": "*", "\u2219": "*", "\u2022": "*",
    "\u00f7": "/", "\u2044": "/",
    "\u03c0": " pi ", "\u221a": "\\sqrt", "\u221e": " oo ",
    "\u00b2": "^(2)", "\u00b3": "^(3)", "\u00b9": "^(1)", "\u2070": "^(0)",
    "\u2074": "^(4)", "\u2075": "^(5)", "\u2076": "^(6)", "\u2077": "^(7)",
    "\u2078": "^(8)", "\u2079": "^(9)", "\u207b": "^(-)",
    "\u00a0": " ", "\u202f": " ", "\u2009": " ", "\u200b": "", "\u200a": " ",
    "\u2248": "=", "\u2032": "'",
}
_TOKENS = [
    ("\\dfrac", "\\frac"), ("\\tfrac", "\\frac"), ("\\cfrac", "\\frac"),
    ("\\cdot", "*"), ("\\times", "*"), ("\\ast", "*"), ("\\div", "/"),
    ("\\pi", " pi "), ("\\infty", " oo "),
    ("\\%", "%"),
    ("\\leq", "<="), ("\\geq", ">="),
    ("\\lvert", "|"), ("\\rvert", "|"), ("\\vert", "|"),
    ("\\lbrack", "("), ("\\rbrack", ")"),
]


def _skip_spaces(s: str, i: int) -> int:
    while i < len(s) and s[i] == " ":
        i += 1
    return i


def _read_group(s: str, i: int, single_digit: bool) -> tuple[str, int]:
    """Read a LaTeX argument: {...}, a \\command, a number, or one character."""
    i = _skip_spaces(s, i)
    if i >= len(s):
        raise ParseFailure("incomplete expression")
    c = s[i]
    if c == "{":
        depth = 0
        for j in range(i, len(s)):
            if s[j] == "{":
                depth += 1
            elif s[j] == "}":
                depth -= 1
                if depth == 0:
                    return s[i + 1:j], j + 1
        raise ParseFailure("unbalanced braces")
    if c == "\\":
        m = re.match(r"\\[a-zA-Z]+", s[i:])
        if m:
            cmd = m.group(0)
            j = i + m.end()
            # keep a braced argument attached to the command, e.g. \sqrt{2}
            k = _skip_spaces(s, j)
            if k < len(s) and s[k] == "{":
                _, end = _read_group(s, k, False)
                return s[i:end], end
            return cmd, j
        return s[i:i + 2], i + 2
    if c.isdigit():
        if single_digit:
            return c, i + 1
        j = i
        while j < len(s) and (s[j].isdigit() or s[j] == "."):
            j += 1
        return s[i:j], j
    if c.isalpha():
        return c, i + 1
    if c in "+-":
        a, j = _read_group(s, i + 1, single_digit)
        return c + a, j
    raise ParseFailure("incomplete expression")


def _read_exponent(s: str, i: int) -> tuple[str, int]:
    """Read an exponent after '^'.

    Braced exponents ({...}) and single tokens keep LaTeX semantics, but an unbraced run of digits is
    read whole, so plain-text powers like 2^10, x^12 or 2^-12 are not cut after the first digit.
    """
    j = _skip_spaces(s, i)
    if j >= len(s):
        raise ParseFailure("incomplete expression")
    if s[j] == "{":
        return _read_group(s, j, False)
    sign = ""
    if s[j] in "+-" and not (j + 1 < len(s) and s[j + 1] == "{"):
        sign = s[j]
        j = _skip_spaces(s, j + 1)
    if j < len(s) and s[j].isdigit():
        k = j
        while k < len(s) and s[k].isdigit():
            k += 1
        # decimal exponent such as 2^1.5 (only when digits follow the dot)
        if k + 1 < len(s) and s[k] == "." and s[k + 1].isdigit():
            k += 1
            while k < len(s) and s[k].isdigit():
                k += 1
        return sign + s[j:k], k
    a, k = _read_group(s, j, True)
    return sign + a, k


def _expand(s: str) -> str:
    """Expand \\frac, \\sqrt[..]{..}, \\binom into parenthesised infix form."""
    out: list[str] = []
    i = 0
    n = len(s)
    while i < n:
        if s.startswith("\\frac", i) and not s[i + 5:i + 6].isalpha():
            a, j = _read_group(s, i + 5, True)
            b, j = _read_group(s, j, True)
            out.append("((" + _expand(a) + ")/( " + _expand(b) + "))")
            i = j
        elif s.startswith("\\sqrt", i) and not s[i + 5:i + 6].isalpha():
            j = _skip_spaces(s, i + 5)
            index = None
            if j < n and s[j] == "[":
                end = s.find("]", j)
                if end < 0:
                    raise ParseFailure("unbalanced root index")
                index = s[j + 1:end]
                j = end + 1
            a, j = _read_group(s, j, False)
            if index is None:
                out.append(" sqrt(" + _expand(a) + ") ")
            else:
                out.append(" root(" + _expand(a) + "," + _expand(index) + ") ")
            i = j
        elif s.startswith("\\binom", i):
            a, j = _read_group(s, i + 6, False)
            b, j = _read_group(s, j, False)
            out.append(" binom(" + _expand(a) + "," + _expand(b) + ") ")
            i = j
        elif s[i] == "^":
            a, j = _read_exponent(s, i + 1)
            out.append("^((" + _expand(a) + "))")
            i = j
        elif s[i] == "_":
            a, j = _read_group(s, i + 1, True)
            # subscript: keep as part of a name only if simple digits/letters
            sub = a.strip()
            if not re.fullmatch(r"[A-Za-z0-9]+", sub):
                raise ParseFailure("unsupported subscript")
            out.append("_" + sub)
            i = j
        else:
            out.append(s[i])
            i += 1
    return "".join(out)


_LABEL_LEFT = re.compile(
    r"^\s*(?:[A-Za-z](?:\s*\(\s*[A-Za-z0-9]\s*\))?|[A-Za-z]{2,14}(?:\s+[A-Za-z]{1,14}){0,3}|\\[a-zA-Z]+)\s*$"
)


def _strip_label_or_equation(text: str) -> str:
    if "<=" in text or ">=" in text:
        return text
    if text.count("=") == 0:
        return text
    if text.count("=") > 1:
        raise ParseFailure("too many equals signs")
    left, right = text.split("=")
    if not left.strip() or not right.strip():
        raise ParseFailure("incomplete equation")
    if _LABEL_LEFT.match(left):
        return right
    if _LABEL_LEFT.match(right) and not _LABEL_LEFT.match(left):
        return left
    # A full equation: the student value is the difference of both sides (compared with canonical difference).
    return "((" + left + ")-(" + right + "))"


# Currency labels written next to an amount, e.g. "RWF 1,250.50", "1250.50 USD", "Fr 300".
_CURRENCY = re.compile(
    r"(?<![A-Za-z\\])(?:RWF|FRW|USD|EUR|GBP|KES|UGX|TZS|BIF|CDF|Frw|frw|RwF)(?![A-Za-z])"
    r"|(?<![A-Za-z\\])(?:RF|FR)(?=\s*\d)",
    re.IGNORECASE,
)


def normalize_input(raw: str) -> str:
    if not isinstance(raw, str):
        raise ParseFailure("answer must be text")
    s = raw.strip()
    if not s:
        raise ParseFailure("empty answer")
    if len(s) > MAX_INPUT_LEN:
        raise ParseFailure("answer is too long")
    if "__" in s:
        raise ParseFailure("unsupported characters")
    for k, v in _UNICODE.items():
        s = s.replace(k, v)
    for d in ("$$", "$", "\\(", "\\)", "\\[", "\\]"):
        s = s.replace(d, " ")
    s = re.sub(r"(?<=\d)\{\s*,\s*\}(?=\d{3})", "", s)
    # Thousands separators: a comma directly between a digit and exactly three digits (no space) is a
    # grouping comma, also inside pairs such as "(5,154.19, 6,492.80)". A comma followed by a space
    # ("(1, 200)") stays a pair delimiter.
    s = re.sub(r"(?<=\d),(?=\d{3}(?!\d))", "", s)
    s = s.replace("\\approx", "=").replace("\\%", "%")
    s = _CURRENCY.sub(" ", s)

    def _text(m: re.Match[str]) -> str:
        body = m.group(1).strip()
        return " % " if body in ("%", "percent", "per cent") else " "

    prev = None
    while prev != s:
        prev = s
        s = _TEXT_CMD.sub(_text, s)
    s = _strip_label_or_equation(s)
    for c in _DROP_CMDS:
        s = s.replace(c, " ")
    for c in _SPACES:
        s = s.replace(c, " ")
    s = s.replace("\\\\", " ")
    if "|" in s:
        if s.count("|") % 2:
            raise ParseFailure("unbalanced absolute value")
        while "|" in s:
            a = s.find("|")
            b = s.find("|", a + 1)
            s = s[:a] + " abs(" + s[a + 1:b] + ") " + s[b + 1:]
    for a, b in _TOKENS:
        s = s.replace(a, b)
    s = _expand(s)
    # function names written in LaTeX
    s = re.sub(r"\\(ln|log|exp|sin|cos|tan)(?![a-zA-Z])", r" \1 ", s)
    s = s.replace("{", "(").replace("}", ")")
    if "\\" in s:
        raise ParseFailure("unsupported symbol")
    s = s.replace("^", "**")
    return s


# --------------------------------------------------------------------------- tokenising

_TOKEN = re.compile(
    r"\s*(?:(?P<num>\d+\.\d*|\.\d+|\d+)"
    r"|(?P<word>[A-Za-z]{2,}(?:_[A-Za-z0-9]+)?)"
    r"|(?P<name>[A-Za-z](?:_[A-Za-z0-9]+)?)"
    r"|(?P<op>\*\*|[-+*/(),=%]))"
)
_FUNCS = {"sqrt", "root", "ln", "log", "exp", "sin", "cos", "tan", "abs", "binom"}
_CONSTS = {"pi": sympy.pi, "e": sympy.E, "oo": sympy.oo}


def _tokenize(s: str) -> list[tuple[str, str]]:
    toks: list[tuple[str, str]] = []
    i = 0
    while i < len(s):
        if s[i].isspace():
            i += 1
            continue
        m = _TOKEN.match(s, i)
        if not m:
            raise ParseFailure("unsupported characters")
        i = m.end()
        if m.group("num") is not None:
            num = m.group("num")
            if len(num.replace(".", "")) > MAX_DIGITS:
                raise ParseFailure("number is too large")
            toks.append(("num", num))
        elif m.group("name") is not None:
            name = m.group("name")
            low = name.lower()
            toks.append(("name", low if (low in _FUNCS or low in _CONSTS) else name))
        elif m.group("word") is not None:
            word = m.group("word")
            low = word.lower()
            if low in _FUNCS or low in _CONSTS:
                toks.append(("name", low))
            elif low in {"and", "or", "mod", "units", "cm", "mm", "km", "kg", "hrs"}:
                # trailing unit words are ignored
                continue
            else:
                # e.g. "xy" -> x*y
                for ch in word:
                    toks.append(("name", ch))
        else:
            toks.append(("op", m.group("op")))
        if len(toks) > MAX_TOKENS:
            raise ParseFailure("answer is too complex")
    return toks


# --------------------------------------------------------------------------- parser -> SymPy

class _Parser:
    def __init__(self, toks: list[tuple[str, str]]):
        self.toks = toks
        self.pos = 0

    def peek(self) -> tuple[str, str] | None:
        return self.toks[self.pos] if self.pos < len(self.toks) else None

    def take(self) -> tuple[str, str]:
        t = self.peek()
        if t is None:
            raise ParseFailure("incomplete expression")
        self.pos += 1
        return t

    def accept(self, kind: str, val: str | None = None) -> bool:
        t = self.peek()
        if t and t[0] == kind and (val is None or t[1] == val):
            self.pos += 1
            return True
        return False

    def parse_all(self) -> Any:
        parts = [self.expr()]
        while self.accept("op", ","):
            if self.peek() is None:
                break
            parts.append(self.expr())
        if self.peek() is not None:
            raise ParseFailure("unexpected input")
        return parts[0] if len(parts) == 1 else tuple(parts)

    def expr(self) -> Any:
        v = self.term()
        while True:
            if self.accept("op", "+"):
                v = v + self.term()
            elif self.accept("op", "-"):
                v = v - self.term()
            else:
                return v

    def starts_atom(self) -> bool:
        t = self.peek()
        if t is None:
            return False
        return t[0] in ("num", "name") or t == ("op", "(")

    def term(self) -> Any:
        v = self.unary()
        while True:
            if self.accept("op", "*"):
                v = v * self.unary()
            elif self.accept("op", "/"):
                d = self.unary()
                if d == 0:
                    raise ParseFailure("division by zero")
                v = v / d
            elif self.starts_atom():
                v = v * self.unary()
            elif self.accept("op", "%"):
                # A "%" applies to the whole product/quotient built so far, so "117/10%" = (117/10)%.
                v = v / Integer(100)
            else:
                return v

    def unary(self) -> Any:
        if self.accept("op", "-"):
            return -self.unary()
        if self.accept("op", "+"):
            return self.unary()
        return self.power()

    def power(self) -> Any:
        base = self.postfix()
        if self.accept("op", "**"):
            e = self.unary()
            self._check_exp(e)
            return sympy.Pow(base, e)
        return base

    @staticmethod
    def _check_exp(e: Any) -> None:
        if isinstance(e, tuple):
            raise ParseFailure("invalid exponent")
        if e.is_number:
            try:
                if abs(float(e)) > MAX_EXPONENT:
                    raise ParseFailure("exponent is too large")
            except (TypeError, ValueError):
                raise ParseFailure("invalid exponent")

    def postfix(self) -> Any:
        # "%" is applied at term level (see term) so that "117/10%" reads as (117/10)%.
        return self.atom()

    def atom(self) -> Any:
        t = self.take()
        if t[0] == "num":
            return Rational(t[1]) if "." in t[1] else Integer(t[1])
        if t[0] == "name":
            name = t[1]
            if name in _FUNCS:
                if self.accept("op", "("):
                    args = [self.expr()]
                    while self.accept("op", ","):
                        args.append(self.expr())
                    if not self.accept("op", ")"):
                        raise ParseFailure("missing closing bracket")
                    return self.call(name, args)
                if self.starts_atom() or (self.peek() and self.peek()[0] == "op" and self.peek()[1] in "+-"):
                    return self.call(name, [self.power()])
                raise ParseFailure("function needs an argument")
            if name in _CONSTS:
                return _CONSTS[name]
            return sympy.Symbol(name)
        if t == ("op", "("):
            parts = [self.expr()]
            while self.accept("op", ","):
                parts.append(self.expr())
            if not self.accept("op", ")"):
                raise ParseFailure("missing closing bracket")
            return parts[0] if len(parts) == 1 else tuple(parts)
        raise ParseFailure("unexpected symbol")

    @staticmethod
    def call(name: str, args: list[Any]) -> Any:
        if any(isinstance(a, tuple) for a in args):
            raise ParseFailure("invalid function argument")
        if name == "sqrt" and len(args) == 1:
            return sympy.sqrt(args[0])
        if name == "root" and len(args) == 2:
            if args[1] == 0:
                raise ParseFailure("invalid root")
            return sympy.Pow(args[0], 1 / args[1])
        if name == "ln" and len(args) == 1:
            return sympy.log(args[0])
        if name == "log":
            if len(args) == 1:
                return sympy.log(args[0], 10)
            if len(args) == 2:
                return sympy.log(args[1], args[0]) if False else sympy.log(args[0], args[1])
        if name == "exp" and len(args) == 1:
            return sympy.exp(args[0])
        if name in ("sin", "cos", "tan") and len(args) == 1:
            return getattr(sympy, name)(args[0])
        if name == "abs" and len(args) == 1:
            return sympy.Abs(args[0])
        if name == "binom" and len(args) == 2:
            return sympy.binomial(*args)
        raise ParseFailure("invalid function call")


def parse_math(raw: str) -> Any:
    """Parse MathLive LaTeX or plain math into a SymPy expression (or a tuple of them)."""
    s = normalize_input(raw)
    toks = _tokenize(s)
    if not toks:
        raise ParseFailure("empty answer")
    v = _Parser(toks).parse_all()
    for it in (v if isinstance(v, tuple) else (v,)):
        if not isinstance(it, sympy.Basic):
            raise ParseFailure("invalid expression")
        if sum(1 for _ in sympy.preorder_traversal(it)) > MAX_TOKENS * 3:
            raise ParseFailure("answer is too complex")
        for p in it.atoms(sympy.Pow):
            if p.exp.is_number and p.exp.is_real and abs(float(p.exp)) > MAX_EXPONENT:
                raise ParseFailure("exponent is too large")
    return v


def to_plain(v: Any) -> str:
    if isinstance(v, tuple):
        return "(" + ", ".join(to_plain(x) for x in v) + ")"
    return sympy.sstr(v)


def to_latex(v: Any) -> str:
    if isinstance(v, tuple):
        return "\\left(" + ",\\ ".join(sympy.latex(x) for x in v) + "\\right)"
    return sympy.latex(v)


# --------------------------------------------------------------------------- grading

def _numeric_close(a: Any, b: Any, tol: float) -> bool | None:
    try:
        fa = complex(a.evalf(30))
        fb = complex(b.evalf(30))
    except Exception:
        return None
    if abs(fa.imag) > 1e-12 or abs(fb.imag) > 1e-12:
        return False
    if not (math.isfinite(fa.real) and math.isfinite(fb.real)):
        return False
    diff = abs(fa.real - fb.real)
    if tol >= ABSOLUTE_TOLERANCE_MIN:
        # Templates that invite rounding to 2 decimal places pass an absolute tolerance (>= 0.005,
        # typically 0.0055) so both half-up and half-even roundings of a half-cent value are accepted.
        return diff <= tol + 1e-9
    return diff <= tol * max(1.0, abs(fb.real))


def _equivalent(a: Any, b: Any, tol: float) -> tuple[bool, str]:
    if isinstance(a, tuple) or isinstance(b, tuple):
        if not (isinstance(a, tuple) and isinstance(b, tuple)):
            return False, ("give the values as a pair, e.g. (x, y)" if isinstance(b, tuple) else "expected a single value")
        if len(a) != len(b):
            return False, f"expected {len(b)} values"
        for x, y in zip(a, b):
            ok, _ = _equivalent(x, y, tol)
            if not ok:
                return False, "one or more values are not correct"
        return True, "equivalent"
    try:
        if sympy.simplify(a - b) == 0:
            return True, "equivalent"
    except Exception:
        pass
    try:
        if a.equals(b) is True:
            return True, "equivalent"
    except Exception:
        pass
    if not a.free_symbols and not b.free_symbols and a.is_number and b.is_number:
        close = _numeric_close(a, b, tol)
        if close:
            return True, "equivalent within tolerance"
        return False, "not equivalent"
    if a.free_symbols and a.free_symbols == b.free_symbols:
        syms = sorted(a.free_symbols, key=str)
        base = [0.37, 1.21, 2.53, -0.83, 3.17, 0.71]
        try:
            for k in range(len(base)):
                subs = {s: base[(k + i) % len(base)] + 0.13 * i for i, s in enumerate(syms)}
                va, vb = a.evalf(20, subs=subs), b.evalf(20, subs=subs)
                if _numeric_close(va, vb, tol) is not True:
                    return False, "not equivalent"
            return True, "equivalent"
        except Exception:
            return False, "not equivalent"
    return False, "not equivalent"


def grade_submission(submitted_latex: Any, canonical_expr: str, tolerance: Any = 1e-4) -> dict[str, Any]:
    try:
        tol = float(tolerance)
    except (TypeError, ValueError):
        tol = 1e-4
    if not math.isfinite(tol) or tol < 0 or tol > 0.05:
        tol = 1e-4
    canonical = parse_math(canonical_expr)
    canonical_latex = to_latex(canonical)
    try:
        student = parse_math(submitted_latex)
    except ParseFailure as e:
        return {"isCorrect": False, "normalizedExpr": None, "canonicalLatex": canonical_latex,
                "reason": f"could not read the answer: {e}"}
    except Exception:
        return {"isCorrect": False, "normalizedExpr": None, "canonicalLatex": canonical_latex,
                "reason": "could not read the answer"}
    try:
        ok, reason = _equivalent(student, canonical, tol)
    except Exception:
        ok, reason = False, "could not compare the answer"
    return {"isCorrect": bool(ok), "normalizedExpr": to_plain(student), "canonicalLatex": canonical_latex, "reason": reason}


# --------------------------------------------------------------------------- v5.1 step-by-step error localization

MAX_STUDENT_STEPS = 6
MAX_STEP_LEN = MAX_INPUT_LEN
LOCALIZE_DEFAULT_TOLERANCE = 0.0055

_GENERIC_REASONS: dict[str, str] = {
    "none": "Every intermediate step is algebraically equivalent to the original.",
    "extraneous_roots_introduced": (
        "Every step is valid, but an operation introduced extra candidate solutions; "
        "check any final values in the original equation."
    ),
    "sign_error": "Check the signs when moving or combining terms in this step.",
    "lost_root": "This step no longer preserves a valid solution from the previous line.",
    "arithmetic_error": "Check the arithmetic or numeric evaluation between this line and the previous line.",
    "operation_not_equivalent": "This step is not algebraically equivalent to the previous line.",
    "parse_error": "Could not parse step mathematically.",
    "invalid_input": "Invalid step localization input.",
}


def _clean_step(raw: str) -> str:
    """Light normalisation that keeps '=' (unlike normalize_input, which rewrites equations)."""
    s = raw.strip()
    for k, v in _UNICODE.items():
        s = s.replace(k, v)
    for d in ("$$", "$", "\\(", "\\)", "\\[", "\\]"):
        s = s.replace(d, " ")
    s = s.replace("\\approx", "=").replace("\\Rightarrow", " ").replace("\\implies", " ")
    s = s.replace("\\leq", "<=").replace("\\geq", ">=").replace("\\le", "<=").replace("\\ge", ">=")
    s = s.replace("\u2264", "<=").replace("\u2265", ">=")
    # drop a leading step label such as "Step 2:" or "(b)"
    s = re.sub(r"^\s*(?:step\s*\d+\s*[:.)]?|\(\s*[a-z0-9]\s*\)\s*[:.]?)\s*", "", s, flags=re.IGNORECASE)
    return s.strip()


def _parse_step(raw: Any) -> dict[str, Any]:
    """Parse one line into {kind: 'equation'|'expression', ...}. Raises ParseFailure."""
    if not isinstance(raw, str):
        raise ParseFailure("step must be text")
    if len(raw) > MAX_STEP_LEN:
        raise ParseFailure("step is too long")
    s = _clean_step(raw)
    if not s:
        raise ParseFailure("empty step")
    if "<=" in s or ">=" in s or re.search(r"[<>]", s):
        raise ParseFailure("inequalities are not supported")
    if s.count("=") > 1:
        raise ParseFailure("too many equals signs")
    if "=" in s:
        left, right = s.split("=")
        if not left.strip() or not right.strip():
            raise ParseFailure("incomplete equation")
        lhs, rhs = parse_math(left), parse_math(right)
        if isinstance(lhs, tuple) or isinstance(rhs, tuple):
            raise ParseFailure("unsupported equation")
        return {"kind": "equation", "lhs": lhs, "rhs": rhs, "diff": lhs - rhs}
    v = parse_math(s)
    if isinstance(v, tuple):
        raise ParseFailure("unsupported tuple")
    return {"kind": "expression", "expr": v}


def _zero(e: Any) -> bool:
    try:
        if sympy.simplify(e) == 0:
            return True
    except Exception:
        pass
    try:
        return e.equals(0) is True
    except Exception:
        return False


def _expr_equal(a: Any, b: Any, tol: float = 1e-9) -> bool:
    if _zero(a - b):
        return True
    try:
        return _equivalent(a, b, tol)[0]
    except Exception:
        return False


def _pick_symbol(parsed: dict[str, Any], variable: str) -> Any:
    syms: set = set()
    for k in ("diff", "expr", "lhs", "rhs"):
        if k in parsed:
            syms |= set(parsed[k].free_symbols)
    want = sympy.Symbol(variable) if variable else None
    if want is not None and want in syms:
        return want
    if len(syms) == 1:
        return next(iter(syms))
    return want if want is not None else sympy.Symbol("x")


def _solution_set(diff: Any, sym: Any) -> Any:
    """'all' (identity), 'none' (contradiction), a frozenset of solutions, or None if unknown."""
    d = sympy.simplify(diff)
    if _zero(d):
        return "all"
    if not d.free_symbols:
        return "none"
    if d.free_symbols - {sym}:
        return None
    try:
        ss = sympy.solveset(d, sym, domain=sympy.S.Complexes)
        if ss is sympy.S.EmptySet:
            return "none"
        if isinstance(ss, sympy.FiniteSet):
            return frozenset(sympy.simplify(v) for v in ss)
    except Exception:
        pass
    try:
        sols = sympy.solve(d, sym)
        if isinstance(sols, list):
            return frozenset(sympy.simplify(v) for v in sols) if sols else "none"
    except Exception:
        pass
    return None


def _sets_equal(a: Any, b: Any, tol: float = 1e-9) -> bool:
    if isinstance(a, frozenset) and isinstance(b, frozenset):
        if len(a) != len(b):
            return False
        rest = list(b)
        for x in a:
            hit = next((y for y in rest if _expr_equal(x, y, tol)), None)
            if hit is None:
                return False
            rest.remove(hit)
        return True
    return a == b


def _is_subset(sub: frozenset, sup: frozenset, tol: float = 1e-9) -> bool:
    rest = list(sup)
    for x in sub:
        hit = next((y for y in rest if _expr_equal(x, y, tol)), None)
        if hit is None:
            return False
        rest.remove(hit)
    return True


def _is_sign_flipped(s1: frozenset, s2: frozenset, tol: float = 1e-9) -> bool:
    if len(s1) != len(s2) or not s1:
        return False
    neg_s1 = frozenset(-v for v in s1)
    return _sets_equal(neg_s1, s2, tol) and not _sets_equal(s1, s2, tol)


def _equations_equivalent(p: dict[str, Any], c: dict[str, Any], variable: str, tol: float) -> tuple[bool, str]:
    """Returns (ok, category). Never includes solution values in category."""
    d1, d2 = p["diff"], c["diff"]
    # Proportionality: multiplying both sides by a non-zero constant keeps the solution set.
    try:
        if not _zero(d2):
            ratio = sympy.simplify(d1 / d2)
            if not ratio.free_symbols and ratio.is_number and ratio != 0 and ratio.is_finite is not False:
                return True, "none"
    except Exception:
        pass
    sym = _pick_symbol(p, variable)
    s1, s2 = _solution_set(d1, sym), _solution_set(d2, sym)
    if s1 is not None and s2 is not None:
        if _sets_equal(s1, s2, tol):
            return True, "none"
        if isinstance(s1, frozenset) and isinstance(s2, frozenset):
            # Valid squaring / multiplying by a variable expression: s1 is a non-empty strict subset of s2.
            if s1 and len(s1) < len(s2) and _is_subset(s1, s2, tol):
                return True, "extraneous_roots_introduced"
            # Valid branch selection (e.g. x^2 = 4 -> x = 2): s2 is a non-empty strict subset of s1.
            if s2 and len(s2) < len(s1) and _is_subset(s2, s1, tol):
                return True, "branch_selected"
            if _is_sign_flipped(s1, s2, tol):
                return False, "sign_error"
            return False, "operation_not_equivalent"
        if s2 == "none" and s1 != "none":
            return False, "lost_root"
        return False, "operation_not_equivalent"
    # Multi-variable fallback: numeric proportionality check on sample points.
    syms = sorted(d1.free_symbols | d2.free_symbols, key=str)
    base = [0.37, 1.21, 2.53, -0.83, 3.17, 0.71, 1.93]
    ratios = []
    try:
        for k in range(len(base)):
            subs = {s_: base[(k + i) % len(base)] + 0.13 * i for i, s_ in enumerate(syms)}
            v1 = complex(d1.evalf(20, subs=subs))
            v2 = complex(d2.evalf(20, subs=subs))
            if abs(v2) < 1e-12:
                if abs(v1) > 1e-9:
                    return False, "operation_not_equivalent"
                continue
            ratios.append(v1 / v2)
        if ratios and all(abs(r - ratios[0]) < 1e-9 for r in ratios) and abs(ratios[0]) > 1e-12:
            return True, "none"
    except Exception:
        pass
    return False, "operation_not_equivalent"


def _steps_equivalent(p: dict[str, Any], c: dict[str, Any], variable: str, tol: float) -> tuple[bool, str]:
    if p["kind"] == "equation" and c["kind"] == "equation":
        return _equations_equivalent(p, c, variable, tol)
    if p["kind"] == "expression" and c["kind"] == "expression":
        if _expr_equal(p["expr"], c["expr"], tol):
            return True, "none"
        if _expr_equal(-p["expr"], c["expr"], tol):
            return False, "sign_error"
        return False, "arithmetic_error"
    eq, ex = (p, c) if p["kind"] == "equation" else (c, p)
    # Mixed: an expression line is read as the isolated value (e.g. "6" after "x = 6"), or as lhs - rhs.
    if _expr_equal(ex["expr"], eq["diff"], tol):
        return True, "none"
    sym = _pick_symbol(eq, variable)
    ss = _solution_set(eq["diff"], sym)
    if isinstance(ss, frozenset) and not ex["expr"].free_symbols:
        if any(_expr_equal(ex["expr"], sol, tol) for sol in ss):
            return True, ("branch_selected" if len(ss) > 1 else "none")
        if any(_expr_equal(-ex["expr"], sol, tol) for sol in ss):
            return False, "sign_error"
        return False, "arithmetic_error"
    return False, "operation_not_equivalent"


def _loc_result(
    status: str,
    idx: int | None,
    prev: str | None,
    broken: str | None,
    error_category: str,
    checked: int,
    *,
    extraneous: bool = False,
    branch: bool = False,
) -> dict[str, Any]:
    reason = _GENERIC_REASONS.get(error_category, _GENERIC_REASONS["operation_not_equivalent"])
    return {
        "status": status,
        "error_category": error_category,
        "extraneous_roots_introduced": extraneous,
        "branch_selected": branch,
        "first_error_index": idx,
        "previous_step": prev,
        "broken_step": broken,
        "all_steps_equivalent": status == "all_equivalent",
        "reason": reason,
        "steps_checked": checked,
    }


def localize_first_error(
    original_eq: Any,
    student_steps: Any,
    variable: str = "x",
    tolerance: Any = None,
) -> dict[str, Any]:
    """Walk original_eq -> student_steps[0] -> ... and report the first line that breaks equivalence.

    SECURITY: Never returns true solutions or any expression derived from them — only the broken
    step index, an opaque error_category, and the learner's own previous valid step.
    """
    try:
        try:
            tol = LOCALIZE_DEFAULT_TOLERANCE if tolerance is None else float(tolerance)
        except (TypeError, ValueError):
            tol = LOCALIZE_DEFAULT_TOLERANCE
        if not math.isfinite(tol) or tol < 0 or tol > 0.05:
            tol = LOCALIZE_DEFAULT_TOLERANCE

        if not isinstance(variable, str) or not re.fullmatch(r"[A-Za-z]", variable.strip() or "x"):
            variable = "x"
        variable = (variable or "x").strip()
        if not isinstance(original_eq, str) or not original_eq.strip():
            return _loc_result("invalid_input", None, None, None, "invalid_input", 0)
        if not isinstance(student_steps, list) or not student_steps:
            return _loc_result("invalid_input", None, original_eq, None, "invalid_input", 0)
        if len(student_steps) > MAX_STUDENT_STEPS:
            return _loc_result("invalid_input", None, original_eq, None, "invalid_input", 0)
        if len(original_eq) > MAX_STEP_LEN:
            return _loc_result("invalid_input", None, None, None, "invalid_input", 0)
        try:
            prev = _parse_step(original_eq)
        except Exception:
            return _loc_result("parse_error", None, None, original_eq, "parse_error", 0)
        prev_text = original_eq
        checked = 0
        extraneous = False
        branch = False
        for i, raw in enumerate(student_steps):
            try:
                cur = _parse_step(raw)
            except Exception:
                return _loc_result("parse_error", i, prev_text, raw if isinstance(raw, str) else None,
                                   "parse_error", checked, extraneous=extraneous, branch=branch)
            try:
                ok, category = _steps_equivalent(prev, cur, variable, tol)
            except Exception:
                ok, category = False, "operation_not_equivalent"
            checked += 1
            if not ok:
                return _loc_result("error_localized", i, prev_text, raw, category, checked,
                                   extraneous=extraneous, branch=branch)
            if category == "extraneous_roots_introduced":
                extraneous = True
            elif category == "branch_selected":
                branch = True
            prev, prev_text = cur, raw
        final_cat = "extraneous_roots_introduced" if extraneous else "none"
        return _loc_result("all_equivalent", None, prev_text, None, final_cat, checked,
                           extraneous=extraneous, branch=branch)
    except Exception:
        return _loc_result("parse_error", None, None, None, "parse_error", 0)


# --------------------------------------------------------------------------- CLI

def handle(req: dict[str, Any]) -> dict[str, Any]:
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from templates import TEMPLATES, generate_variant, list_templates

    action = req.get("action")
    if action == "list":
        return {"ok": True, "templates": list_templates()}
    if action == "variant":
        key = req.get("templateKey")
        seed = req.get("seed")
        if not isinstance(key, str) or key not in TEMPLATES:
            return {"ok": False, "error": "unknown template", "code": "unknown_template"}
        if isinstance(seed, bool) or not isinstance(seed, int) or not (0 <= seed <= 2**31 - 1):
            return {"ok": False, "error": "seed must be an integer between 0 and 2147483647", "code": "bad_seed"}
        return {"ok": True, "variant": generate_variant(key, seed)}
    if action == "grade":
        submitted = req.get("submittedLatex")
        canonical = req.get("canonicalExpr")
        if not isinstance(submitted, str) or not isinstance(canonical, str):
            return {"ok": False, "error": "submittedLatex and canonicalExpr must be strings", "code": "bad_request"}
        return {"ok": True, "grade": grade_submission(submitted, canonical, req.get("tolerance", 1e-4))}
    if action == "localize_error":
        loc = localize_first_error(
            req.get("originalEq"),
            req.get("studentSteps"),
            req.get("variable") or "x",
            req.get("tolerance"),
        )
        return {"ok": True, "localization": loc}
    if action == "validate_metadata":
        from templates import validate_template_metadata
        return {"ok": True, "validation": validate_template_metadata()}
    if action == "parse":
        try:
            v = parse_math(req.get("input", ""))
            return {"ok": True, "normalized": to_plain(v), "latex": to_latex(v)}
        except ParseFailure as e:
            return {"ok": False, "error": str(e)}
    return {"ok": False, "error": "unknown action", "code": "bad_action"}


def main() -> None:
    if "--worker" in sys.argv:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                req = json.loads(line)
                if not isinstance(req, dict):
                    raise ValueError("request must be an object")
                out = handle(req)
            except Exception as e:
                out = {"ok": False, "error": f"engine error: {type(e).__name__}", "code": "engine_error"}
            sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
            sys.stdout.flush()
        return
    try:
        req = json.loads(sys.stdin.read() or "{}")
        if not isinstance(req, dict):
            raise ValueError("request must be an object")
        out = handle(req)
    except Exception as e:
        out = {"ok": False, "error": f"engine error: {type(e).__name__}", "code": "engine_error"}
    sys.stdout.write(json.dumps(out, ensure_ascii=False))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
