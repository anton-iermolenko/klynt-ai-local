#!/usr/bin/env python3
"""Verify a release VSIX carries the Klynt identity and version before publishing it."""
import argparse
import json
import zipfile

EXPECTED_PUBLISHER = "aiermolenko"
EXPECTED_EXTENSION = "klynt"
MANIFEST_MEMBER = "extension/package.json"


def verify_manifest(manifest: dict, version: str) -> list[str]:
    errors = []
    if manifest.get("name") != EXPECTED_EXTENSION:
        errors.append(f"extension name is {manifest.get('name')!r}, expected {EXPECTED_EXTENSION!r}")
    if manifest.get("publisher") != EXPECTED_PUBLISHER:
        errors.append(f"publisher is {manifest.get('publisher')!r}, expected {EXPECTED_PUBLISHER!r}")
    if manifest.get("version") != version:
        errors.append(f"VSIX version is {manifest.get('version')!r}, release version is {version!r}")
    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("vsix", help="Path to the release VSIX downloaded from GitHub Releases")
    parser.add_argument("--version", required=True, help="Release version the VSIX must carry")
    args = parser.parse_args(argv)
    with zipfile.ZipFile(args.vsix) as archive:
        manifest = json.loads(archive.read(MANIFEST_MEMBER).decode("utf-8"))
    errors = verify_manifest(manifest, args.version)
    for error in errors:
        print(f"::error::{error}")
    if errors:
        return 1
    print(f"Verified {args.vsix} as {EXPECTED_PUBLISHER}.{EXPECTED_EXTENSION} {args.version}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())