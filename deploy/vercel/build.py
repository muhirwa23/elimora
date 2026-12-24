"""Vercel build step: copy the Elimora backend and web client into this folder.

The Vercel project's root directory is deploy/vercel, so the function bundle only
holds what is in this folder. This copies the Python packages the app imports,
the web client and two optional sample chapters from the repository root. The Svelte UI, tests
and docs are left out on purpose.
"""

import pathlib
import shutil

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
PACKAGES = [
    "accounts",
    "ai",
    "common",
    "config",
    "content",
    "data",
    "gateway",
    "governance",
    "learning",
    "system",
    "elimora_web",
]


def main() -> None:
    for name in PACKAGES:
        dst = HERE / name
        if dst.exists():
            shutil.rmtree(dst)
        shutil.copytree(
            ROOT / name, dst, ignore=shutil.ignore_patterns("__pycache__", "*.pyc")
        )
    shutil.copy2(ROOT / "main.py", HERE / "main.py")
    # Optional sample chapters a new teacher can load from the empty Materials
    # screen ("No notes to hand? Try a sample chapter").
    samples = HERE / "elimora_web" / "samples"
    samples.mkdir(exist_ok=True)
    for f in ["quadratics.pdf", "business.pdf"]:
        shutil.copy2(ROOT / "scripts" / "elimora" / "sample" / f, samples / f)
    print("Copied:", ", ".join(PACKAGES + ["main.py", "elimora_web/samples"]))


if __name__ == "__main__":
    main()
