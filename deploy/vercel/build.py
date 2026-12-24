"""Vercel build step for upstream Open TutorAI.

The Vercel project's root directory is deploy/vercel, so this:
1. copies the backend packages and main.py from the repository root,
2. builds the Svelte UI (ui/) and puts its folders in web/ (app.py mounts
   them, and Vercel promotes them to its CDN) and its top-level files in
   web_root/, and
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


# Must match the mounts in app.py.
UI_DIRS = [
    "_app",
    "assets",
    "audio",
    "avatar",
    "classroom",
    "draco",
    "favicon",
    "images",
    "pyodide",
    "static",
    "themes",
    "wasm",
]

ROOT_FILES = [
    "favicon.png",
    "grad-students.png",
    "manifest.json",
    "opensearch.xml",
    "robots.txt",
    "user.png",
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

    build = ui / "build"
    web, web_root, spa = HERE / "web", HERE / "web_root", HERE / "spa"
    for d in (web, web_root, spa):
        if d.exists():
            shutil.rmtree(d)
        d.mkdir()
    for item in build.iterdir():
        if item.is_dir():
            # Source maps are left out to keep the upload smaller.
            shutil.copytree(item, web / item.name, ignore=shutil.ignore_patterns("*.map"))
        elif item.name != "index.html":
            shutil.copy2(item, web_root / item.name)
    shutil.copy2(build / "index.html", spa / "index.html")
    missing = sorted(set(p.name for p in web.iterdir()) - set(UI_DIRS))
    missing += sorted(set(p.name for p in web_root.iterdir()) - set(ROOT_FILES))
    if missing:
        raise SystemExit(f"app.py does not serve these UI files yet: {missing}")
    print("Built UI into web/ and web_root/ and copied backend packages")


if __name__ == "__main__":
    main()
