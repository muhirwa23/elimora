"""Vercel build step for upstream Open TutorAI.

The Vercel project's root directory is deploy/vercel, so this:
1. copies the backend packages and main.py from the repository root,
2. builds the Svelte UI (ui/) and puts it in public/, which Vercel serves from
   its CDN, and
3. keeps a copy of the UI's index.html in spa/ so the backend can answer deep
   links such as /auth or /c/<id> with the app shell.
No application code is changed.
"""

import pathlib
import shutil
import subprocess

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
]


def run(cmd: list[str], cwd: pathlib.Path) -> None:
    print("$", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=cwd, check=True)


def main() -> None:
    for name in PACKAGES:
        dst = HERE / name
        if dst.exists():
            shutil.rmtree(dst)
        shutil.copytree(
            ROOT / name, dst, ignore=shutil.ignore_patterns("__pycache__", "*.pyc")
        )
    shutil.copy2(ROOT / "main.py", HERE / "main.py")

    ui = ROOT / "ui"
    if not (ui / "node_modules").exists():
        run(["npm", "ci", "--no-audit", "--no-fund"], ui)
    run(["npm", "run", "build"], ui)

    public = HERE / "public"
    if public.exists():
        shutil.rmtree(public)
    # Source maps are left out to keep the upload smaller.
    shutil.copytree(ui / "build", public, ignore=shutil.ignore_patterns("*.map"))
    spa = HERE / "spa"
    spa.mkdir(exist_ok=True)
    shutil.copy2(public / "index.html", spa / "index.html")
    print("Built UI into public/ and copied backend packages")


if __name__ == "__main__":
    main()
