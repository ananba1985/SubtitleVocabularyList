"""Retire stale application builds and disposable workspace intermediates.

Called by development/build entries and version changes. Cargo's own profile locks
are acquired nonblocking: a concurrent build defers the entire cleanup.
"""

import argparse
from contextlib import ExitStack, contextmanager
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import time
import tomllib


STATE = ".svl-cache-version.json"
DAY = 86400


def safe_tree(path, target, older_than=None):
    """Only allow real paths inside this target, with no directory links."""
    path = path.absolute()
    path.relative_to(target)
    path.resolve().relative_to(target.resolve())
    for part in (path, *path.parents):
        if part.exists() and part.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError(f"Directory link, cleanup deferred: {part}")
    data = os.environ.get("SVL_DATA_DIR")
    if data:
        data = Path(data).absolute()
        if path == data or path in data.parents or data in path.parents:
            raise ValueError(f"SVL_DATA_DIR overlaps cache, cleanup deferred: {path}")
    if older_than is not None and path.stat().st_mtime >= older_than:
        return None
    size = 0
    if path.is_dir():
        for parent, dirs, files in os.walk(path, followlinks=False):
            for name in dirs + files:
                child = Path(parent, name)
                info = child.lstat()
                if info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                    raise ValueError(f"Directory link, cleanup deferred: {child}")
                if older_than is not None and info.st_mtime >= older_than:
                    return None
                if child.is_file():
                    size += info.st_size
    elif path.exists():
        size = path.stat().st_size
    return size


@contextmanager
def cargo_lock(profile):
    # Cargo locks <target>/<profile>/.cargo-lock, including cross-target profiles.
    # A Windows byte-range lock overlaps Cargo's LockFileEx whole-file lock.
    import msvcrt

    with (profile / ".cargo-lock").open("a+b") as handle:
        handle.seek(0)
        try:
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as error:
            raise BlockingIOError(f"Cargo build active: {profile}") from error
        try:
            yield
        finally:
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)


def profiles(target):
    roots = [target]
    if target.exists():
        roots += [p for p in target.iterdir() if p.is_dir() and re.fullmatch(r"[\w]+(?:-[\w.]+){2,}", p.name)]
    return [root / name for root in roots for name in ("debug", "release") if (root / name).is_dir()]


def project_caches(profile, package):
    package_name = package["package"]["name"]
    crates = {package_name.replace("-", "_"), package["lib"]["name"]}
    examples = {p["name"].replace("-", "_") for p in package.get("example", [])}
    crates.update(p["name"].replace("-", "_") for p in package.get("bin", []))
    # Only exact application crate/example names; third-party crate caches stay.
    incremental = re.compile(r"(?:" + "|".join(map(re.escape, crates | examples)) + r")-[a-z0-9]+")
    package_dir = re.compile(re.escape(package_name) + r"-[0-9a-f]{16}")
    artifact = re.compile(r"(?:lib)?(?:" + "|".join(map(re.escape, crates)) + r")(?:-[0-9a-f]{16})?\.(?:d|rlib|rmeta|lib|a|so|dll|dll\.lib|dll\.exp|pdb|exe|exp)")
    example = re.compile(r"(?:" + "|".join(map(re.escape, examples)) + r")(?:-[0-9a-f]{16})?\.(?:d|pdb|exe)") if examples else None
    for directory, pattern in (("incremental", incremental), (".fingerprint", package_dir), ("build", package_dir), ("deps", artifact), ("examples", example)):
        parent = profile / directory
        if parent.is_dir() and pattern:
            for path in parent.iterdir():
                if pattern.fullmatch(path.name):
                    yield path


def old_link_products(profile, package, stale):
    # Cargo can leave a second hard link at the profile root after deps is pruned.
    # Also catch leftovers from before this cleanup rule was introduced.
    cutoff = None if stale else (profile / STATE).stat().st_mtime_ns
    lib = package["lib"]["name"]
    binary = package["package"]["name"].replace("-", "_")
    names = (f"lib{lib}.rlib", f"lib{lib}.a", f"{lib}.lib", f"{lib}.pdb", f"{binary}.pdb")
    for name in names:
        path = profile / name
        if path.is_file() and (cutoff is None or path.stat().st_mtime_ns < cutoff):
            yield path
    for crate in (lib, binary):
        for path in (profile / "deps").glob(f"{crate}.*.rcgu.o"):
            if cutoff is None or path.stat().st_mtime_ns < cutoff:
                yield path


def disposable_paths(workspace):
    """Only known generated paths. Check the newest entry, not just the parent timestamp."""
    local, tools = workspace / ".local", workspace / ".tools"
    now = time.time()
    idle = now - 7 * DAY
    for parent, pattern in ((local, r"package-src-[0-9a-f]{12}"), (tools, r"source-materials-[0-9a-f]{32}")):
        if parent.is_dir():
            for path in parent.iterdir():
                if re.fullmatch(pattern, path.name) and path.is_dir():
                    yield path, now - DAY

    logs = sorted(p for p in (local / "package-logs").glob("package-*.log")
                  if re.fullmatch(r"package-\d{8}-\d{6}-\d{3}-\d+\.log", p.name) and p.is_file())
    for log in logs[:-10]:
        yield log, now - DAY

    # WebView profiles can contain persistent state. Only take regenerable caches
    # inside local test outputs, never the profile or its enclosing data directory.
    for root in (local, workspace / "output"):
        for profile in root.glob("*/*/cache/webview/EBWebView"):
            for name in ("Default/Cache", "Default/Code Cache", "Default/GPUCache",
                         "component_crx_cache", "GrShaderCache", "ShaderCache", "GPUPersistentCache"):
                yield profile / name, idle

    # Native tools and Gradle have their own build lifetimes independent of Cargo.
    try:
        tasks = subprocess.run(
            [Path(os.environ["SystemRoot"]) / "System32/tasklist.exe", "/FO", "CSV", "/NH"],
            capture_output=True, timeout=5, check=True,
        )
    except (OSError, subprocess.SubprocessError) as error:
        print(f"Tool cache cleanup deferred: {error}")
        return
    running = {row.split(b'",', 1)[0].strip(b'"').lower() for row in tasks.stdout.splitlines()}
    if not running.intersection({b"java.exe", b"javaw.exe", b"studio64.exe"}):
        build = workspace / "src-tauri/gen/android/app/build"
        for name in ("intermediates", "tmp"):
            yield build / name, idle
    if not running.intersection({b"cmake.exe", b"msbuild.exe", b"ninja.exe", b"make.exe", b"nmake.exe"}):
        for name in ("ffmpeg-build", "ocr-build", "whisper-build"):
            yield tools / "release-cache" / name, idle
        for name in ("cpufeatures", "leptonica", "tesseract"):
            yield local / "android-ocr" / name, idle


def retire_intermediates(workspace, check_only):
    total = 0
    for path, cutoff in disposable_paths(workspace):
        try:
            if not path.exists():
                continue
            size = safe_tree(path, workspace, older_than=cutoff)
            if size is None:
                continue
            if check_only:
                print(f"Plan: retire {path.relative_to(workspace)} ({size / 1024**2:.1f} MiB)")
            elif path.is_dir():
                shutil.rmtree(path)
            else:
                path.unlink()
            total += size
        except (OSError, ValueError) as error:
            print(f"Cleanup deferred for {path}: {error}")
    return total


def maintain(workspace, check_only=False):
    workspace = workspace.absolute()
    target = workspace / "src-tauri" / "target"
    package = tomllib.loads((workspace / "src-tauri" / "Cargo.toml").read_text(encoding="utf-8"))
    version = json.loads((workspace / "package.json").read_text(encoding="utf-8"))["version"]
    if package["package"]["name"] != "subtitle-vocabulary-list" or package["package"]["version"] != version:
        raise ValueError("Application versions differ; cache cleanup deferred.")
    if os.environ.get("CARGO_TARGET_DIR") or os.environ.get("CARGO_BUILD_BUILD_DIR"):
        print("Cargo cache cleanup deferred: custom target/build directory is configured.")
        return {"deferred": True, "removedBytes": 0}
    all_profiles = profiles(target)
    stale = []
    for profile in all_profiles:
        state = profile / STATE
        try:
            saved = json.loads(state.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            saved = {}
        if saved.get("version") != version:
            stale.append(profile)
    # Keep executable outputs, runtime libraries, tools and third-party dependencies.
    removed = 0
    try:
        with ExitStack() as locks:
            for profile in all_profiles:
                safe_tree(profile / ".cargo-lock", target)
                if not check_only:
                    locks.enter_context(cargo_lock(profile))
            candidates = [(p, safe_tree(p, target)) for profile in stale for p in project_caches(profile, package)]
            for profile in all_profiles:
                for path in old_link_products(profile, package, profile in stale):
                    candidates.append((path, safe_tree(path, target)))
            extra = retire_intermediates(workspace, check_only)
            if check_only:
                for profile in stale:
                    print(f"Plan: retire application caches for {profile} (keep dependencies; current {version}).")
                planned = extra + sum(size for _, size in candidates)
                print(f"Selected caches: {planned / 1024**3:.2f} GiB (logical size).")
                return {"version": version, "removedBytes": 0, "plannedBytes": planned}
            removed += extra
            for path, size in candidates:
                if path.is_dir():
                    shutil.rmtree(path)
                else:
                    path.unlink()
                removed += size
            for profile in stale:
                state = profile / STATE
                temporary = profile / (STATE + ".tmp")
                safe_tree(state, target) if state.exists() else None
                safe_tree(temporary, target) if temporary.exists() else None
                temporary.write_text(json.dumps({"version": version}), encoding="utf-8")
                temporary.replace(state)
            if removed or stale:
                print(f"Workspace cleanup ({version}): retired {removed / 1024**3:.2f} GiB (logical size); dependencies and user data retained.")
    except (BlockingIOError, PermissionError) as error:
        print(f"Cargo cache cleanup deferred; no process was stopped: {error}")
        return {"version": version, "deferred": True, "removedBytes": removed}
    return {"version": version, "removedBytes": removed, "profiles": [str(p) for p in stale]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check-only", action="store_true")
    options = parser.parse_args()
    try:
        maintain(Path(__file__).resolve().parent.parent, options.check_only)
        return 0
    except (OSError, ValueError) as error:
        print(f"Cargo cache cleanup deferred: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
