"""Vercel build step: copy the Elimora backend and web client into this folder.

The Vercel project's root directory is deploy/vercel, so the function bundle only
holds what is in this folder. This copies the Python packages the app imports,
the web client and the demo notes from the repository root. The Svelte UI, tests
and docs are left out on purpose.
"""

import pathlib
import shutil

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
PACKAGES = [
    "accounts", "ai", "common", "config", "content", "data",
    "gateway", "governance", "learning", "system", "elimora_web",
]


def main() -> None:
    for name in PACKAGES:
        dst = HERE / name
        if dst.exists():
            shutil.rmtree(dst)
        shutil.copytree(ROOT / name, dst, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    shutil.copy2(ROOT / "main.py", HERE / "main.py")
    sample = HERE / "demo_sample"
    sample.mkdir(exist_ok=True)
    for f in ["quadratics.pdf", "business.pdf"]:
        shutil.copy2(ROOT / "scripts" / "elimora" / "sample" / f, sample / f)
    print("Copied:", ", ".join(PACKAGES + ["main.py", "demo_sample"]))


if __name__ == "__main__":
    main()
