#!/usr/bin/env python3
"""Build Klynt releases without committing changes to upstream manifests."""
import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import gzip
import hashlib
import json
import mmap
import os
from pathlib import Path
import platform
import re
import shutil
import signal
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parent.parent
MANIFESTS = {"cli": "apps/cli/package.json", "extension": "apps/vscode/package.json"}
THIRD_PARTY_NOTICES = "THIRD_PARTY_NOTICES.txt"
EXTENSION_NAME = "klynt"
EXTENSION_PUBLISHER = "aiermolenko"
EXTENSION_ID = f"{EXTENSION_PUBLISHER}.{EXTENSION_NAME}"
PRODUCT_NAME = "Klynt"
REPOSITORY = "https://github.com/anton-iermolenko/klynt-ai-local"
README_IMAGES = ("assets/branding/klynt-banner.png", "assets/docs/context-budget.png")
EXTENSION_PACKAGER = "local/package-extension.cjs"
RELEASE_WORKFLOW = ".github/workflows/klynt-github-release.yml"
KEPT_WORKFLOWS = (
    "ext-vscode-test-e2e.yml",
    "ext-vscode-test.yml",
    "klynt-github-release.yml",
    "sdk-test.yml",
)
RETIRED_WORKFLOWS = (
    "cli-publish.yml",
    "desktop-test.yml",
    "desktop-publish.yml",
    "ext-jb-test-integration.yml",
    "ext-vscode-ab-package.yml",
    "ext-vscode-publish-legacy.yml",
    "ext-vscode-publish-nightly.yml",
    "ext-vscode-publish-stable.yml",
    "ext-vscode-publish.yml",
    "repo-delete-agent-promo-comments.yml",
    "repo-label-issues.yml",
    "repo-stale-issues.yml",
    "repo-strip-agent-badges.yml",
    "sdk-publish.yml",
)
RETIRED_PATHS = (
    ".github/actions/sign-windows-cli",
    ".github/scripts/coverage_check",
    "apps/vscode-rollout",
    "apps/vscode/scripts/publish-marketplace.mjs",
    "apps/vscode/scripts/publish-nightly.mjs",
    "apps/vscode/scripts/report-issue.js",
    "apps/vscode/scripts/marketplace-readme.mjs",
    "apps/vscode/scripts/repro-cloud-session.mjs",
    "apps/vscode/scripts/api-secrets-parser.mjs",
    "apps/vscode/README.marketplace.md",
    "apps/vscode/vitest.cloud.config.ts",
    "apps/cli/script/publish-npm.ts",
    "sdk/scripts/release.ts",
    "sdk/scripts/version.ts",
    "apps/examples/desktop-app",
    "apps/examples/menubar",
    "apps/vscode/standalone",
    "apps/vscode/src/standalone",
    "apps/vscode/src/hosts/external",
    "apps/vscode/testing-platform",
    "apps/vscode/scripts/package-standalone.mjs",
    "apps/vscode/scripts/test-standalone-core-api-server.ts",
    "apps/vscode/scripts/testing-platform-orchestrator.ts",
    "apps/vscode/scripts/testing-platform-workos-fetch-mock.cjs",
    "apps/vscode/scripts/download-ripgrep.mjs",
    "apps/vscode/scripts/generate-stubs.js",
    "apps/vscode/scripts/get-vscode-usages.sh",
    "apps/vscode/scripts/test-hostbridge-server.ts",
    "apps/vscode/tests/specs",
)
PINNED_PROTOBUFJS = "7.6.6"
# The DeepSeek tokenizer plugin is distributed on its own (klynt-deepseek-tokenizer
# on the repack tap) together with the real tokenizer dictionary; it is no longer
# bundled into Klynt release artifacts.
DEEPSEEK_TOKENIZER_PLUGIN_FILES = (
    "deepseek-v41-tokenizer.ts",
    "deepseek-v41-tokenizer/tokenizer.json",
)
DEEPSEEK_TOKENIZER_PLUGIN_MARKERS = (
    b"DeepSeek v4.1 Tokenizer",
)


def run(root, *args, env=None):
    subprocess.run(args, cwd=root, check=True, env=env)


def git(root, *args):
    return subprocess.check_output(["git", *args], cwd=root, text=True).strip()


def read_release(root):
    release = json.loads((root / "local/release.json").read_text())
    if not re.fullmatch(r"[1-9]\d{3}\.(?:[1-9]|1[0-2])\.[1-9]\d*", release["version"]):
        raise ValueError("Fork version must be year.month.release, with no leading zeroes")
    for field in ["displayName", "description"]:
        if not isinstance(release[field], str) or not release[field].strip():
            raise ValueError(f"Missing release {field}")
    return release


def artifact_names(version):
    return {
        "cliArchiveAmd64": f"klynt-ai-local-{version}-linux-amd64.tar.gz",
        "cliArchiveArm64": f"klynt-ai-local-{version}-linux-arm64.tar.gz",
        "cliArchiveWindowsAmd64": f"klynt-ai-local-{version}-windows-amd64.zip",
        "vsix": f"klynt-ai-local-{version}.vsix",
        "checksums": "SHA256SUMS",
    }


def verify_release_identity(root, release):
    """Verify Klynt release identity in source manifests, packagers and workflow."""
    version = release["version"]
    if release.get("displayName") != PRODUCT_NAME:
        raise ValueError(f"Release displayName must be {PRODUCT_NAME}")
    if release.get("repository") != REPOSITORY:
        raise ValueError(f"Release repository must be {REPOSITORY}")
    if not release.get("description", "").strip():
        raise ValueError("Missing release description")
    for name, relative in MANIFESTS.items():
        manifest = json.loads((root / relative).read_text())
        if manifest.get("displayName") != release["displayName"]:
            raise ValueError(f"{relative} displayName does not match local/release.json")
        description = manifest.get("description", "")
        if not description.strip() or "Klynt" not in manifest.get("displayName", ""):
            raise ValueError(f"{relative} description must be Klynt product metadata")
        for stale in ("Cline / AI Local", "cline-ai-local", "Cline"):
            if stale in description:
                raise ValueError(f"{relative} description still contains {stale}")
        url = manifest.get("repository", {}).get("url", "")
        if url.removeprefix("git+").removesuffix(".git") != REPOSITORY:
            raise ValueError(f"{relative} repository.url must be {REPOSITORY}")
        if manifest.get("homepage") != REPOSITORY:
            raise ValueError(f"{relative} homepage must be {REPOSITORY}")
    extension = fork_extension_manifest(json.loads((root / MANIFESTS["extension"]).read_text()), release)
    verify_extension_identity(extension)
    if extension["displayName"] != release["displayName"]:
        raise ValueError("Stamped extension displayName does not match the release")
    packager = (root / EXTENSION_PACKAGER).read_text()
    if "klynt-ai-local-${version}.vsix" not in packager or "cline-ai-local" in packager:
        raise ValueError(f"{EXTENSION_PACKAGER} must package {artifact_names(version)['vsix']}")
    workflow = (root / RELEASE_WORKFLOW).read_text()
    repo_slug = REPOSITORY.removeprefix("https://github.com/")
    for expected in (
        f"github.repository == '{repo_slug}'",
        "klynt-ai-local-$VERSION-linux-amd64.tar.gz",
        "klynt-ai-local-$VERSION-windows-amd64.zip",
        "local/release.py windows",
        "klynt-ai-local-$VERSION.vsix",
        "refs/tags/fork/*:refs/tags/fork/*",
        "local/release.py notes --tag",
        "--notes-file",
    ):
        if expected not in workflow:
            raise ValueError(f"{RELEASE_WORKFLOW} is missing {expected}")
    if "klynt-searxng-$VERSION.tar.gz" in workflow:
        raise ValueError(f"{RELEASE_WORKFLOW} must not attach the standalone SearXNG plugin to the Klynt release")
    if "klynt-ai-local-rules-$VERSION.tar.gz" in workflow:
        raise ValueError(f"{RELEASE_WORKFLOW} must not attach the standalone rules bundle to the Klynt release")
    return {
        "displayName": release["displayName"],
        "version": version,
        "repository": REPOSITORY,
        "extensionId": EXTENSION_ID,
        "extensionPackage": EXTENSION_NAME,
        "extensionPublisher": EXTENSION_PUBLISHER,
        "cliCommand": "klynt",
        "artifacts": artifact_names(version),
    }


def verify_packaging_surface(root, tracked=None):
    """Verify retired upstream packaging is gone and D9 pins are applied."""
    if tracked is None:
        tracked = git(root, "ls-files").splitlines()
    workflows = sorted(path.name for path in (root / ".github/workflows").glob("*.yml"))
    problems = []
    for name in RETIRED_WORKFLOWS:
        if name in workflows:
            problems.append(f"retired workflow still present: {name}")
    for name in KEPT_WORKFLOWS:
        if name not in workflows:
            problems.append(f"required workflow missing: {name}")
    for workflow in (root / ".github/workflows").glob("*.yml"):
        if "github.repository == 'cline/cline'" in workflow.read_text():
            problems.append(f"workflow still guards the upstream cline/cline repository: {workflow.name}")
    for relative in RETIRED_PATHS:
        if (root / relative).exists():
            problems.append(f"obsolete packaging path still present: {relative}")
    npm_locks = [path for path in tracked if path.endswith("package-lock.json") or path.endswith("npm-shrinkwrap.json")]
    if npm_locks:
        problems.append("npm lockfiles tracked; D9 requires bun-only workspace resolution: " + ", ".join(npm_locks))
    if "bun.lock" not in tracked:
        problems.append("root bun.lock is not tracked")
    root_overrides = json.loads((root / "package.json").read_text()).get("overrides", {})
    if root_overrides.get("protobufjs") != PINNED_PROTOBUFJS:
        problems.append(f"root protobufjs override must be {PINNED_PROTOBUFJS}")
    if problems:
        raise ValueError("; ".join(problems))
    return {
        "workflows": workflows,
        "retiredWorkflows": list(RETIRED_WORKFLOWS),
        "retiredPathsAbsent": list(RETIRED_PATHS),
        "npmLockfiles": [],
        "bunLockfile": "bun.lock",
        "protobufjsPin": PINNED_PROTOBUFJS,
    }


def resolve_upstream_ref(root):
    for ref in ("refs/remotes/origin/main", "refs/remotes/origin/local-main", "refs/heads/local-main", "local-main"):
        if subprocess.run(["git", "rev-parse", "--verify", "--quiet", ref + "^{commit}"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
            return ref
    raise ValueError("Cannot resolve upstream branch for provenance (expected origin/main or origin/local-main)")


def provenance(root, *, development=False):
    release = read_release(root)
    versions = {name: json.loads((root / path).read_text())["version"] for name, path in MANIFESTS.items()}
    versions["core"] = json.loads((root / "sdk/packages/core/package.json").read_text())["version"]
    upstream = git(root, "merge-base", "HEAD", resolve_upstream_ref(root))
    source = git(root, "rev-parse", "HEAD")
    tag = "fork/" + release["version"]
    tagged = subprocess.run(["git", "rev-parse", "--verify", "refs/tags/" + tag + "^{commit}"], cwd=root, capture_output=True, text=True)
    if not development and tagged.returncode == 0 and tagged.stdout.strip() != source:
        raise ValueError(f"{tag} already identifies another commit; increment local/release.json")
    return {
        "forkVersion": release["version"],
        "displayName": release["displayName"],
        "description": release["description"],
        "extensionId": EXTENSION_ID,
        "sourceCommit": source,
        "sourceBranch": git(root, "branch", "--show-current"),
        "sourceTree": git(root, "rev-parse", "HEAD^{tree}"),
        "upstreamCommit": upstream,
        "upstreamVersions": versions,
        "versions": {"cli": release["version"], "extension": release["version"], "core": versions["core"]},
    }


def fork_extension_manifest(manifest, release):
    """Namespace VS Code contributions without rewriting URLs or upstream source."""
    old_name = manifest["name"]
    old_prefix = "cline" if old_name == "claude-dev" else old_name

    def rewrite(value, key=""):
        if isinstance(value, dict):
            return {rewrite(k): rewrite(v, k) for k, v in value.items()}
        if isinstance(value, list):
            return [rewrite(item, key) for item in value]
        if not isinstance(value, str):
            return value
        if key == "when":
            condition = re.sub(r"\b" + re.escape(old_prefix) + r"\.", EXTENSION_NAME + ".", value)
            return condition.replace(old_name + ".", EXTENSION_NAME + ".")
        for prefix in (old_name + ".", old_name + "-", old_prefix + "."):
            if value.startswith(prefix):
                return EXTENSION_NAME + value[len(prefix) - 1:]
        return value

    result = rewrite(manifest)
    result.update(name=EXTENSION_NAME, publisher=EXTENSION_PUBLISHER)
    contributions = result.get("contributes", {})
    for command in contributions.get("commands", []):
        if command.get("category") in ("Cline", "Klynt"):
            command["category"] = release["displayName"]
    for container in contributions.get("viewsContainers", {}).get("activitybar", []):
        container["title"] = release["displayName"]
    return result


def verify_extension_identity(manifest):
    if manifest.get("name") != EXTENSION_NAME or manifest.get("publisher") != EXTENSION_PUBLISHER:
        raise ValueError(f"Packaged extension must use {EXTENSION_ID}")
    for command in manifest.get("contributes", {}).get("commands", []):
        if not command["command"].startswith(EXTENSION_NAME + "."):
            raise ValueError("Packaged extension command namespace is incorrect")


@contextmanager
def stamped_manifests(root, release):
    """Restore exact original bytes even when a compiler or packaging step fails."""
    originals = {root / path: (root / path).read_bytes() for path in MANIFESTS.values()}
    readme = root / "apps/vscode/README.md"
    originals[readme] = readme.read_bytes()
    images = [(root / relative, root / "apps/vscode" / relative) for relative in README_IMAGES]
    for _source, target in images:
        if target.exists():
            raise ValueError(f"Remove the stale generated extension README image before rebuilding: {target.name}")
    try:
        for path in [root / p for p in MANIFESTS.values()]:
            manifest = json.loads(originals[path])
            if path == root / MANIFESTS["extension"]:
                manifest = fork_extension_manifest(manifest, release)
            for field in ["version", "displayName", "description"]:
                manifest[field] = release[field]
            if release.get("repository"):
                manifest["repository"] = {**manifest.get("repository", {}), "url": release["repository"]}
                manifest["homepage"] = release["repository"]
                manifest["bugs"] = {"url": release["repository"] + "/issues"}
            path.write_text(json.dumps(manifest, indent="\t", ensure_ascii=False) + "\n")
        readme.write_bytes((root / "README.md").read_bytes())
        for source, target in images:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(source.read_bytes())
        yield
    finally:
        for path, contents in originals.items():
            path.write_bytes(contents)
        for _source, target in images:
            target.unlink(missing_ok=True)


def write_provenance(root, record, package):
    for target in [package / "source-provenance.json", root / "apps/cli/dist/source-provenance.json", root / "apps/vscode/dist/source-provenance.json"]:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(record, indent=2) + "\n")


def verify_artifacts(root, record, package, vsix):
    import zipfile
    expected = record["forkVersion"]
    actual = subprocess.check_output([str(package / "bin/klynt"), "--version"], text=True).strip()
    if actual != expected or json.loads((package / "package.json").read_text())["version"] != expected:
        raise ValueError("Compiled CLI version does not match the fork release")
    if not (package / THIRD_PARTY_NOTICES).read_bytes().strip():
        raise ValueError("Compiled CLI third-party notices are empty")
    with zipfile.ZipFile(vsix) as archive:
        if not archive.read("extension/dist/" + THIRD_PARTY_NOTICES).strip():
            raise ValueError("Packaged extension third-party notices are empty")
        manifest = json.loads(archive.read("extension/package.json"))
        if any(manifest[k] != record[k] for k in ["displayName", "description"]):
            raise ValueError("Packaged extension branding does not match the release")
        verify_extension_identity(manifest)
        if manifest["version"] != expected:
            raise ValueError("Packaged extension version is incorrect")
        if json.loads(archive.read("extension/dist/source-provenance.json")) != record:
            raise ValueError("VSIX provenance does not match the CLI")
        for relative in README_IMAGES:
            if archive.read("extension/" + relative) != (root / relative).read_bytes():
                raise ValueError(f"VSIX is missing its fork README image: {relative}")
        if "<!-- KLYNT_README -->" not in archive.read(next(name for name in archive.namelist() if name.lower() == "extension/readme.md")).decode():
            raise ValueError("VSIX is missing the fork introduction")
        runtime = record["coreRuntimeBuildId"].encode()
        if runtime not in archive.read("extension/dist/extension.js"):
            raise ValueError("Extension runtime identity does not match provenance")
    bundle_version = subprocess.check_output(["bun", str(root / "apps/cli/dist/index.js"), "--version"], cwd=root, text=True).strip()
    if bundle_version != expected:
        raise ValueError("CLI bundle version does not match the fork release")
    for path in [package / "bin/klynt", root / "apps/cli/dist/index.js"]:
        with path.open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as content:
            if content.find(runtime) < 0:
                raise ValueError("CLI runtime identity does not match provenance")
    files = [package / "bin/klynt", root / "apps/cli/dist/index.js", vsix]
    artifacts = []
    for path in files:
        with path.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        artifacts.append({"path": str(path.relative_to(root)), "bytes": path.stat().st_size, "sha256": digest})
    receipt = {**record, "artifacts": artifacts}
    (root / "apps/vscode/dist/release-artifacts.json").write_text(json.dumps(receipt, indent=2) + "\n")
    return receipt


FORK_TAG_PREFIX = "fork/"
RELEASE_CUT_SUBJECT = re.compile(r"^Cut (?:Klynt|Cline / AI Local|release) release version\b", re.I)
NOISE_SUBJECT = re.compile(r"^(?:chore|ci|build|test)(?:\([^)]*\))?!?:", re.I)
FIX_SUBJECT = re.compile(r"\b(?:fix(?:e[sd])?|repair(?:s|ed)?|hotfix)\b", re.I)
DOCS_SUBJECT = re.compile(r"^(?:docs?|documentation)(?:\([^)]*\))?!?:", re.I)
NOTE_SECTIONS = ("Features & enhancements", "Fixes", "Documentation & tooling")


def _tag_commit(root, tag):
    result = subprocess.run(
        ["git", "rev-parse", "--verify", "--quiet", f"refs/tags/{tag}^{{commit}}"],
        cwd=root, capture_output=True, text=True,
    )
    if result.returncode != 0:
        raise ValueError(f"Unknown release tag: {tag}")
    return result.stdout.strip()


def _is_ancestor(root, ancestor, descendant):
    return subprocess.run(
        ["git", "merge-base", "--is-ancestor", ancestor, descendant],
        cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    ).returncode == 0


def _tag_annotation(root, tag):
    output = git(root, "for-each-ref", "--format=%(contents)", "refs/tags/" + tag)
    lines = output.splitlines()
    subject = lines[0].strip() if lines else ""
    body = "\n".join(lines[1:]).strip()
    return subject, body


def _previous_release_tag(root, tag, current_commit):
    tags_output = git(root, "for-each-ref", "--format=%(refname:short)", "refs/tags/fork/*")
    best = None
    for candidate in [line.strip() for line in tags_output.splitlines() if line.strip()]:
        if candidate == tag:
            continue
        try:
            candidate_commit = _tag_commit(root, candidate)
        except ValueError:
            continue
        if candidate_commit == current_commit or not _is_ancestor(root, candidate_commit, current_commit):
            continue
        distance = int(git(root, "rev-list", "--count", f"{candidate_commit}..{current_commit}"))
        if distance <= 0:
            continue
        if best is None or distance < best[0] or (distance == best[0] and candidate > best[1]):
            best = (distance, candidate)
    return best[1] if best else None


def _note_section(subject):
    if FIX_SUBJECT.search(subject):
        return "Fixes"
    if DOCS_SUBJECT.match(subject):
        return "Documentation & tooling"
    return "Features & enhancements"


def generate_release_notes(root, tag, *, previous=None):
    """Render deterministic Markdown release notes body for a release titled Klynt <version>.

    The release title supplies the version heading, so the body omits a duplicate
    H1 and normalizes separators to single blank lines.
    """
    if not tag or not tag.startswith(FORK_TAG_PREFIX):
        raise ValueError("Release notes require a fork/<version> tag")
    current_commit = _tag_commit(root, tag)
    _annotation_subject, body = _tag_annotation(root, tag)
    version = tag.removeprefix(FORK_TAG_PREFIX)
    if previous:
        previous_commit = _tag_commit(root, previous)
        if not _is_ancestor(root, previous_commit, current_commit):
            raise ValueError(f"{previous} is not an ancestor of {tag}")
    else:
        previous = _previous_release_tag(root, tag, current_commit)
        previous_commit = _tag_commit(root, previous) if previous else None
    blocks = []
    if body:
        blocks.append(body)
    if previous_commit:
        output = git(root, "log", "--no-merges", "--reverse", "--format=%s", f"{previous_commit}..{current_commit}")
        subjects = [line.strip() for line in output.splitlines() if line.strip()]
        grouped = {section: [] for section in NOTE_SECTIONS}
        for subject in subjects:
            if RELEASE_CUT_SUBJECT.match(subject) or NOISE_SUBJECT.match(subject):
                continue
            grouped[_note_section(subject)].append(subject)
        if any(grouped.values()):
            changes = [f"Changes since `{previous}`:", ""]
            for section in NOTE_SECTIONS:
                if not grouped[section]:
                    continue
                changes.append(f"## {section}")
                changes.extend(f"- {subject}" for subject in grouped[section])
                changes.append("")
            blocks.append("\n".join(changes).strip())
        elif not body:
            raise ValueError(f"No user-facing commits between {previous} and {tag} and the tag annotation has no body")
    elif not body:
        raise ValueError(
            f"No previous fork/* release tag is available before {tag} and the tag annotation has no body; "
            "fetch fork/* tags or pass --previous"
        )
    blocks.append("\n".join([
        "## Install",
        "",
        "- CLI: `brew install anton-iermolenko/repack/klynt`",
        "- CLI (Windows): unzip the release's `klynt-ai-local-<version>-windows-amd64.zip` asset and add `bin\\klynt.exe` to your PATH.",
        f"- VS Code: install `klynt-ai-local-{version}.vsix` from this release.",
    ]))
    return "\n\n".join(block.strip() for block in blocks if block.strip()) + "\n"


def package_searxng(root, output, version, cli_version, source_commit):
    name = f"klynt-searxng-{version}"
    output.mkdir(parents=True, exist_ok=True)
    destination = output / f"{name}.tar.gz"
    with TemporaryDirectory() as directory:
        plugin = Path(directory) / "searxng-search.js"
        # Preserve the @cline/core import so the packaged CLI supplies its own SDK.
        run(root, "bun", "--eval", """
const [input, output] = Bun.argv.slice(-2);
const transpiler = new Bun.Transpiler({ loader: "ts", target: "node" });
await Bun.write(output, transpiler.transformSync(await Bun.file(input).text()));
""", "--", "sdk/examples/plugins/searxng-search.ts", str(plugin))
        provenance_file = Path(directory) / "source-provenance.json"
        provenance_file.write_text(json.dumps({
            "pluginVersion": version,
            "compatibleClineVersion": cli_version,
            "sourceCommit": source_commit,
        }, indent=2) + "\n", encoding="utf-8")
        files = [plugin, root / "local/setup-searxng.py", root / "local/searxng.example.json",
                 provenance_file, root / "LICENSE"]
        with destination.open("wb") as stream, gzip.GzipFile(fileobj=stream, mode="wb", mtime=0) as compressed:
            with tarfile.open(fileobj=compressed, mode="w") as archive:
                for path in files:
                    entry = tarfile.TarInfo(f"{name}/{path.name}")
                    entry.size = path.stat().st_size
                    with path.open("rb") as source:
                        archive.addfile(entry, source)
    return destination


def package_deepseek_tokenizer(root, output, version, cli_version, source_commit):
    name = f"klynt-deepseek-tokenizer-{version}"
    output.mkdir(parents=True, exist_ok=True)
    destination = output / f"{name}.tar.gz"
    with TemporaryDirectory() as directory:
        plugin = Path(directory) / "deepseek-v41-tokenizer.js"
        # Preserve the @cline/core import so the packaged CLI supplies its own SDK.
        run(root, "bun", "--eval", """
const [input, output] = Bun.argv.slice(-2);
const transpiler = new Bun.Transpiler({ loader: "ts", target: "node" });
await Bun.write(output, transpiler.transformSync(await Bun.file(input).text()));
""", "--", "sdk/examples/plugins/deepseek-v41-tokenizer.ts", str(plugin))
        # The plugin ships with the complete DeepSeek tokenizer dictionary so a
        # tap install works without any extra download step.
        dictionary = Path(directory) / "tokenizer.json"
        dictionary_bytes = (root / "sdk/examples/plugins/deepseek-v41-tokenizer/tokenizer.json").read_bytes()
        if b"klynt-synthetic-deepseek-v41" in dictionary_bytes:
            raise ValueError("DeepSeek tokenizer package must carry the real dictionary, not the retired synthetic fixture")
        dictionary_json = json.loads(dictionary_bytes)
        if not isinstance(dictionary_json.get("model"), dict) or dictionary_json["model"].get("type") != "BPE":
            raise ValueError("DeepSeek tokenizer package is missing the real tokenizer dictionary")
        dictionary.write_bytes(dictionary_bytes)
        provenance_file = Path(directory) / "source-provenance.json"
        provenance_file.write_text(json.dumps({
            "pluginVersion": version,
            "compatibleClineVersion": cli_version,
            "sourceCommit": source_commit,
        }, indent=2) + "\n", encoding="utf-8")
        files = [plugin, dictionary, root / "local/setup-deepseek-tokenizer.py",
                 provenance_file, root / "LICENSE"]
        with destination.open("wb") as stream, gzip.GzipFile(fileobj=stream, mode="wb", mtime=0) as compressed:
            with tarfile.open(fileobj=compressed, mode="w") as archive:
                for path in files:
                    entry = tarfile.TarInfo(f"{name}/{path.name}")
                    entry.size = path.stat().st_size
                    with path.open("rb") as source:
                        archive.addfile(entry, source)
    return destination


# The seven portable operating rules bundled by the tap's klynt-ai-local-rules
# formula. The archive preserves this bootstrap layout so the tap can run its
# existing bundle step against the extracted source root.
RULES_BUNDLE = (
    ("bootstrap/rules", "01-scope-and-communication.md"),
    ("bootstrap/rules", "02-workspace-and-evidence.md"),
    ("bootstrap/rules", "03-tools-and-edits.md"),
    ("bootstrap/rules", "04-recovery-and-continuity.md"),
    ("bootstrap/rules", "05-validation-and-delivery.md"),
    ("bootstrap/rules", "06-documentation-and-backups.md"),
    ("bootstrap/goal-team-example/rules", "07-goal-team-basics.md"),
)


def package_rules(root, output, version, cli_version, source_commit):
    name = f"klynt-ai-local-rules-{version}"
    output.mkdir(parents=True, exist_ok=True)
    destination = output / f"{name}.tar.gz"
    with TemporaryDirectory() as directory:
        provenance_file = Path(directory) / "source-provenance.json"
        provenance_file.write_text(json.dumps({
            "pluginVersion": version,
            "compatibleClineVersion": cli_version,
            "sourceCommit": source_commit,
        }, indent=2) + "\n", encoding="utf-8")
        members = [(root / relative / filename, f"{relative}/{filename}") for relative, filename in RULES_BUNDLE]
        for path, _ in members:
            if not path.is_file() or not path.stat().st_size:
                raise ValueError(f"Rules package requires a non-empty source rule: {path}")
        files = [*members, (provenance_file, "source-provenance.json"), (root / "LICENSE", "LICENSE")]
        with destination.open("wb") as stream, gzip.GzipFile(fileobj=stream, mode="wb", mtime=0) as compressed:
            with tarfile.open(fileobj=compressed, mode="w") as archive:
                for path, arcname in files:
                    entry = tarfile.TarInfo(f"{name}/{arcname}")
                    entry.size = path.stat().st_size
                    with path.open("rb") as source:
                        archive.addfile(entry, source)
    return destination


def package_release(root, record, package, vsix, arch):
    version = record["forkVersion"]
    platform_name = {"x64": "amd64", "arm64": "arm64"}[arch]
    output = root / "dist/klynt-release" / version
    output.mkdir(parents=True, exist_ok=True)
    cli_name = artifact_names(version)["cliArchiveAmd64" if platform_name == "amd64" else "cliArchiveArm64"].removesuffix(".tar.gz")
    cli_archive = output / (cli_name + ".tar.gz")
    with tarfile.open(cli_archive, "w:gz") as archive:
        for relative in ("bin/klynt", "package.json", "source-provenance.json", THIRD_PARTY_NOTICES):
            archive.add(package / relative, arcname=cli_name + "/" + relative)
        archive.add(root / "LICENSE", arcname=cli_name + "/LICENSE")
    extension = output / vsix.name
    shutil.copyfile(vsix, extension)
    sums = []
    for artifact in (cli_archive, extension):
        with artifact.open("rb") as stream:
            sums.append(f"{hashlib.file_digest(stream, 'sha256').hexdigest()}  {artifact.name}\n")
    (output / "SHA256SUMS").write_text("".join(sums))
    return output


def build(root, *, development=False):
    release = read_release(root)
    record = provenance(root, development=development)
    verify_release_identity(root, release)
    verify_packaging_surface(root)
    if development:
        record["developmentBuild"] = True
    if record["sourceBranch"] != "local-main" or git(root, "status", "--porcelain"):
        raise ValueError("Build releases from a clean, committed local-main checkout")
    if subprocess.check_output(["bun", "--version"], text=True).strip() != "1.4.2":
        raise ValueError("Bun 1.4.2 required")
    arch = {"x86_64": "x64", "aarch64": "arm64"}.get(platform.machine())
    if platform.system() != "Linux" or not arch:
        raise ValueError("This release helper targets Linux x64/arm64")
    package = root / "apps/cli/dist" / ("cli-linux-" + arch)
    # Install against upstream manifests before applying transient fork versions.
    run(root, "bun", "install", "--frozen-lockfile")
    with stamped_manifests(root, read_release(root)):
        run(root, "bun", "run", "build:sdk")
        run(root, "bun", "-F", "@cline/cli", "typecheck")
        run(root, "bun", "apps/cli/script/build.ts", "--single", "--skip-install", "--skip-sdk-build",
            env={**os.environ, "KLYNT_LINUX_X64_BASELINE": "1"})
        # Native compilation clears dist; build the Node bundle afterwards.
        run(root, "bun", "-F", "@cline/cli", "build")
        extension = root / "apps/vscode"
        run(extension, "bun", "run", "check-types")
        run(extension, "bun", "run", "build:production")
        record["coreRuntimeBuildId"] = subprocess.check_output(["bun", "--eval", "import {resolveSdkRuntimeBuildId} from './sdk/packages/core/scripts/runtime-build-id'; console.log(resolveSdkRuntimeBuildId(process.cwd()))"], cwd=root, text=True).strip()
        record["builtAtUtc"] = datetime.now(timezone.utc).isoformat()
        write_provenance(root, record, package)
        # Provenance must exist before packaging so the archive includes it.
        run(root, "node", "local/package-extension.cjs")
        vsix = extension / "dist" / artifact_names(record["forkVersion"])["vsix"]
        receipt = verify_artifacts(root, record, package, vsix)
    if git(root, "status", "--porcelain"):
        raise ValueError("Build changed tracked source; review before deployment")
    if not development:
        print(f"GitHub release assets: {package_release(root, record, package, vsix, arch)}")
    print(json.dumps(receipt, indent=2))


WINDOWS_CLI_DIR = "apps/cli/dist/cli-windows-x64"


def verify_windows_archive(root, record, archive):
    """Verify the packaged Windows CLI zip before it is attached to a release."""
    import zipfile
    version = record["forkVersion"]
    prefix = f"klynt-ai-local-{version}-windows-amd64/"
    expected = {prefix + name for name in ("bin/klynt.exe", "package.json", "source-provenance.json",
                                           THIRD_PARTY_NOTICES, "LICENSE")}
    with zipfile.ZipFile(archive) as packaged:
        entries = set(packaged.namelist())
        if entries != expected:
            raise ValueError("Windows archive entries differ from the release file set: "
                             + ", ".join(sorted(entries ^ expected)))
        if packaged.read(prefix + "bin/klynt.exe")[:2] != b"MZ":
            raise ValueError("Windows archive does not contain a Windows executable")
        manifest = json.loads(packaged.read(prefix + "package.json"))
        if manifest.get("name") != "@cline/cli-windows-x64" or manifest.get("version") != version:
            raise ValueError("Windows archive package.json does not match the fork release")
        if not packaged.read(prefix + THIRD_PARTY_NOTICES).strip():
            raise ValueError("Windows archive third-party notices are empty")
        if packaged.read(prefix + "LICENSE") != (root / "LICENSE").read_bytes():
            raise ValueError("Windows archive LICENSE does not match the repository license")
        if json.loads(packaged.read(prefix + "source-provenance.json")) != record:
            raise ValueError("Windows archive provenance does not match the release")


def build_windows(root, *, development=False):
    """Cross-compile the Windows CLI and package the Scoop-shaped release zip."""
    release = read_release(root)
    record = provenance(root, development=development)
    verify_release_identity(root, release)
    verify_packaging_surface(root)
    if development:
        record["developmentBuild"] = True
    if git(root, "status", "--porcelain"):
        raise ValueError("Build the Windows CLI from a clean checkout")
    if subprocess.check_output(["bun", "--version"], text=True).strip() != "1.4.2":
        raise ValueError("Bun 1.4.2 required")
    package = root / WINDOWS_CLI_DIR
    # Install against upstream manifests before applying transient fork versions.
    run(root, "bun", "install", "--frozen-lockfile")
    with stamped_manifests(root, read_release(root)):
        run(root, "bun", "run", "build:sdk")
        # The Linux release runner cross-compiles windows-x64 and needs every
        # OpenTUI native variant for the target's FFI layer. On Windows the
        # same target is the host build, so build.ts smoke-tests the binary.
        run(root, "bun", "apps/cli/script/build.ts", "--target", "windows-x64",
            "--install-native-variants", "--skip-sdk-build")
        record["coreRuntimeBuildId"] = subprocess.check_output(
            ["bun", "--eval",
             "import {resolveSdkRuntimeBuildId} from './sdk/packages/core/scripts/runtime-build-id'; console.log(resolveSdkRuntimeBuildId(process.cwd()))"],
            cwd=root, text=True).strip()
        record["builtAtUtc"] = datetime.now(timezone.utc).isoformat()
        write_provenance(root, record, package)
        run(root, "bun", "local/package-cli-windows.ts", "--version", record["forkVersion"],
            "--dir", str(package), "--out", str(root / "dist/klynt-release"))
    if git(root, "status", "--porcelain"):
        raise ValueError("Build changed tracked source; review before deployment")
    archive = (root / "dist/klynt-release" / record["forkVersion"]
               / artifact_names(record["forkVersion"])["cliArchiveWindowsAmd64"])
    verify_windows_archive(root, record, archive)
    with archive.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    print(f"ARCHIVE={archive}")
    print(f"SHA256={digest}  {archive.name}")
    return archive


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["check", "build", "windows", "searxng", "deepseek-tokenizer", "rules", "notes"])
    parser.add_argument("--development", action="store_true", help="Build unpublished test artifacts at the current version without moving its release tag")
    parser.add_argument("--plugin-version", help="Plugin-only version (searxng, deepseek-tokenizer, rules), formed by appending a revision to the current fork version")
    parser.add_argument("--tag", help="Release tag for notes (fork/<version>)")
    parser.add_argument("--previous", help="Previous release tag to diff from (defaults to nearest fork/* ancestor)")
    parser.add_argument("--output", help="Write generated release notes to this path instead of stdout")
    args = parser.parse_args()
    if args.command == "notes":
        if not args.tag:
            parser.error("notes requires --tag fork/<version>")
        notes = generate_release_notes(ROOT, args.tag, previous=args.previous)
        if args.output:
            Path(args.output).write_text(notes, encoding="utf-8")
        else:
            print(notes, end="")
        return
    lock_path = Path(git(ROOT, "rev-parse", "--path-format=absolute", "--git-path", "klynt-build.lock"))
    with lock_path.open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if args.command == "check":
            release = read_release(ROOT)
            report = provenance(ROOT, development=True)
            report["identity"] = verify_release_identity(ROOT, release)
            report["packaging"] = verify_packaging_surface(ROOT)
            print(json.dumps(report, indent=2))
        elif args.command == "searxng":
            cli_version = read_release(ROOT)["version"]
            if not args.plugin_version or not re.fullmatch(re.escape(cli_version) + r"\.[1-9]\d*", args.plugin_version):
                parser.error(f"searxng requires --plugin-version {cli_version}.<revision>")
            if git(ROOT, "branch", "--show-current") != "local-main" or git(ROOT, "status", "--porcelain"):
                raise ValueError("Build releases from a clean, committed local-main checkout")
            output = ROOT / "dist/klynt-release" / args.plugin_version
            print(package_searxng(ROOT, output, args.plugin_version, cli_version, git(ROOT, "rev-parse", "HEAD")))
        elif args.command == "deepseek-tokenizer":
            cli_version = read_release(ROOT)["version"]
            if not args.plugin_version or not re.fullmatch(re.escape(cli_version) + r"\.[1-9]\d*", args.plugin_version):
                parser.error(f"deepseek-tokenizer requires --plugin-version {cli_version}.<revision>")
            if git(ROOT, "branch", "--show-current") != "local-main" or git(ROOT, "status", "--porcelain"):
                raise ValueError("Build releases from a clean, committed local-main checkout")
            output = ROOT / "dist/klynt-release" / args.plugin_version
            print(package_deepseek_tokenizer(ROOT, output, args.plugin_version, cli_version, git(ROOT, "rev-parse", "HEAD")))
        elif args.command == "rules":
            cli_version = read_release(ROOT)["version"]
            if not args.plugin_version or not re.fullmatch(re.escape(cli_version) + r"\.[1-9]\d*", args.plugin_version):
                parser.error(f"rules requires --plugin-version {cli_version}.<revision>")
            if git(ROOT, "branch", "--show-current") != "local-main" or git(ROOT, "status", "--porcelain"):
                raise ValueError("Build releases from a clean, committed local-main checkout")
            output = ROOT / "dist/klynt-release" / args.plugin_version
            print(package_rules(ROOT, output, args.plugin_version, cli_version, git(ROOT, "rev-parse", "HEAD")))
        else:
            def interrupted(signum, _frame):
                raise KeyboardInterrupt(f"Release interrupted by signal {signum}")
            for signum in [signal.SIGTERM, signal.SIGHUP]:
                signal.signal(signum, interrupted)
            if args.command == "windows":
                build_windows(ROOT, development=args.development)
            else:
                build(ROOT, development=args.development)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, subprocess.CalledProcessError, BlockingIOError) as error:
        sys.exit(str(error))
