import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "verify_marketplace_vsix.py"


def write_vsix(directory: Path, manifest: dict) -> Path:
    path = directory / "klynt-ai-local-2026.12.38.vsix"
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("extension/package.json", json.dumps(manifest))
        archive.writestr("extension/README.md", "# Klynt")
    return path


def run_verifier(vsix: Path, version: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-B", str(SCRIPT), str(vsix), "--version", version],
        capture_output=True,
        text=True,
        check=False,
    )


class TestVerifyMarketplaceVsix(unittest.TestCase):
    def test_accepts_the_release_identity_and_version(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            vsix = write_vsix(root, {"name": "klynt", "publisher": "aiermolenko", "version": "2026.12.38"})
            result = run_verifier(vsix, "2026.12.38")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("aiermolenko.klynt 2026.12.38", result.stdout)

    def test_rejects_a_stale_version_and_a_foreign_extension(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            stale = write_vsix(root, {"name": "klynt", "publisher": "aiermolenko", "version": "2026.12.37"})
            self.assertEqual(run_verifier(stale, "2026.12.38").returncode, 1)
            foreign = write_vsix(root, {"name": "cline", "publisher": "saoudrizwan", "version": "2026.12.38"})
            result = run_verifier(foreign, "2026.12.38")
            self.assertEqual(result.returncode, 1)
            self.assertIn("::error::", result.stdout)


if __name__ == "__main__":
    unittest.main()