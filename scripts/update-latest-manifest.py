#!/usr/bin/env python3
"""Merge a platform asset into a GitHub Release's latest.json manifest with race protection."""
import datetime
import hashlib
import json
import pathlib
import subprocess
import sys
import tempfile
import time


def sha256_file(path: pathlib.Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def download_manifest(tag: str, repo: str, dest: pathlib.Path) -> dict:
    if dest.exists():
        dest.unlink()
    dl = subprocess.run(
        ["gh", "release", "download", tag, "--repo", repo, "-p", "latest.json", "-O", str(dest)],
        capture_output=True,
        text=True,
    )
    if dl.returncode == 0 and dest.exists():
        try:
            data = json.loads(dest.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {}


def main() -> int:
    if len(sys.argv) < 5:
        print(
            "Usage: update-latest-manifest.py <tag> <repo> <platform_key> <asset_path> [extra_key=extra_path ...]",
            file=sys.stderr,
        )
        return 2

    tag = sys.argv[1]
    repo = sys.argv[2]
    ver = tag.lstrip("vV")
    pairs = [(sys.argv[3], pathlib.Path(sys.argv[4]))]
    for extra in sys.argv[5:]:
        if "=" in extra:
            k, p = extra.split("=", 1)
            pairs.append((k.strip(), pathlib.Path(p.strip())))

    entries = {}
    base = f"https://github.com/{repo}/releases/download/{tag}"
    for key, asset_path in pairs:
        if not asset_path.is_file():
            print(f"Skipping missing asset for {key}: {asset_path}", file=sys.stderr)
            continue
        filename = asset_path.name
        entries[key] = {
            "url": f"{base}/{filename}",
            "sha256": sha256_file(asset_path),
            "filename": filename,
            "size": asset_path.stat().st_size,
        }

    if not entries:
        print("No valid assets to merge into latest.json", file=sys.stderr)
        return 1

    with tempfile.TemporaryDirectory() as tmp:
        manifest_path = pathlib.Path(tmp) / "latest.json"
        for attempt in range(1, 4):
            manifest = download_manifest(tag, repo, manifest_path)
            manifest["version"] = ver
            manifest.setdefault("notes", f"MusePrime {tag}")
            manifest["pub_date"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            manifest["release_page_url"] = f"https://github.com/{repo}/releases/tag/{tag}"
            platforms = manifest.get("platforms")
            if not isinstance(platforms, dict):
                platforms = {}
            for key, info in entries.items():
                platforms[key] = info
            manifest["platforms"] = platforms

            manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
            print(f"[attempt {attempt}] Uploading latest.json with keys: {sorted(platforms.keys())}")
            subprocess.run(
                ["gh", "release", "upload", tag, "--repo", repo, str(manifest_path), "--clobber"],
                check=True,
            )

            # Guard against parallel macOS/Linux/iOS sibling jobs overwriting latest.json
            time.sleep(4)
            verified = download_manifest(tag, repo, manifest_path)
            v_platforms = verified.get("platforms") if isinstance(verified.get("platforms"), dict) else {}
            ok = all(
                isinstance(v_platforms.get(k), dict) and v_platforms[k].get("sha256") == info["sha256"]
                for k, info in entries.items()
            )
            if ok:
                print(f"Verified latest.json contains {sorted(entries.keys())} (all keys: {sorted(v_platforms.keys())})")
                return 0
            print(f"[attempt {attempt}] Concurrent overwrite detected; retrying merge...", file=sys.stderr)

    print("Failed to verify latest.json merge after 3 attempts", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
