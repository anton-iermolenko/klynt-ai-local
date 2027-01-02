"""Release failures must never leave fork versions in upstream source files."""
import importlib.util
import json
import os
import re
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
import zipfile
from unittest.mock import patch
from types import SimpleNamespace

spec = importlib.util.spec_from_file_location("release", Path(__file__).with_name("release.py"))
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)


class ReleaseTests(unittest.TestCase):
    def test_fork_readme_images_are_packaged_rasters_with_retained_svg_sources(self):
        root = Path(__file__).resolve().parent.parent
        introduction = (root / "README.md").read_text()
        images = re.findall(r"!\[[^\]]*\]\(([^)]+)\)", introduction)
        images += re.findall(r'<img\b[^>]*\bsrc="([^"]+)"', introduction)
        self.assertEqual(set(images), set(release.README_IMAGES))
        for relative in images:
            self.assertTrue(relative.endswith(".png"), relative)
            self.assertEqual((root / relative).read_bytes()[:8], b"\x89PNG\r\n\x1a\n")
            if relative != "assets/branding/klynt-banner.png":
                self.assertTrue((root / relative).with_suffix(".svg").exists())

    def test_pitch_is_synced_across_readme_about_release_and_extension_manifest(self):
        root = Path(__file__).resolve().parent.parent
        pitch = release.read_release(root)["description"]
        self.assertTrue(pitch.startswith("Klynt delivers polished context"))
        self.assertLessEqual(len(pitch), 350)
        self.assertNotIn("A workflow for sustained coding and investigation", pitch)
        self.assertNotIn("Long execution, done right", pitch)
        self.assertNotIn("Klynt pairs", pitch)

        def normalized(relative):
            return " ".join((root / relative).read_text().split())

        self.assertIn(pitch, normalized("README.md"))
        self.assertEqual(normalized("README.md").count(pitch), 1)
        self.assertIn(pitch, normalized("apps/vscode/webview-ui/src/components/settings/sections/AboutSection.tsx"))
        self.assertEqual(json.loads((root / release.MANIFESTS["extension"]).read_text())["description"], pitch)
        readme = normalized("README.md")
        for removed in ["Built for Local AI. Long execution, done right.",
                        "Long execution, done right — Local AI first.",
                        "Klynt pairs polished lossy history compaction",
                        "Runs on single-GPU RTX 3090 (Qwen3.8 27B, Qwen4 35B MoE) and multi-GPU"]:
            self.assertNotIn(removed, readme)
        about = normalized("apps/vscode/webview-ui/src/components/settings/sections/AboutSection.tsx")
        self.assertEqual(about.count(pitch), 1)
        self.assertNotIn("Long execution, done right", about)
        self.assertNotIn("Klynt pairs", about)
        for relative in ["README.md", "apps/vscode/webview-ui/src/components/settings/sections/AboutSection.tsx",
                         "apps/vscode/package.json", "docs/klynt/differences.md", "docs/klynt/compaction.md"]:
            self.assertNotIn("A workflow for sustained coding and investigation", normalized(relative))

    def test_current_tree_release_identity_and_packaging_surface(self):
        root = Path(__file__).resolve().parent.parent
        config = release.read_release(root)
        identity = release.verify_release_identity(root, config)
        self.assertEqual(identity["displayName"], "Klynt")
        self.assertEqual(identity["version"], config["version"])
        self.assertEqual(identity["repository"], "https://github.com/anton-iermolenko/klynt-ai-local")
        self.assertEqual(identity["extensionId"], "aiermolenko.klynt")
        self.assertEqual(identity["cliCommand"], "klynt")
        self.assertEqual(identity["artifacts"]["vsix"], f"klynt-ai-local-{config['version']}.vsix")
        self.assertEqual(identity["artifacts"]["cliArchiveAmd64"], f"klynt-ai-local-{config['version']}-linux-amd64.tar.gz")
        self.assertNotIn("searxng", identity["artifacts"])
        surface = release.verify_packaging_surface(root)
        self.assertEqual(surface["npmLockfiles"], [])
        self.assertEqual(surface["protobufjsPin"], "7.6.6")
        for retired in release.RETIRED_WORKFLOWS:
            self.assertNotIn(retired, surface["workflows"])

    def test_build_surface_uses_klynt_labels_and_no_stale_upstream_paths(self):
        root = Path(__file__).resolve().parent.parent
        manifest = json.loads((root / release.MANIFESTS["extension"]).read_text())
        properties = manifest["contributes"]["configuration"]["properties"]
        self.assertIn("klynt.pushNotifications.responseCompleted", properties)
        self.assertNotIn("cline.pushNotifications.responseCompleted", properties)
        forked = release.fork_extension_manifest(manifest, release.read_release(root))
        forked_properties = forked["contributes"]["configuration"]["properties"]
        self.assertIn("klynt.pushNotifications.responseCompleted", forked_properties)
        self.assertNotIn("cline.pushNotifications.responseCompleted", forked_properties)
        extension_source = (root / "apps/vscode/src/extension.ts").read_text()
        self.assertIn('getConfiguration("klynt.pushNotifications")', extension_source)
        self.assertNotIn("commandPrefix}.pushNotifications", extension_source)
        self.assertNotIn("apps/vscode/scripts/runclinecore.sh", release.RETIRED_PATHS)

        cli_build = (root / "apps/cli/script/build.ts").read_text()
        self.assertIn("Building Klynt CLI", cli_build)
        self.assertNotIn("Building @cline/cli", cli_build)
        self.assertNotIn("cline-smoke-", cli_build)

        python_proto = (root / "apps/vscode/scripts/build-python-proto.mjs").read_text()
        self.assertIn('path.join(clientDir, "klynt_client.py")', python_proto)
        self.assertIn("class KlyntClient:", python_proto)
        self.assertIn('name = "klynt-grpc-python"', python_proto)
        self.assertNotIn("cline_client.py", python_proto)
        self.assertNotIn("cline-grpc-python", python_proto)
        self.assertNotIn("class ClineClient", python_proto)

    def test_identity_rejects_stale_manifest_metadata(self):
        root = Path(__file__).resolve().parent.parent
        with tempfile.TemporaryDirectory() as directory:
            copy = Path(directory)
            for relative in ["local/release.json", "local/package-extension.cjs", release.RELEASE_WORKFLOW,
                             *release.MANIFESTS.values()]:
                target = copy / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes((root / relative).read_bytes())
            config = release.read_release(copy)
            extension_path = copy / release.MANIFESTS["extension"]
            extension = json.loads(extension_path.read_text())
            extension["displayName"] = "Cline / AI Local"
            extension_path.write_text(json.dumps(extension))
            with self.assertRaisesRegex(ValueError, "displayName"):
                release.verify_release_identity(copy, config)

    def test_packaging_surface_detects_reintroduced_upstream_lock_and_workflow(self):
        root = Path(__file__).resolve().parent.parent
        tracked = release.git(root, "ls-files").splitlines() + ["package-lock.json"]
        with self.assertRaisesRegex(ValueError, "npm lockfiles"):
            release.verify_packaging_surface(root, tracked=tracked)

    def test_source_manifest_is_published_identity_and_fork_stamping_is_idempotent(self):
        root = Path(__file__).resolve().parent.parent
        original = json.loads((root / release.MANIFESTS["extension"]).read_text())
        fork = release.fork_extension_manifest(original, {"displayName": "Klynt"})
        release.verify_extension_identity(fork)
        self.assertEqual(fork["publisher"] + "." + fork["name"], "aiermolenko.klynt")
        self.assertEqual(original["name"], "klynt")
        self.assertEqual(original["publisher"], "aiermolenko")
        release.verify_extension_identity(original)
        self.assertEqual(fork, original)
        self.assertEqual(fork["homepage"], original["homepage"])
        self.assertEqual(fork["repository"], original["repository"])
        self.assertEqual(fork["contributes"]["viewsContainers"]["activitybar"][0]["id"], "klynt-ActivityBar")
        self.assertEqual(fork["contributes"]["views"]["klynt-ActivityBar"][0]["id"], "klynt.SidebarProvider")
        self.assertIn("klynt.pushNotifications.responseCompleted", fork["contributes"]["configuration"]["properties"])
        menu = fork["contributes"]["menus"]["view/title"][0]
        self.assertEqual(menu["command"], "klynt.plusButtonClicked")
        self.assertEqual(menu["when"], "view == klynt.SidebarProvider")
        mutated = json.loads(json.dumps(original))
        mutated["publisher"] = "saoudrizwan"
        with self.assertRaisesRegex(ValueError, "aiermolenko.klynt"):
            release.verify_extension_identity(mutated)
        fork["contributes"]["commands"][0]["command"] = "cline.plusButtonClicked"
        with self.assertRaisesRegex(ValueError, "command namespace"):
            release.verify_extension_identity(fork)

    def test_searxng_archive_is_repeatable_and_contains_only_release_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "local").mkdir()
            for name in ("local/setup-searxng.py", "local/searxng.example.json", "LICENSE", "searxng.json"):
                (root / name).write_text("fixture")

            def build_plugin(_root, *args):
                self.assertIn("Bun.Transpiler", args[2])
                Path(args[-1]).write_text('import { createWebProviderPlugin } from "@cline/core";')

            version = "2026.11.2.1"
            with patch.object(release, "run", side_effect=build_plugin):
                archive = release.package_searxng(root, root / "first", version, "2026.11.2", "fixture")
                duplicate = release.package_searxng(root, root / "second", version, "2026.11.2", "fixture")
            self.assertEqual(archive.read_bytes(), duplicate.read_bytes())
            with tarfile.open(archive) as packaged:
                self.assertEqual({Path(path).name for path in packaged.getnames()}, {
                    "LICENSE", "searxng-search.js", "searxng.example.json", "setup-searxng.py", "source-provenance.json",
                })
                with packaged.extractfile(f"klynt-searxng-{version}/source-provenance.json") as provenance:
                    self.assertEqual(json.load(provenance)["compatibleClineVersion"], "2026.11.2")

    def test_failed_build_restores_manifests_readme_and_generated_banner(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            originals = {}
            for name, path in release.MANIFESTS.items():
                target = root / path
                target.parent.mkdir(parents=True, exist_ok=True)
                originals[target] = ('{ "name": "' + name + '", "version": "4.1.26", "publisher": "preserved" }\n').encode()
                target.write_bytes(originals[target])
            readme = root / "apps/vscode/README.md"
            originals[readme] = b"original extension readme\n"
            readme.write_bytes(originals[readme])
            (root / "apps/vscode/assets").mkdir()
            for relative in release.README_IMAGES:
                image = root / relative
                image.parent.mkdir(parents=True, exist_ok=True)
                image.write_bytes(b"documentation image fixture")
            (root / "README.md").write_text("<!-- KLYNT_README -->\nLocal-first coding agent.\nassets/branding/klynt-banner.png\n")
            metadata = {"version": "2026.10.1", "displayName": "Klynt", "description": "Local models"}
            with self.assertRaisesRegex(RuntimeError, "compiler failed"):
                with release.stamped_manifests(root, metadata):
                    extension = json.loads((root / release.MANIFESTS["extension"]).read_text())
                    self.assertEqual(extension["version"], "2026.10.1")
                    self.assertEqual(extension["publisher"], "aiermolenko")
                    self.assertEqual(extension["name"], "klynt")
                    self.assertEqual(json.loads((root / release.MANIFESTS["cli"]).read_text())["name"], "cli")
                    self.assertIn("assets/branding/klynt-banner.png", readme.read_text())
                    for relative in release.README_IMAGES:
                        self.assertEqual((root / "apps/vscode" / relative).read_bytes(), b"documentation image fixture")
                    raise RuntimeError("compiler failed")
            for path, expected in originals.items():
                self.assertEqual(path.read_bytes(), expected)
            for relative in release.README_IMAGES:
                self.assertFalse((root / "apps/vscode" / relative).exists())

    def test_successful_stamping_also_restores_identity_and_images(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            paths = [*release.MANIFESTS.values(), "apps/vscode/README.md", "README.md"]
            for relative in paths:
                path = root / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps({"name": "claude-dev", "publisher": "saoudrizwan"}))
            for relative in release.README_IMAGES:
                image = root / relative
                image.parent.mkdir(parents=True, exist_ok=True)
                image.write_bytes(b"fixture")
            original = (root / release.MANIFESTS["extension"]).read_bytes()
            with release.stamped_manifests(root, {"version": "2026.12.3", "displayName": "Klynt", "description": "Local models"}):
                release.verify_extension_identity(json.loads((root / release.MANIFESTS["extension"]).read_text()))
            self.assertEqual((root / release.MANIFESTS["extension"]).read_bytes(), original)
            self.assertTrue(all(not (root / "apps/vscode" / relative).exists() for relative in release.README_IMAGES))

    def test_only_explicit_development_build_can_reuse_a_tagged_version(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "local").mkdir()
            (root / "local/release.json").write_text(json.dumps({"version": "2026.10.2", "displayName": "Klynt", "description": "Local models"}))
            for name in [*release.MANIFESTS.values(), "sdk/packages/core/package.json"]:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('{"version":"1.0.0"}')
            def fake_git(_root, *args):
                return {("merge-base", "HEAD", "refs/remotes/origin/main"): "upstream", ("rev-parse", "HEAD"): "new-source", ("rev-parse", "HEAD^{tree}"): "new-tree", ("branch", "--show-current"): "local-main"}[args]
            with patch.object(release, "git", side_effect=fake_git), patch.object(release.subprocess, "run", return_value=SimpleNamespace(returncode=0, stdout="tagged-source")) as command:
                with self.assertRaisesRegex(ValueError, "already identifies another commit"):
                    release.provenance(root)
                record = release.provenance(root, development=True)
                self.assertEqual(record["forkVersion"], "2026.10.2")
                self.assertEqual(record["sourceCommit"], "new-source")
                self.assertEqual(record["extensionId"], "aiermolenko.klynt")
                self.assertTrue(all(call.args[0][1:3] == ["rev-parse", "--verify"] for call in command.call_args_list))

    def test_deepseek_tokenizer_archive_is_repeatable_and_contains_only_release_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "local").mkdir()
            (root / "local/setup-deepseek-tokenizer.py").write_text("fixture")
            (root / "LICENSE").write_text("fixture")
            dictionary_dir = root / "sdk/examples/plugins/deepseek-v41-tokenizer"
            dictionary_dir.mkdir(parents=True)
            (dictionary_dir / "tokenizer.json").write_text(json.dumps({
                "model": {"type": "BPE", "vocab": {}, "merges": []},
            }))

            def build_plugin(_root, *args):
                self.assertIn("Bun.Transpiler", args[2])
                Path(args[-1]).write_text('import { createPlugin } from "@cline/core";')

            version = "2026.11.2.1"
            with patch.object(release, "run", side_effect=build_plugin):
                archive = release.package_deepseek_tokenizer(root, root / "first", version, "2026.11.2", "fixture")
                duplicate = release.package_deepseek_tokenizer(root, root / "second", version, "2026.11.2", "fixture")
            self.assertEqual(archive.read_bytes(), duplicate.read_bytes())
            with tarfile.open(archive) as packaged:
                self.assertEqual({Path(path).name for path in packaged.getnames()}, {
                    "LICENSE", "deepseek-v41-tokenizer.js", "tokenizer.json",
                    "setup-deepseek-tokenizer.py", "source-provenance.json",
                })
                with packaged.extractfile(f"klynt-deepseek-tokenizer-{version}/source-provenance.json") as provenance:
                    self.assertEqual(json.load(provenance)["compatibleClineVersion"], "2026.11.2")

    def test_deepseek_tokenizer_package_rejects_the_retired_synthetic_fixture(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "local").mkdir()
            (root / "local/setup-deepseek-tokenizer.py").write_text("fixture")
            (root / "LICENSE").write_text("fixture")
            dictionary_dir = root / "sdk/examples/plugins/deepseek-v41-tokenizer"
            dictionary_dir.mkdir(parents=True)
            (dictionary_dir / "tokenizer.json").write_text(json.dumps({
                "format": "klynt-synthetic-deepseek-v41",
            }))

            def build_plugin(_root, *args):
                Path(args[-1]).write_text("plugin")

            with patch.object(release, "run", side_effect=build_plugin):
                with self.assertRaisesRegex(ValueError, "must carry the real dictionary"):
                    release.package_deepseek_tokenizer(root, root / "out", "2026.11.2.1", "2026.11.2", "fixture")

    def test_release_constants_retire_the_bundled_sample_plugin(self):
        self.assertFalse(hasattr(release, "verify_bundled_sample_plugins"))
        files = release.DEEPSEEK_TOKENIZER_PLUGIN_FILES
        markers = release.DEEPSEEK_TOKENIZER_PLUGIN_MARKERS
        self.assertIn("deepseek-v41-tokenizer.ts", files)
        self.assertIn(b"DeepSeek v4.1 Tokenizer", markers)
        self.assertNotIn("klynt-synthetic-deepseek-v41", files)
        self.assertNotIn(b"klynt-synthetic-deepseek-v41", markers)

    def test_rules_archive_is_repeatable_and_contains_only_release_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "LICENSE").write_text("fixture")
            for relative, name in release.RULES_BUNDLE:
                path = root / relative / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("# Rule\n\n" + name + "\n")
            version = "2026.12.37.1"
            archive = release.package_rules(root, root / "first", version, "2026.12.37", "fixture")
            duplicate = release.package_rules(root, root / "second", version, "2026.12.37", "fixture")
            self.assertEqual(archive.read_bytes(), duplicate.read_bytes())
            prefix = f"klynt-ai-local-rules-{version}"
            with tarfile.open(archive) as packaged:
                self.assertEqual(set(packaged.getnames()), {
                    f"{prefix}/LICENSE", f"{prefix}/source-provenance.json",
                    f"{prefix}/bootstrap/rules/01-scope-and-communication.md",
                    f"{prefix}/bootstrap/rules/02-workspace-and-evidence.md",
                    f"{prefix}/bootstrap/rules/03-tools-and-edits.md",
                    f"{prefix}/bootstrap/rules/04-recovery-and-continuity.md",
                    f"{prefix}/bootstrap/rules/05-validation-and-delivery.md",
                    f"{prefix}/bootstrap/rules/06-documentation-and-backups.md",
                    f"{prefix}/bootstrap/goal-team-example/rules/07-goal-team-basics.md",
                })
                with packaged.extractfile(f"{prefix}/source-provenance.json") as provenance:
                    self.assertEqual(json.load(provenance)["compatibleClineVersion"], "2026.12.37")
                # The tap bundle step reads exactly this bootstrap layout.
                with packaged.extractfile(f"{prefix}/bootstrap/rules/01-scope-and-communication.md") as rule:
                    self.assertEqual(rule.read().decode(), "# Rule\n\n01-scope-and-communication.md\n")
                with packaged.extractfile(f"{prefix}/bootstrap/goal-team-example/rules/07-goal-team-basics.md") as rule:
                    self.assertEqual(rule.read().decode(), "# Rule\n\n07-goal-team-basics.md\n")

    def test_rules_package_rejects_missing_or_empty_rules(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "LICENSE").write_text("fixture")
            for relative, name in release.RULES_BUNDLE:
                path = root / relative / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("" if name == "04-recovery-and-continuity.md" else "# Rule\n")
            with self.assertRaisesRegex(ValueError, "non-empty source rule"):
                release.package_rules(root, root / "out", "2026.12.37.1", "2026.12.37", "fixture")

    def test_package_release_omits_plugins_and_checksums_cli_and_vsix_only(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            package = root / "apps/cli/dist/cli-linux-x64"
            (package / "bin").mkdir(parents=True)
            (package / "bin/klynt").write_bytes(b"binary")
            for relative in ("package.json", "source-provenance.json", release.THIRD_PARTY_NOTICES):
                (package / relative).write_text("fixture")
            (root / "LICENSE").write_text("license")
            vsix = root / "apps/vscode/dist/klynt-ai-local-2026.10.1.vsix"
            vsix.parent.mkdir(parents=True)
            vsix.write_bytes(b"vsix")
            record = {"forkVersion": "2026.10.1", "sourceCommit": "fixture"}
            with patch.object(release, "package_searxng", side_effect=AssertionError("must not package searxng")):
                with patch.object(release, "package_deepseek_tokenizer", side_effect=AssertionError("must not package deepseek")):
                    with patch.object(release, "package_rules", side_effect=AssertionError("must not package rules")):
                        output = release.package_release(root, record, package, vsix, "x64")
            self.assertEqual(
                sorted(path.name for path in output.iterdir()),
                sorted(["klynt-ai-local-2026.10.1-linux-amd64.tar.gz", vsix.name, "SHA256SUMS"]),
            )
            entries = (output / "SHA256SUMS").read_text().splitlines()
            self.assertEqual(len(entries), 2)
            self.assertTrue(all(not any(plugin in entry for plugin in ("searxng", "deepseek", "rules")) for entry in entries))

    def test_release_workflow_omits_plugins_from_klynt_release_but_keeps_standalone_jobs(self):
        root = Path(__file__).resolve().parent.parent
        workflow = (root / release.RELEASE_WORKFLOW).read_text()
        release_job = workflow.split("  searxng:\n", 1)[0]
        self.assertNotIn("klynt-searxng-$VERSION.tar.gz", release_job)
        self.assertNotIn("klynt-deepseek-tokenizer-$VERSION.tar.gz", release_job)
        self.assertNotIn("klynt-ai-local-rules-$VERSION.tar.gz", release_job)
        self.assertNotIn("Upload versioned CLI, VSIX and SearXNG plugin", release_job)
        self.assertIn("local/release.py notes --tag", release_job)
        self.assertIn('--title "Klynt $VERSION"', release_job)
        self.assertIn('--notes-file "$RUNNER_TEMP/klynt-release-notes.md"', release_job)
        self.assertIn("refs/tags/fork/*:refs/tags/fork/*", release_job)
        self.assertIn("  searxng:\n", workflow)
        self.assertIn("local/release.py searxng --plugin-version", workflow)
        self.assertIn("klynt-searxng-$version.tar.gz", workflow)
        self.assertIn("  deepseek-tokenizer:\n", workflow)
        self.assertIn("local/release.py deepseek-tokenizer --plugin-version", workflow)
        self.assertIn("klynt-deepseek-tokenizer-$version.tar.gz", workflow)
        self.assertIn("  rules:\n", workflow)
        self.assertIn("local/release.py rules --plugin-version", workflow)
        self.assertIn("klynt-ai-local-rules-$version.tar.gz", workflow)

    def test_release_workflow_builds_macos_archive_in_parallel_without_gating_linux(self):
        root = Path(__file__).resolve().parent.parent
        workflow = (root / release.RELEASE_WORKFLOW).read_text()
        self.assertIn("  macos:\n", workflow)
        macos_job = workflow.split("  macos:\n", 1)[1].split("\n  windows-build:\n", 1)[0]
        # The macOS job queues first: without needs it never waits behind the
        # Linux validation and release jobs.
        self.assertNotIn("needs:", macos_job)
        self.assertIn("runs-on: macos-latest", macos_job)
        # Hosted macOS is the only runner: the dispatch input that could
        # redirect the build to a paid larger runner never worked and is gone.
        self.assertNotIn("macos_runner", workflow)
        # The Linux release must not depend on the macOS archive.
        release_job = workflow.split("  release:\n", 1)[1].split("  macos:\n", 1)[0]
        self.assertIn("needs: validate", release_job)
        self.assertNotIn("macos", release_job)
        # The archive is attached to the already-published release rather than
        # published as a separate one, and the checksums stay authoritative.
        self.assertIn("local/attach-release-asset.sh", macos_job)
        self.assertIn("klynt-ai-local-$VERSION-darwin-arm64.tar.gz", macos_job)
        self.assertNotIn("gh release create", macos_job)

    def test_release_workflow_cross_compiles_windows_cli_and_tests_it_on_windows(self):
        root = Path(__file__).resolve().parent.parent
        workflow = (root / release.RELEASE_WORKFLOW).read_text()
        self.assertIn("  windows-build:\n", workflow)
        build_job = workflow.split("  windows-build:\n", 1)[1].split("\n  windows-test:\n", 1)[0]
        # The Windows CLI is cross-compiled on the Linux runner from the tag.
        self.assertIn("runs-on: ubuntu-24.04", build_job)
        self.assertIn("needs: validate", build_job)
        self.assertIn("local/release.py windows", build_job)
        self.assertIn("actions/upload-artifact@", build_job)
        self.assertNotIn("gh release create", build_job)
        self.assertIn("  windows-test:\n", workflow)
        test_job = workflow.split("  windows-test:\n", 1)[1].split("\n  searxng:\n", 1)[0]
        # The cross-compiled binary is exercised on a real Windows runner
        # before the archive reaches the release.
        self.assertIn("runs-on: windows-latest", test_job)
        self.assertIn("needs: windows-build", test_job)
        self.assertIn("actions/download-artifact@", test_job)
        self.assertIn("& $exe --version", test_job)
        self.assertIn("hub status", test_job)
        self.assertIn("local/attach-release-asset.sh", test_job)
        self.assertIn("klynt-ai-local-$VERSION-windows-amd64.zip", test_job)
        self.assertNotIn("gh release create", test_job)
        # Neither Windows job gates the Linux release publish.
        release_job = workflow.split("  release:\n", 1)[1].split("  macos:\n", 1)[0]
        self.assertNotIn("windows", release_job)

    def test_release_workflow_retry_preserves_platform_checksum_lines(self):
        root = Path(__file__).resolve().parent.parent
        workflow = (root / release.RELEASE_WORKFLOW).read_text()
        release_job = workflow.split("  release:\n", 1)[1].split("  macos:\n", 1)[0]
        # A manual retry on an already published release refreshes the Linux
        # assets but keeps the checksum lines the platform jobs appended.
        self.assertIn('if gh release view "$RELEASE_TAG"', release_job)
        self.assertIn("SHA256SUMS.published", release_job)
        self.assertIn("gh release upload", release_job)
        self.assertIn("gh release create", release_job)
        # The uploaded Windows artifact keeps the version directory, so the
        # Windows job locates the archive instead of assuming a flat layout.
        test_job = workflow.split("  windows-test:\n", 1)[1].split("\n  searxng:\n", 1)[0]
        self.assertIn('Get-ChildItem -Path dist -Recurse -Filter "klynt-ai-local-$version-windows-amd64.zip"', test_job)
        # The launch-directory check changes directory, so the binary must be absolute.
        self.assertIn('$exe = (Resolve-Path -LiteralPath "dist/extracted/klynt-ai-local-$version-windows-amd64/bin/klynt.exe").Path', test_job)
        self.assertNotIn("dist/klynt-release/*/", workflow)

    def test_attach_release_asset_script_retries_concurrent_checksum_updates(self):
        root = Path(__file__).resolve().parent.parent
        script = (root / "local/attach-release-asset.sh").read_text()
        self.assertIn("gh release upload", script)
        self.assertIn('grep -q "  $archive\\$" SHA256SUMS || printf \'%s\\n\' "$checksum" >> SHA256SUMS', script)
        # Git for Windows prints the OpenSSL-style `hash *name` marker.
        self.assertIn("""checksum=$(sha256sum "$archive" | sed 's/ \\*/  /')""", script)
        # The macOS and Windows jobs rewrite SHA256SUMS; each re-reads its own
        # line after the upload and retries when a concurrent update dropped it.
        self.assertIn('for attempt in $(seq 1 "$attempts")', script)
        self.assertIn("did not survive in SHA256SUMS", script)

    def test_verify_windows_archive_rejects_wrong_package_or_entries(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "LICENSE").write_text("license")
            record = {"forkVersion": "2026.10.1", "sourceCommit": "fixture"}
            archive = root / "klynt-ai-local-2026.10.1-windows-amd64.zip"
            prefix = "klynt-ai-local-2026.10.1-windows-amd64/"

            def write(entries):
                with zipfile.ZipFile(archive, "w") as packaged:
                    for name, data in entries.items():
                        packaged.writestr(prefix + name, data)

            good = {
                "bin/klynt.exe": b"MZ binary",
                "package.json": json.dumps({"name": "@cline/cli-windows-x64", "version": "2026.10.1"}),
                release.THIRD_PARTY_NOTICES: "notices",
                "LICENSE": "license",
                "source-provenance.json": json.dumps(record),
            }
            write(good)
            release.verify_windows_archive(root, record, archive)

            write({**good, "bin/klynt.exe": b"not-a-windows-exe"})
            with self.assertRaisesRegex(ValueError, "Windows executable"):
                release.verify_windows_archive(root, record, archive)

            write({**good, "package.json": json.dumps({"name": "@cline/cli-windows-x64", "version": "2026.10.2"})})
            with self.assertRaisesRegex(ValueError, "does not match the fork release"):
                release.verify_windows_archive(root, record, archive)

            write({**good, "extra.txt": "unexpected"})
            with self.assertRaisesRegex(ValueError, "differ from the release file set"):
                release.verify_windows_archive(root, record, archive)

            write({**good, "source-provenance.json": json.dumps({**record, "sourceCommit": "other"})})
            with self.assertRaisesRegex(ValueError, "provenance does not match"):
                release.verify_windows_archive(root, record, archive)

    def test_artifact_names_include_the_windows_cli_zip(self):
        names = release.artifact_names("2026.10.1")
        self.assertEqual(names["cliArchiveWindowsAmd64"], "klynt-ai-local-2026.10.1-windows-amd64.zip")

    def _git_fixture(self, root):
        env = dict(
            os.environ,
            GIT_AUTHOR_NAME="CI fixture", GIT_AUTHOR_EMAIL="ci@example.test",
            GIT_COMMITTER_NAME="CI fixture", GIT_COMMITTER_EMAIL="ci@example.test",
        )

        def git(*args):
            return subprocess.run(
                ["git", *args], cwd=root, env=env, check=True, capture_output=True, text=True,
            ).stdout.strip()

        def commit(name, subject):
            (root / name).write_text(subject + "\n")
            git("add", name)
            git("-c", "core.hooksPath=", "commit", "-m", subject)

        return git, commit

    def test_release_notes_group_ancestor_range_filter_noise_and_include_install(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            git, commit = self._git_fixture(root)
            git("init", "--initial-branch=local-main")
            commit("base.txt", "Add base feature")
            git("tag", "-a", "fork/2026.10.1", "-m", "Klynt 2026.10.1")
            commit("feature.txt", "Add shiny feature")
            commit("fix.txt", "Fix crash on startup")
            commit("docs.txt", "docs: document shiny feature")
            commit("chore.txt", "chore: refresh fixture noise")
            commit("cut.txt", "Cut Klynt release version 2026.10.2 for candidate abc (F1)")
            git("tag", "-a", "fork/2026.10.2", "-m", "Klynt 2026.10.2")
            git("switch", "-c", "hotfix", "fork/2026.10.1")
            commit("hotfix.txt", "Fix hotfix only branch")
            git("tag", "-a", "fork/2026.10.3", "-m", "Klynt 2026.10.3")
            git("switch", "local-main")

            notes = release.generate_release_notes(root, "fork/2026.10.2")
            self.assertEqual(notes, release.generate_release_notes(root, "fork/2026.10.2"))
            self.assertNotIn("# Klynt", notes)
            self.assertNotIn("Klynt 2026.10.2", notes)
            self.assertEqual(notes.count("2026.10.2"), 1)
            self.assertTrue(notes.startswith("Changes since `fork/2026.10.1`:"))
            self.assertEqual(notes, notes.strip() + "\n")
            self.assertNotIn("\n\n\n", notes)
            self.assertIn("Changes since `fork/2026.10.1`:", notes)
            self.assertIn("## Features & enhancements\n- Add shiny feature", notes)
            self.assertIn("## Fixes\n- Fix crash on startup", notes)
            self.assertIn("## Documentation & tooling\n- docs: document shiny feature", notes)
            self.assertNotIn("Cut Klynt release version", notes)
            self.assertNotIn("chore: refresh fixture noise", notes)
            self.assertNotIn("Fix hotfix only branch", notes)
            self.assertIn("brew install anton-iermolenko/repack/klynt", notes)
            self.assertIn("klynt-ai-local-<version>-windows-amd64.zip", notes)
            self.assertIn("klynt-ai-local-2026.10.2.vsix", notes)
            with self.assertRaisesRegex(ValueError, "not an ancestor"):
                release.generate_release_notes(root, "fork/2026.10.2", previous="fork/2026.10.3")

    def test_release_notes_include_substantive_tag_annotation_body(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            git, commit = self._git_fixture(root)
            git("init", "--initial-branch=local-main")
            commit("base.txt", "Add base feature")
            git("tag", "-a", "fork/2026.10.1", "-m", "Klynt 2026.10.1")
            commit("feature.txt", "Add shiny feature")
            git("tag", "-a", "fork/2026.10.2", "-m", "Klynt 2026.10.2", "-m", "Highlights from the release owner.")
            notes = release.generate_release_notes(root, "fork/2026.10.2")
            self.assertTrue(notes.startswith("Highlights from the release owner.\n\nChanges since `fork/2026.10.1`:"))
            self.assertNotIn("# Klynt", notes)
            self.assertNotIn("Klynt 2026.10.2", notes)
            self.assertEqual(notes.count("2026.10.2"), 1)
            self.assertIn("Highlights from the release owner.", notes)
            self.assertIn("- Add shiny feature", notes)

    def test_release_notes_single_tag_fallback_uses_annotation_and_rejects_empty(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            git, commit = self._git_fixture(root)
            git("init", "--initial-branch=local-main")
            commit("base.txt", "Initial commit")
            git("tag", "-a", "fork/2026.12.1", "-m", "Klynt 2026.12.1")
            with self.assertRaisesRegex(ValueError, "No previous fork/\\* release tag"):
                release.generate_release_notes(root, "fork/2026.12.1")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            git, commit = self._git_fixture(root)
            git("init", "--initial-branch=local-main")
            commit("base.txt", "Initial commit")
            git("tag", "-a", "fork/2026.12.1", "-m", "Klynt 2026.12.1", "-m", "Initial public release notes.")
            notes = release.generate_release_notes(root, "fork/2026.12.1")
            self.assertTrue(notes.startswith("Initial public release notes.\n\n## Install\n\n"))
            self.assertNotIn("# Klynt", notes)
            self.assertNotIn("Klynt 2026.12.1", notes)
            self.assertEqual(notes.count("2026.12.1"), 1)
            self.assertIn("Initial public release notes.", notes)

    def test_version_rejects_invalid_month_leading_zero_and_suffix(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "local").mkdir()
            for version in ["2026.13.1", "2026.01.1", "2026.10.0", "2026.10.1-ai-local"]:
                (root / "local/release.json").write_text(json.dumps({"version": version}))
                with self.assertRaises(ValueError):
                    release.read_release(root)


if __name__ == "__main__":
    unittest.main()
