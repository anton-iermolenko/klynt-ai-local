#!/usr/bin/env python3
"""Install the packaged DeepSeek v4.1 tokenizer plugin and its dictionary."""

import argparse
import json
import os
from pathlib import Path
import subprocess
from tempfile import NamedTemporaryFile


def configured_path(variable, default):
    value = os.environ.get(variable, "").strip()
    return Path(value).expanduser() if value else default


def read_dictionary(path):
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise ValueError(f"Packaged tokenizer dictionary is missing: {path}")
    except ValueError as error:
        raise ValueError(f"Invalid tokenizer dictionary in {path}") from error
    if (
        not isinstance(payload, dict)
        or not isinstance(payload.get("model"), dict)
        or payload["model"].get("type") != "BPE"
    ):
        raise ValueError(f"{path} is not a DeepSeek Hugging Face tokenizer export")
    return path.read_bytes()


def install_dictionary(source, target, force):
    """Copy the dictionary into place; returns a short status description."""
    if target.exists() or target.is_symlink():
        current = target.read_bytes() if target.is_file() else None
        if current == source:
            return "already installed"
        if not force:
            raise ValueError(
                f"Move the existing tokenizer data out of {target} or rerun with --force to replace it."
            )
    target.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=target.parent, delete=False) as staged:
        temporary = Path(staged.name)
        try:
            staged.write(source)
            staged.close()
            temporary.replace(target)
        finally:
            temporary.unlink(missing_ok=True)
    return "installed"


def main():
    parser = argparse.ArgumentParser(prog="klynt-deepseek-tokenizer", description=__doc__)
    parser.add_argument("plugin", type=Path, help=argparse.SUPPRESS)
    parser.add_argument("dictionary", type=Path, nargs="?", help=argparse.SUPPRESS)
    parser.add_argument("command", nargs="?", choices=("install-plugin",),
                        default="install-plugin", help="register the plugin and its dictionary for the current Klynt user")
    parser.add_argument("--force", action="store_true", help="replace existing tokenizer data")
    args = parser.parse_args()
    klynt_dir = configured_path("KLYNT_DIR", Path.home() / ".klynt")
    data_dir = configured_path("KLYNT_DATA_DIR", klynt_dir / "data")
    dictionary_target = data_dir / "tokenizers" / "deepseek-v41" / "tokenizer.json"
    dictionary = args.dictionary or Path(__file__).resolve().parent / "tokenizer.json"
    override = os.environ.get("DEEPSEEK_V41_TOKENIZER_PATH", "").strip()
    try:
        # A manually installed copy can register the same counter twice.
        entries = (
            klynt_dir / "plugins" / "deepseek-v41-tokenizer.ts",
            klynt_dir / "plugins" / "deepseek-v41-tokenizer.js",
        )
        for entry in entries:
            if entry.exists() or entry.is_symlink():
                raise ValueError(f"Move the existing DeepSeek tokenizer plugin out of {entry} before installing the packaged copy.")
        state = install_dictionary(read_dictionary(dictionary), dictionary_target, args.force)
        subprocess.run(["klynt", "plugin", "install", str(args.plugin), "--force"], check=True)
        print(f"DeepSeek v4.1 tokenizer dictionary {state}: {dictionary_target}")
        if override and Path(override).expanduser() != dictionary_target:
            print(f"DEEPSEEK_V41_TOKENIZER_PATH points at {override}; the plugin will keep reading that file.")
        print("Select the DeepSeek v4.1 model and its counting plugin in the Klynt local inference settings to use exact token counting.")
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"klynt-deepseek-tokenizer: {error}\n")


if __name__ == "__main__":
    main()