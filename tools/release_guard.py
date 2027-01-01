#!/usr/bin/env python3
"""Reusable leak-scanning, deterministic ZIP packaging, and SHA256SUMS generator.

Uses Python 3 standard library only:
1. Scans every candidate file for accidental API keys, tokens, or private keys.
2. Refuses to overwrite an already-recorded published release unless --force is passed.
3. Builds a deterministic, fixed-timestamp ZIP archive with normalized permissions.
4. Generates both inner and outer SHA256SUMS.txt manifests.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path

FIXED_ZIP_TIME = (2026, 1, 1, 0, 0, 0)

SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("OpenAI/DeepSeek API Key", re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b")),
    ("GitHub Classic PAT", re.compile(r"\bghp_[A-Za-z0-9]{30,}\b")),
    ("GitHub Fine-Grained PAT", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{30,}\b")),
    ("Google API Key", re.compile(r"\bAIza[0-9A-Za-z_-]{30,}\b")),
    ("AWS Access Key ID", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("Private Key Block", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----")),
]

TEXT_EXTENSIONS = {
    ".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".go", ".kt", ".java",
    ".json", ".yml", ".yaml", ".toml", ".md", ".txt", ".html", ".css", ".svg",
    ".ps1", ".sh", ".env", ".xml", ".gradle",
}


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def scan_for_secrets(files: list[Path], root: Path) -> list[str]:
    findings: list[str] = []
    for path in files:
        if path.suffix.lower() not in TEXT_EXTENSIONS:
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        rel = path.relative_to(root).as_posix()
        for label, pattern in SECRET_PATTERNS:
            for match in pattern.finditer(text):
                snippet = match.group(0)[:10] + "..."
                findings.append(f"{rel}: potential {label} ({snippet})")
    return findings


def collect_files(root: Path, includes: list[str]) -> list[Path]:
    collected: list[Path] = []
    for item in includes:
        target = (root / item).resolve()
        if not target.exists():
            raise FileNotFoundError(f"Included path not found: {item}")
        if target.is_file():
            collected.append(target)
        else:
            for child in sorted(target.rglob("*")):
                if child.is_file() and "__pycache__" not in child.parts and ".git" not in child.parts:
                    collected.append(child)
    seen: set[Path] = set()
    unique: list[Path] = []
    for path in sorted(collected):
        if path not in seen:
            seen.add(path)
            unique.append(path)
    return unique


def build_deterministic_zip(
    root: Path,
    files: list[Path],
    zip_path: Path,
    extra_entries: dict[str, bytes] | None = None,
) -> None:
    zip_path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for file_path in files:
            arcname = file_path.relative_to(root).as_posix()
            info = zipfile.ZipInfo(filename=arcname, date_time=FIXED_ZIP_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            zf.writestr(info, file_path.read_bytes())
        for arcname, payload in sorted((extra_entries or {}).items()):
            info = zipfile.ZipInfo(filename=arcname, date_time=FIXED_ZIP_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            zf.writestr(info, payload)


def main() -> int:
    parser = argparse.ArgumentParser(description="Leak-scanning deterministic release packager.")
    parser.add_argument("--root", default=".", help="Repository root directory.")
    parser.add_argument("--name", required=True, help="Release artifact base name (e.g. zyntax).")
    parser.add_argument("--version", required=True, help="Semantic version tag (e.g. v1.2.0).")
    parser.add_argument(
        "--include",
        nargs="+",
        required=True,
        help="Files or directories relative to --root to package.",
    )
    parser.add_argument("--out-dir", default="dist", help="Output directory for release files.")
    parser.add_argument("--force", action="store_true", help="Allow overwriting an already-receipted release.")
    parser.add_argument("--scan-only", action="store_true", help="Only run secret scanning without writing ZIP.")
    args = parser.parse_args()

    root = Path(args.root).resolve()
    out_dir = (root / args.out_dir).resolve()
    files = collect_files(root, args.include)

    findings = scan_for_secrets(files, root)
    if findings:
        print("FAIL: Secret scan detected potential sensitive credentials:", file=sys.stderr)
        for item in findings:
            print(f"  - {item}", file=sys.stderr)
        return 2

    print(f"OK: Secret scan passed ({len(files)} files checked).")
    if args.scan_only:
        return 0

    receipt_path = out_dir / "publish-receipt.json"
    if receipt_path.exists() and not args.force:
        receipt = json.loads(receipt_path.read_text(encoding="utf-8-sig"))
        if receipt.get("version") == args.version:
            print(
                f"FAIL: Release {args.version} is already recorded in {receipt_path}. "
                "Bump version or pass --force.",
                file=sys.stderr,
            )
            return 3

    inner_lines = [
        f"{sha256_bytes(f.read_bytes())}  {f.relative_to(root).as_posix()}"
        for f in files
    ]
    inner_manifest = ("\n".join(inner_lines) + "\n").encode("utf-8")

    zip_name = f"{args.name}-{args.version}.zip"
    zip_path = out_dir / zip_name
    build_deterministic_zip(root, files, zip_path, extra_entries={"SHA256SUMS.txt": inner_manifest})

    outer_manifest_path = out_dir / "SHA256SUMS.txt"
    outer_line = f"{sha256_bytes(zip_path.read_bytes())}  {zip_name}\n"
    outer_manifest_path.write_text(outer_line, encoding="utf-8", newline="\n")

    print(f"OK: Built deterministic archive -> {zip_path}")
    print(f"OK: Wrote outer checksum -> {outer_manifest_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
