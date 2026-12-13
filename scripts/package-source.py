"""Select local application sources for Windows packaging without modifying Git."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import zipfile


ROOT = Path(__file__).resolve().parents[1]
# Only recognized build inputs are added beyond the base revision. In particular,
# a report, a local .env or a database beside package.json is not release material.
ROOT_FILES = {
    ".gitattributes", ".gitignore", "AGENTS.md", "CHANGELOG.md", "LICENSE",
    "README.md", "THIRD_PARTY_NOTICES.md", "index.html", "package.json",
    "pnpm-lock.yaml", "tsconfig.json", "vite.config.ts", "生成安装包.cmd",
    "生成安装包.ps1", "本地调试运行.cmd", "本地调试运行.ps1", "本地打包运行.ps1",
    "清理构建缓存.cmd", "清理构建缓存.ps1", "直接升级.cmd",
}
SOURCES = {
    "src": {".ts", ".tsx", ".js", ".jsx", ".css", ".json", ".svg", ".png", ".woff2"},
    "src-tauri": {".rs", ".toml", ".lock", ".sql", ".json", ".nsh", ".ico", ".png", ".kt", ".kts", ".xml"},
    "scripts": {".cpp", ".py", ".mjs", ".ps1", ".cmake", ".json"},
    "protocol": {".json"},
}


def git(*args):
    try:
        result = subprocess.run(
            ["git", "--no-optional-locks", *args], cwd=ROOT,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True,
        )
        return result.stdout.decode("utf-8")
    except (OSError, subprocess.CalledProcessError, UnicodeError):
        return None


def local_inputs():
    # A source ZIP can also be built without a .git directory.
    yield from ROOT_FILES
    for folder, extensions in SOURCES.items():
        for base, dirs, names in os.walk(ROOT / folder):
            dirs[:] = [
                d for d in dirs
                if not d.startswith(".")
                and d not in {"target", "node_modules", "build", "__pycache__", "schemas"}
                and (Path(base) / d).resolve() == Path(base) / d
            ]
            for name in names:
                if Path(name).suffix in extensions or name in {"CMakeLists.txt", "mpv-runtime-notice.md"}:
                    yield (Path(base) / name).relative_to(ROOT).as_posix()


def source_plan():
    commit = (git("rev-parse", "--verify", "HEAD") or "").strip() if (ROOT / ".git").exists() else ""
    base = git("ls-tree", "--name-only", "-rz", commit, "--", ".") if commit else None
    paths = set((base or "").split("\0")) - {""}
    candidates = git("ls-files", "-z", "--cached", "--others", "--exclude-standard") if base else None
    skipped = 0
    if candidates is None:
        paths.update(local_inputs())
    else:
        for name in set(candidates.split("\0")) - paths - {""}:
            folder = name.partition("/")[0]
            if name in ROOT_FILES or Path(name).suffix in SOURCES.get(folder, ()):
                paths.add(name)
            else:
                skipped += 1
    files = []
    for name in sorted(paths):
        path = ROOT / name
        if path.is_file() and path.resolve() == path:
            files.append(name)
    return commit, files, skipped


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path)
    parser.add_argument("--extract", action="store_true")
    args = parser.parse_args()
    commit, files, skipped = source_plan()
    if args.archive:
        # Build from the same bytes we ship, even if the checkout changes later.
        archive = args.archive
        with zipfile.ZipFile(archive, "x", zipfile.ZIP_DEFLATED) as output:
            for name in files:
                output.write(ROOT / name, name)
        if args.extract:
            with zipfile.ZipFile(archive) as archived:
                archived.extractall(archive.parent)
    print(json.dumps({"baseCommit": commit or None, "fileCount": len(files), "skipped": skipped}))


if __name__ == "__main__":
    main()
