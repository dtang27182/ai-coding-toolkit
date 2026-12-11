import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";

const toolkitDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function install(argumentsList, sourceDirectory = toolkitDirectory) {
  return spawnSync(process.execPath, [path.join(sourceDirectory, "scripts", "init.mjs"), ...argumentsList], {
    cwd: sourceDirectory,
    encoding: "utf8",
  });
}

async function createRepository(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "toolkit target "));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("packages a standalone ui-design skill for Claude Desktop", async (t) => {
  const destination = await realpath(await createRepository(t));
  const result = install([destination, "--agent", "claude-desktop", "--tool", "ui-design", "--output-dir", "designs"]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(await readdir(destination), ["ui-design.zip"]);

  const extracted = await createRepository(t);
  const files = unzipSync(await readFile(path.join(destination, "ui-design.zip")));
  for (const [name, contents] of Object.entries(files)) {
    assert.ok(name.startsWith("ui-design/"));
    if (!name.endsWith("/")) {
      const target = path.join(extracted, name);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, contents);
    }
  }
  const skillDirectory = path.join(extracted, "ui-design");
  const skill = await readFile(path.join(skillDirectory, "SKILL.md"), "utf8");
  assert.match(skill, /^---\nname: ui-design\n/);
  assert.doesNotMatch(skill, /ai-coding-toolkit\//);
  for (const [, resource] of skill.matchAll(/"\$SKILL_DIR"\/([^\s`]+)/g)) {
    assert.ok((await lstat(path.join(skillDirectory, resource))).isFile(), resource);
  }
  assert.deepEqual(JSON.parse(await readFile(path.join(skillDirectory, "config.json"), "utf8")), { outputDirectory: "designs" });

  const example = await readFile(path.join(skillDirectory, "common/ui-spec/ui-root.example.ui.dsl"), "utf8");
  const expected = JSON.parse(await readFile(path.join(toolkitDirectory, "common/ui-spec/ui-root.example.ui.json"), "utf8"));
  await writeFile(path.join(destination, "feature.old.ui.dsl"), example);
  await writeFile(path.join(destination, "feature.new.ui.dsl"), example.replace("'none'", "'open_ai'"));
  function run(script, ...args) {
    const result = spawnSync(process.execPath, [path.join(skillDirectory, script), ...args], { cwd: destination, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  }
  assert.deepEqual(JSON.parse(run("common/ui-spec/parser/parse-spec.mjs", "feature.old.ui.dsl")), expected);
  run("common/ui-spec/parser/parse-spec.mjs", "feature.new.ui.dsl", "feature.diff.ui.json");
  run("common/ui-spec/diff-ui-spec.mjs", "feature.old.ui.dsl", "feature.new.ui.dsl", "feature.ui.diff");
  assert.match(await readFile(path.join(destination, "feature.ui.diff"), "utf8"), /^\+.*'open_ai'/m);
  run("generate/write-ui-design-manifest.mjs", "feature.old.ui.dsl");
  const manifest = JSON.parse(await readFile(path.join(destination, "ui-design-manifest.json"), "utf8"));
  assert.deepEqual(manifest, {
    oldUiDsl: path.join(destination, "feature.old.ui.dsl"),
    newUiDsl: path.join(destination, "feature.new.ui.dsl"),
    diffUiJson: path.join(destination, "feature.diff.ui.json"),
    diffUiDsl: path.join(destination, "feature.ui.diff"),
  });
});

test("writes the Claude Desktop ZIP in the current directory by default", async (t) => {
  const directory = await createRepository(t);
  const result = spawnSync(process.execPath, [
    path.join(toolkitDirectory, "scripts/init.mjs"), "--agent", "claude-desktop", "--tool", "ui-design",
  ], { cwd: directory, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(await readdir(directory), ["ui-design.zip"]);
});

test("rejects unsupported Claude Desktop packages before writing files", async (t) => {
  const destination = await createRepository(t);
  for (const args of [
    ["--agent", "claude-desktop"],
    ["--agent", "claude-desktop", "--tool", "feature-design"],
    ["--agent", "codex,claude-desktop", "--tool", "ui-design"],
  ]) {
    const result = install([destination, ...args]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--agent claude-desktop --tool ui-design/);
    assert.deepEqual(await readdir(destination), []);
  }
});

test("reports missing toolkit dependencies before modifying the target", async (t) => {
  const sourceDirectory = await createRepository(t);
  for (const directoryName of ["scripts", "adapters"]) {
    await cp(path.join(toolkitDirectory, directoryName), path.join(sourceDirectory, directoryName), {
      recursive: true,
    });
  }
  const repoDirectory = await createRepository(t);
  const existingPackage = '{"scripts":{"test":"existing"}}\n';
  await writeFile(path.join(repoDirectory, "package.json"), existingPackage);

  for (const argumentsList of [
    [repoDirectory],
    [repoDirectory, "--tool", "feature-design"],
    [repoDirectory, "--tool", "impl-design"],
    [repoDirectory, "--tool", "enrich-diff"],
    [repoDirectory, "--tool", "advanced-diff-viewer"],
    [repoDirectory, "--tool", "ui-design"],
    [repoDirectory, "--agent", "claude-desktop", "--tool", "ui-design"],
  ]) {
    const result = install(argumentsList, sourceDirectory);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Toolkit dependencies are missing/);
    assert.ok(result.stderr.includes(`Run "npm install" in ${await realpath(sourceDirectory)}`));
    assert.equal(result.stdout, "");
    assert.deepEqual(await readdir(repoDirectory), ["package.json"]);
    assert.equal(await readFile(path.join(repoDirectory, "package.json"), "utf8"), existingPackage);
  }
});

test("copies skills and scripts that work after the source checkout is removed", async (t) => {
  const sourceDirectory = await createRepository(t);
  for (const directoryName of ["scripts", "adapters", "feature-design", "impl-design", "enrich-diff", "advanced-diff-viewer", "ui-design", "common", "node_modules"]) {
    await cp(path.join(toolkitDirectory, directoryName), path.join(sourceDirectory, directoryName), {
      recursive: true,
      dereference: true,
    });
  }
  const repoDirectory = await createRepository(t);
  await writeFile(path.join(repoDirectory, "package.json"), '{"scripts":{"test":"existing"}}\n');

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = install([path.relative(sourceDirectory, repoDirectory)], sourceDirectory);
    assert.equal(result.status, 0, result.stderr);
  }
  await rm(sourceDirectory, { recursive: true });

  for (const toolName of ["feature-design", "impl-design", "ui-design"]) {
    const skillPath = path.join(repoDirectory, ".agents", "skills", toolName, "SKILL.md");
    assert.equal((await lstat(path.dirname(skillPath))).isSymbolicLink(), false);
    assert.equal(
      await readFile(skillPath, "utf8"),
      await readFile(path.join(toolkitDirectory, toolName, "SKILL.md"), "utf8")
    );
  }
  assert.equal(
    await readFile(path.join(repoDirectory, ".agents", "skills", "enrich-diff", "SKILL.md"), "utf8"),
    await readFile(path.join(toolkitDirectory, "enrich-diff", "skills", "enrich-diff", "SKILL.md"), "utf8")
  );
  for (const directoryName of ["feature-design", "impl-design", "enrich-diff", "advanced-diff-viewer", "ui-design", "common", "node_modules"]) {
    assert.equal(
      (await lstat(path.join(repoDirectory, "ai-coding-toolkit", directoryName))).isSymbolicLink(),
      false
    );
  }
  assert.deepEqual(JSON.parse(await readFile(path.join(repoDirectory, "package.json"), "utf8")).scripts, {
    test: "existing",
    "hld-visualizer": "node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/common/hld/visualizer",
    "diff-visualizer": "node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/enrich-diff/visualizer",
    "adv-diff": "node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/advanced-diff-viewer/visualizer",
    "parse-ui-spec": "node ai-coding-toolkit/common/ui-spec/parser/parse-spec.ts",
    "ui-spec-viewer": "node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/common/ui-spec/viewer",
    "ui-spec-viewer:build": "node ai-coding-toolkit/node_modules/vite/bin/vite.js build ai-coding-toolkit/common/ui-spec/viewer",
  });

  const inputPath = "ai-coding-toolkit/common/impl-dataflow/impl-dataflow.example.json";
  const validation = spawnSync(process.execPath, [
    "ai-coding-toolkit/common/impl-dataflow/validate-impl-dataflow.mjs", inputPath,
  ], { cwd: repoDirectory, encoding: "utf8" });
  assert.equal(validation.status, 0, validation.stderr);

  for (const [visualizerPath, title] of [
    ["common/hld/visualizer", "HLD Dataflow Visualizer"],
    ["enrich-diff/visualizer", "Enriched Diff Visualizer"],
    ["advanced-diff-viewer/visualizer", "Advanced Diff Viewer"],
    ["common/ui-spec/viewer", "UI Spec Viewer"],
  ]) {
    await rm(path.join(repoDirectory, "ai-coding-toolkit", visualizerPath, "dist"), {
      recursive: true,
      force: true,
    });
    const visualizerBuild = spawnSync(process.execPath, [
      "ai-coding-toolkit/node_modules/vite/bin/vite.js",
      "build",
      `ai-coding-toolkit/${visualizerPath}`,
    ], { cwd: repoDirectory, encoding: "utf8" });
    assert.equal(visualizerBuild.status, 0, visualizerBuild.stderr);
    assert.match(
      await readFile(path.join(repoDirectory, "ai-coding-toolkit", visualizerPath, "dist", "index.html"), "utf8"),
      new RegExp(title)
    );
  }
});

test("installs only feature-design while exposing the feature-design skill", async (t) => {
  const repoDirectory = await createRepository(t);
  await writeFile(path.join(repoDirectory, "package.json"), '{"scripts":{"test":"existing"}}\n');

  const result = install([repoDirectory, "--tool", "feature-design"]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(await readFile(path.join(repoDirectory, "package.json"), "utf8")).scripts, {
    test: "existing",
    "hld-visualizer": "node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/common/hld/visualizer",
  });
  assert.equal(
    await readFile(path.join(repoDirectory, ".agents", "skills", "feature-design", "SKILL.md"), "utf8"),
    await readFile(path.join(toolkitDirectory, "feature-design", "SKILL.md"), "utf8")
  );
  assert.equal((await lstat(path.join(repoDirectory, "ai-coding-toolkit", "feature-design"))).isDirectory(), true);
  assert.equal(
    await readFile(path.join(repoDirectory, ".agents/skills/feature-redesign/SKILL.md"), "utf8"),
    await readFile(path.join(toolkitDirectory, "feature-design/skills/feature-redesign/SKILL.md"), "utf8")
  );
  assert.equal((await lstat(path.join(repoDirectory, "ai-coding-toolkit", "common", "impl-dataflow"))).isDirectory(), true);
  assert.equal((await lstat(path.join(repoDirectory, "ai-coding-toolkit/common/hld/define/define-requirements.md"))).isFile(), true);
  assert.equal((await lstat(path.join(repoDirectory, "ai-coding-toolkit", "node_modules"))).isDirectory(), true);
  const visualizerPath = path.join(repoDirectory, "ai-coding-toolkit", "common", "hld", "visualizer");
  await assert.rejects(lstat(path.join(visualizerPath, "dist")), { code: "ENOENT" });
  const oldVisualizerPath = path.join(repoDirectory, "ai-coding-toolkit", "feature-design", "visualizer");
  await mkdir(oldVisualizerPath);
  await writeFile(path.join(oldVisualizerPath, "old-file.txt"), "old viewer");
  const oldDefinePath = path.join(repoDirectory, "ai-coding-toolkit", "feature-design", "define");
  await mkdir(oldDefinePath);
  await writeFile(path.join(oldDefinePath, "define-requirements.md"), "old instructions");
  await writeFile(path.join(repoDirectory, "package.json"), '{"scripts":{"hld-visualizer":"node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/feature-design/visualizer"}}\n');
  const migratedCommands = install([repoDirectory, "--tool", "feature-design"]);
  assert.equal(migratedCommands.status, 0, migratedCommands.stderr);
  await assert.rejects(lstat(oldVisualizerPath), { code: "ENOENT" });
  await assert.rejects(lstat(oldDefinePath), { code: "ENOENT" });
  assert.deepEqual(JSON.parse(await readFile(path.join(repoDirectory, "package.json"), "utf8")).scripts, {
    "hld-visualizer": "node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/common/hld/visualizer",
  });
  await writeFile(path.join(repoDirectory, "package.json"), '{"scripts":{"hld-visualizer":"node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/hld-gen-new/visualizer"}}\n');
  const olderCommands = install([repoDirectory, "--tool", "feature-design"]);
  assert.equal(olderCommands.status, 0, olderCommands.stderr);
  assert.deepEqual(JSON.parse(await readFile(path.join(repoDirectory, "package.json"), "utf8")).scripts, {
    "hld-visualizer": "node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/common/hld/visualizer",
  });
  await writeFile(path.join(repoDirectory, "package.json"), '{"scripts":{"hld-visualizer":"custom viewer"}}\n');
  const conflictingCommands = install([repoDirectory, "--tool", "feature-design"]);
  assert.equal(conflictingCommands.status, 0, conflictingCommands.stderr);
  assert.deepEqual(JSON.parse(await readFile(path.join(repoDirectory, "package.json"), "utf8")).scripts, {
    "hld-visualizer": "custom viewer",
  });

  const inputPath = "ai-coding-toolkit/common/impl-dataflow/impl-dataflow.example.json";
  const validation = spawnSync(process.execPath, [
    "ai-coding-toolkit/common/impl-dataflow/validate-impl-dataflow.mjs", inputPath,
  ], { cwd: repoDirectory, encoding: "utf8" });
  assert.equal(validation.status, 0, validation.stderr);

  const systemDataflowValidation = spawnSync(process.execPath, [
    "ai-coding-toolkit/common/sys-dataflow/validate-sys-dataflow.mjs",
    "ai-coding-toolkit/common/sys-dataflow/sys-dataflow.example.json",
  ], { cwd: repoDirectory, encoding: "utf8" });
  assert.equal(systemDataflowValidation.status, 0, systemDataflowValidation.stderr);

  const visualizerBuild = spawnSync(process.execPath, [
    "ai-coding-toolkit/node_modules/vite/bin/vite.js",
    "build",
    "ai-coding-toolkit/common/hld/visualizer",
  ], { cwd: repoDirectory, encoding: "utf8" });
  assert.equal(visualizerBuild.status, 0, visualizerBuild.stderr);
  for (const htmlFile of ["index.html", "system.html", "implementation.html"]) {
    assert.equal((await lstat(path.join(visualizerPath, "dist", htmlFile))).isFile(), true);
  }
});

test("installs impl-design independently and writes an implementation-only manifest", async (t) => {
  const repoDirectory = await createRepository(t);
  await writeFile(path.join(repoDirectory, "package.json"), '{"scripts":{"test":"existing"}}\n');

  const result = install([repoDirectory, "--tool", "impl-design", "--agent", "codex,claude"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    await readFile(path.join(repoDirectory, ".agents/skills/impl-design/SKILL.md"), "utf8"),
    await readFile(path.join(toolkitDirectory, "impl-design/SKILL.md"), "utf8")
  );
  assert.match(await readFile(path.join(repoDirectory, ".claude/skills/impl-design/SKILL.md"), "utf8"), /Bash\(node ai-coding-toolkit\/common\/impl-dataflow\/\*\)/);
  assert.equal((await lstat(path.join(repoDirectory, "ai-coding-toolkit/impl-design/define/define-requirements.md"))).isFile(), true);
  assert.equal((await lstat(path.join(repoDirectory, "ai-coding-toolkit/impl-design/define/high-level-requirements-template.md"))).isFile(), true);
  assert.equal((await lstat(path.join(repoDirectory, "ai-coding-toolkit/impl-design/generate/hld-doc-template.md"))).isFile(), true);
  await assert.rejects(lstat(path.join(repoDirectory, "ai-coding-toolkit/feature-design")), { code: "ENOENT" });
  assert.deepEqual(JSON.parse(await readFile(path.join(repoDirectory, "package.json"), "utf8")).scripts, {
    test: "existing",
    "hld-visualizer": "node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/common/hld/visualizer",
  });

  const featureDirectory = path.join(repoDirectory, "docs/plans/features/example");
  await mkdir(featureDirectory);
  const hldPath = path.join(featureDirectory, "example.hld.md");
  const detailedPath = path.join(featureDirectory, "example.detailed-requirements.md");
  const implPath = path.join(featureDirectory, "example.impl-dataflow.json");
  await writeFile(hldPath, "# Example High Level Design\n");
  await writeFile(detailedPath, "# Example Detailed Requirements\n");
  await writeFile(implPath, await readFile(path.join(toolkitDirectory, "common/impl-dataflow/impl-dataflow.example.json")));
  const manifestResult = spawnSync(process.execPath, [
    "ai-coding-toolkit/common/hld/generate/write-hld-manifest.mjs", hldPath, detailedPath,
  ], { cwd: repoDirectory, encoding: "utf8" });
  assert.equal(manifestResult.status, 0, manifestResult.stderr);
  assert.deepEqual(JSON.parse(await readFile(path.join(featureDirectory, "example.hld-manifest.json"), "utf8")), {
    hld: hldPath,
    implDataflow: implPath,
    detailedRequirements: detailedPath,
  });
});

test("installs ui-design with its parser, diff script, viewer, and VS Code extension", async (t) => {
  const repoDirectory = await createRepository(t);
  await writeFile(path.join(repoDirectory, "package.json"), '{"scripts":{"test":"existing"}}\n');

  const result = install([repoDirectory, "--tool", "ui-design", "--agent", "codex,claude"]);
  assert.equal(result.status, 0, result.stderr);
  const sourceSkill = await readFile(path.join(toolkitDirectory, "ui-design/SKILL.md"), "utf8");
  assert.equal(await readFile(path.join(repoDirectory, ".agents/skills/ui-design/SKILL.md"), "utf8"), sourceSkill);
  assert.match(await readFile(path.join(repoDirectory, ".claude/skills/ui-design/SKILL.md"), "utf8"), /Bash\(node ai-coding-toolkit\/common\/ui-spec\/parser\/parse-spec\.ts \*\)/);
  assert.deepEqual(JSON.parse(await readFile(path.join(repoDirectory, "package.json"), "utf8")).scripts, {
    test: "existing",
    "parse-ui-spec": "node ai-coding-toolkit/common/ui-spec/parser/parse-spec.ts",
    "ui-spec-viewer": "node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/common/ui-spec/viewer",
    "ui-spec-viewer:build": "node ai-coding-toolkit/node_modules/vite/bin/vite.js build ai-coding-toolkit/common/ui-spec/viewer",
  });
  await assert.rejects(lstat(path.join(repoDirectory, "ai-coding-toolkit/common/impl-dataflow")), { code: "ENOENT" });
  await assert.rejects(lstat(path.join(repoDirectory, "ai-coding-toolkit/common/enriched-patch")), { code: "ENOENT" });
  await assert.rejects(lstat(path.join(repoDirectory, "ai-coding-toolkit/config.json")), { code: "ENOENT" });
  const parsed = spawnSync(process.execPath, [
    "ai-coding-toolkit/common/ui-spec/parser/parse-spec.ts",
    "ai-coding-toolkit/common/ui-spec/ui-root.example.ui.dsl",
  ], { cwd: repoDirectory, encoding: "utf8" });
  assert.equal(parsed.status, 0, parsed.stderr);
  assert.deepEqual(JSON.parse(parsed.stdout), JSON.parse(await readFile(path.join(toolkitDirectory, "common/ui-spec/ui-root.example.ui.json"), "utf8")));
  await writeFile(path.join(repoDirectory, "before.ui.dsl"), 'page home {\n  text title { content "Before"; }\n}\n');
  await writeFile(path.join(repoDirectory, "after.ui.dsl"), 'page home {\n  text title { content "After"; }\n}\n');
  const diffCommand = "ai-coding-toolkit/common/ui-spec/diff-ui-spec.mjs";
  const diff = spawnSync(process.execPath, [diffCommand, "before.ui.dsl", "after.ui.dsl", "changes.diff"], {
    cwd: repoDirectory, encoding: "utf8",
  });
  assert.equal(diff.status, 0, diff.stderr);
  const patch = await readFile(path.join(repoDirectory, "changes.diff"), "utf8");
  assert.match(patch, /^@@ .+ @@/m);
  assert.match(patch, /^-  text title \{ content "Before"; \}$/m);
  assert.match(patch, /^\+  text title \{ content "After"; \}$/m);
  const build = spawnSync(process.execPath, [
    "ai-coding-toolkit/node_modules/vite/bin/vite.js", "build", "ai-coding-toolkit/common/ui-spec/viewer",
  ], { cwd: repoDirectory, encoding: "utf8" });
  assert.equal(build.status, 0, build.stderr);
  assert.equal((await lstat(path.join(repoDirectory, "ai-coding-toolkit/common/ui-spec/viewer/dist/index.html"))).isFile(), true);
  assert.equal((await lstat(path.join(repoDirectory, "ai-coding-toolkit/common/ui-spec/vscode-extension/syntaxes/ui-dsl.tmLanguage.json"))).isFile(), true);
});

test("installs enrich-diff without the system dataflow", async (t) => {
  const repoDirectory = await createRepository(t);
  await writeFile(
    path.join(repoDirectory, "package.json"),
    '{"scripts":{"test":"existing","diff-visualizer":"node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/common/diff-viewer/visualizer","diff-viewer":"node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/common/diff-viewer/viewer","system-dataflow-visualizer":"node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/common/system-dataflow/visualizer"}}\n'
  );

  const result = install([repoDirectory, "--tool", "enrich-diff"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    await readFile(path.join(repoDirectory, ".agents", "skills", "enrich-diff", "SKILL.md"), "utf8"),
    await readFile(path.join(toolkitDirectory, "enrich-diff", "skills", "enrich-diff", "SKILL.md"), "utf8")
  );
  for (const directoryName of ["enrich-diff", "common", "node_modules"]) {
    assert.equal((await lstat(path.join(repoDirectory, "ai-coding-toolkit", directoryName))).isDirectory(), true);
  }
  await assert.rejects(lstat(path.join(repoDirectory, "ai-coding-toolkit", "feature-design")), { code: "ENOENT" });
  assert.deepEqual(JSON.parse(await readFile(path.join(repoDirectory, "package.json"), "utf8")).scripts, {
    test: "existing",
    "diff-visualizer": "node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/enrich-diff/visualizer",
  });

  await assert.rejects(lstat(path.join(repoDirectory, "ai-coding-toolkit", "common", "sys-dataflow")), { code: "ENOENT" });
  await assert.rejects(lstat(path.join(repoDirectory, "ai-coding-toolkit", "enrich-diff", "instructions", "gen-sys-dataflow.md")), { code: "ENOENT" });
  await assert.rejects(lstat(path.join(repoDirectory, "ai-coding-toolkit", "enrich-diff", "scripts", "validate-sys-dataflow.mjs")), { code: "ENOENT" });

  const patchPath = path.join(repoDirectory, "feature.patch");
  const implementationValidation = spawnSync(process.execPath, [
    "ai-coding-toolkit/enrich-diff/scripts/validate-impl-dataflow.mjs",
    "ai-coding-toolkit/common/impl-dataflow/impl-dataflow.example.json",
  ], { cwd: repoDirectory, encoding: "utf8" });
  assert.equal(implementationValidation.status, 0, implementationValidation.stderr);

  await writeFile(patchPath, [
    "diff --git a/src/feature.ts b/src/feature.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/src/feature.ts",
    "@@ -0,0 +1,3 @@",
    "+export function feature() {",
    "+  return true;",
    "+}",
  ].join("\n"));
  const enrichedPatch = spawnSync(process.execPath, [
    "ai-coding-toolkit/common/enriched-patch/generate-enriched-patch.mjs", patchPath,
  ], { cwd: repoDirectory, encoding: "utf8" });
  assert.equal(enrichedPatch.status, 0, enrichedPatch.stderr);
  assert.equal(
    JSON.parse(await readFile(path.join(repoDirectory, "feature.enriched-patch.json"), "utf8")).elements["element-2"].name,
    "feature",
  );

  const visualizerBuild = spawnSync(process.execPath, [
    "ai-coding-toolkit/node_modules/vite/bin/vite.js",
    "build",
    "ai-coding-toolkit/enrich-diff/visualizer",
  ], { cwd: repoDirectory, encoding: "utf8" });
  assert.equal(visualizerBuild.status, 0, visualizerBuild.stderr);
  await assert.rejects(
    lstat(path.join(repoDirectory, "ai-coding-toolkit", "common", "enriched-patch", "visualizer")),
    { code: "ENOENT" }
  );
  await assert.rejects(
    lstat(path.join(repoDirectory, "ai-coding-toolkit", "common", "enriched-patch", "viewer", "index.html")),
    { code: "ENOENT" }
  );

  const retiredEntryPoint = path.join(repoDirectory, "ai-coding-toolkit", "common", "enriched-patch", "viewer", "index.html");
  await writeFile(retiredEntryPoint, "retired entry point");
  const systemVisualizerPath = path.join(repoDirectory, "ai-coding-toolkit", "common", "sys-dataflow", "visualizer");
  await mkdir(systemVisualizerPath, { recursive: true });
  for (const relativePath of ["index.html", "src/main.ts", "src/standalone.css", "tsconfig.json", "vite.config.mjs", "dist"]) {
    await mkdir(path.dirname(path.join(systemVisualizerPath, relativePath)), { recursive: true });
    await writeFile(path.join(systemVisualizerPath, relativePath), "retired standalone file");
  }
  const retiredDataflowDirectory = path.join(repoDirectory, "ai-coding-toolkit", "common", "system-dataflow");
  await mkdir(retiredDataflowDirectory);
  await writeFile(path.join(retiredDataflowDirectory, "system-dataflow.schema.json"), "{}\n");
  const retiredValidator = path.join(repoDirectory, "ai-coding-toolkit", "enrich-diff", "scripts", "validate-system-dataflow.mjs");
  await writeFile(retiredValidator, "retired validator");
  const retiredInstruction = path.join(repoDirectory, "ai-coding-toolkit", "enrich-diff", "instructions", "generate-system-dataflow.md");
  await writeFile(retiredInstruction, "retired instruction");
  const reinstall = install([repoDirectory, "--tool", "enrich-diff"]);
  assert.equal(reinstall.status, 0, reinstall.stderr);
  await assert.rejects(lstat(retiredEntryPoint), { code: "ENOENT" });
  await assert.rejects(lstat(path.join(repoDirectory, "ai-coding-toolkit", "common", "sys-dataflow")), { code: "ENOENT" });
  await assert.rejects(lstat(retiredDataflowDirectory), { code: "ENOENT" });
  await assert.rejects(lstat(retiredValidator), { code: "ENOENT" });
  await assert.rejects(lstat(retiredInstruction), { code: "ENOENT" });
});

test("installs Claude Code skills with Claude-only frontmatter", async (t) => {
  const repoDirectory = await createRepository(t);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = install([repoDirectory, "--tool", "feature-design", "--agent", "claude"]);
    assert.equal(result.status, 0, result.stderr);
  }
  const sourceSkill = await readFile(path.join(toolkitDirectory, "feature-design", "SKILL.md"), "utf8");
  const claudeSkill = await readFile(path.join(repoDirectory, ".claude", "skills", "feature-design", "SKILL.md"), "utf8");
  const sourceFrontmatterEnd = sourceSkill.indexOf("\n---\n");
  assert.ok(claudeSkill.startsWith(sourceSkill.slice(0, sourceFrontmatterEnd)));
  assert.ok(claudeSkill.endsWith(sourceSkill.slice(sourceFrontmatterEnd)));
  assert.match(claudeSkill, /\n {2}- Bash\(node ai-coding-toolkit\/feature-design\/generate\/\*\)\n/);
  assert.match(claudeSkill, /\n {2}- Bash\(node ai-coding-toolkit\/common\/impl-dataflow\/\*\)\n/);
  assert.doesNotMatch(claudeSkill, /\ncontext: fork\n/);
  const sourceRedesignSkill = await readFile(path.join(toolkitDirectory, "feature-design/skills/feature-redesign/SKILL.md"), "utf8");
  const claudeRedesignSkill = await readFile(path.join(repoDirectory, ".claude/skills/feature-redesign/SKILL.md"), "utf8");
  assert.ok(claudeRedesignSkill.endsWith(sourceRedesignSkill.slice(sourceRedesignSkill.indexOf("\n---\n"))));
  assert.match(claudeRedesignSkill, /\n {2}- Bash\(node ai-coding-toolkit\/feature-design\/generate\/\*\)\n/);
  assert.match(claudeRedesignSkill, /\n {2}- Bash\(node ai-coding-toolkit\/common\/impl-dataflow\/\*\)\n/);
  assert.match(claudeRedesignSkill, /\n {2}- Bash\(node ai-coding-toolkit\/common\/sys-dataflow\/\*\)\n/);
  await assert.rejects(lstat(path.join(repoDirectory, ".agents")), { code: "ENOENT" });

  const bothAgents = install([repoDirectory, "--tool", "enrich-diff", "--agent", "codex,claude"]);
  assert.equal(bothAgents.status, 0, bothAgents.stderr);
  const sourceEnrichDiffSkill = await readFile(
    path.join(toolkitDirectory, "enrich-diff", "skills", "enrich-diff", "SKILL.md"),
    "utf8"
  );
  assert.equal(
    await readFile(path.join(repoDirectory, ".agents", "skills", "enrich-diff", "SKILL.md"), "utf8"),
    sourceEnrichDiffSkill
  );
  const claudeEnrichDiffSkill = await readFile(path.join(repoDirectory, ".claude", "skills", "enrich-diff", "SKILL.md"), "utf8");
  assert.match(claudeEnrichDiffSkill, /\ncontext: fork\n/);
  assert.ok(claudeEnrichDiffSkill.endsWith(sourceEnrichDiffSkill.slice(sourceEnrichDiffSkill.indexOf("\n---\n"))));

  const conflictDirectory = path.join(repoDirectory, ".claude", "skills", "feature-design");
  await rm(conflictDirectory, { recursive: true });
  await mkdir(conflictDirectory);
  const emptyDirectoryInstall = install([repoDirectory, "--tool", "feature-design", "--agent", "claude"]);
  assert.equal(emptyDirectoryInstall.status, 0, emptyDirectoryInstall.stderr);
  assert.equal(await readFile(path.join(conflictDirectory, "SKILL.md"), "utf8"), claudeSkill);

  await rm(conflictDirectory, { recursive: true });
  await mkdir(conflictDirectory);
  await writeFile(path.join(conflictDirectory, "SKILL.md"), "existing skill");
  const conflict = install([repoDirectory, "--tool", "feature-design", "--agent", "claude"]);
  assert.notEqual(conflict.status, 0);
  assert.match(conflict.stderr, /Refusing to replace existing path/);
  assert.equal(await readFile(path.join(conflictDirectory, "SKILL.md"), "utf8"), "existing skill");
});

test("installs advanced-diff-viewer independently", async (t) => {
  const repoDirectory = await createRepository(t);
  await writeFile(path.join(repoDirectory, "package.json"), '{"scripts":{"test":"existing","advanced-diff-viewer":"node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/advanced-diff-viewer/visualizer","advanced-diff-viewer:generate":"node ai-coding-toolkit/advanced-diff-viewer/generate-diff-index.mjs"}}\n');
  await writeFile(path.join(repoDirectory, "app.ts"), "export const value = 1;\n");
  for (const argumentsList of [
    ["init", "--quiet"],
    ["config", "user.email", "test@example.com"],
    ["config", "user.name", "Test User"],
    ["add", "."],
    ["commit", "--quiet", "-m", "base"],
  ]) {
    const git = spawnSync("git", argumentsList, { cwd: repoDirectory, encoding: "utf8" });
    assert.equal(git.status, 0, git.stderr);
  }

  const result = install([repoDirectory, "--tool", "advanced-diff-viewer"]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(await readFile(path.join(repoDirectory, "package.json"), "utf8")).scripts, {
    test: "existing",
    "adv-diff": "node ai-coding-toolkit/node_modules/vite/bin/vite.js ai-coding-toolkit/advanced-diff-viewer/visualizer",
  });
  assert.equal((await lstat(path.join(repoDirectory, "ai-coding-toolkit/advanced-diff-viewer"))).isDirectory(), true);
  assert.equal((await lstat(path.join(repoDirectory, "ai-coding-toolkit/common/enriched-patch"))).isDirectory(), true);
  await assert.rejects(lstat(path.join(repoDirectory, "ai-coding-toolkit/config.json")), { code: "ENOENT" });
  await assert.rejects(lstat(path.join(repoDirectory, "docs/plans")), { code: "ENOENT" });
  await assert.rejects(lstat(path.join(repoDirectory, "ai-coding-toolkit/adv-diff/enriched-patch.json")), { code: "ENOENT" });
  await assert.rejects(lstat(path.join(repoDirectory, "ai-coding-toolkit/advanced-diff-viewer/visualizer/dist")), { code: "ENOENT" });
  await assert.rejects(lstat(path.join(repoDirectory, "ai-coding-toolkit/common/sys-dataflow")), { code: "ENOENT" });
  await assert.rejects(lstat(path.join(repoDirectory, ".agents")), { code: "ENOENT" });

  const visualizerBuild = spawnSync(process.execPath, [
    "ai-coding-toolkit/node_modules/vite/bin/vite.js", "build", "ai-coding-toolkit/advanced-diff-viewer/visualizer",
  ], { cwd: repoDirectory, encoding: "utf8" });
  assert.equal(visualizerBuild.status, 0, visualizerBuild.stderr);

  await writeFile(path.join(repoDirectory, "app.ts"), "export const value = 2;\n");
  const generated = spawnSync(process.execPath, [
    "ai-coding-toolkit/advanced-diff-viewer/generate-enriched-patch.mjs",
  ], { cwd: repoDirectory, encoding: "utf8" });
  assert.equal(generated.status, 0, generated.stderr);
  const index = JSON.parse(await readFile(path.join(repoDirectory, "adv-diff/enriched-patch.json"), "utf8"));
  assert.match(index.patch, /diff --git a\/app\.ts b\/app\.ts/);
  assert.doesNotMatch(index.patch, /diff --git a\/ai-coding-toolkit\//);

  const reinstall = install([repoDirectory, "--tool", "advanced-diff-viewer"]);
  assert.equal(reinstall.status, 0, reinstall.stderr);
  assert.equal((await lstat(path.join(repoDirectory, "ai-coding-toolkit/advanced-diff-viewer/visualizer/src/main.ts"))).isFile(), true);
  assert.equal((await lstat(path.join(repoDirectory, "adv-diff/enriched-patch.json"))).isFile(), true);
});

test("refreshes installed copies on repeat installation", async (t) => {
  const repoDirectory = await createRepository(t);
  const firstInstall = install([repoDirectory]);
  assert.equal(firstInstall.status, 0, firstInstall.stderr);
  const relativePaths = [
    ".agents/skills/feature-design/SKILL.md",
    ".agents/skills/feature-redesign/SKILL.md",
    ".agents/skills/ui-design/SKILL.md",
    "ai-coding-toolkit/common/ui-spec/parser/parser.ts",
    "ai-coding-toolkit/feature-design/generate/gen-design.md",
    "ai-coding-toolkit/node_modules/ajv/package.json",
  ];
  const installedContents = [];
  for (const relativePath of relativePaths) {
    installedContents.push(await readFile(path.join(repoDirectory, relativePath), "utf8"));
    await writeFile(path.join(repoDirectory, relativePath), "outdated copy");
  }
  const secondInstall = install([repoDirectory]);
  assert.equal(secondInstall.status, 0, secondInstall.stderr);
  for (let index = 0; index < relativePaths.length; index += 1) {
    assert.equal(await readFile(path.join(repoDirectory, relativePaths[index]), "utf8"), installedContents[index]);
  }
});

test("keeps configuration in each target and preserves unrelated npm commands", async (t) => {
  const firstRepo = await createRepository(t);
  const secondRepo = await createRepository(t);
  const sourceConfig = await readFile(path.join(toolkitDirectory, "config.json"), "utf8");
  const existingPackage = '{"scripts":{"mermaid":"existing","visualizer":"custom viewer","system-dataflow-visualizer":"custom system viewer"}}\n';
  await writeFile(path.join(firstRepo, "package.json"), existingPackage);

  const firstInstall = install([firstRepo, "--output-dir", "architecture/plans"]);
  const secondInstall = install([secondRepo]);
  assert.equal(firstInstall.status, 0, firstInstall.stderr);
  assert.equal(secondInstall.status, 0, secondInstall.stderr);
  assert.deepEqual(
    JSON.parse(await readFile(path.join(firstRepo, "ai-coding-toolkit", "config.json"), "utf8")),
    { outputDirectory: "architecture/plans" }
  );
  assert.deepEqual(
    JSON.parse(await readFile(path.join(secondRepo, "ai-coding-toolkit", "config.json"), "utf8")),
    { outputDirectory: "docs/plans/features" }
  );
  assert.equal(await readFile(path.join(toolkitDirectory, "config.json"), "utf8"), sourceConfig);
  const installedPackage = JSON.parse(await readFile(path.join(firstRepo, "package.json"), "utf8"));
  assert.equal(installedPackage.scripts.mermaid, "existing");
  assert.equal(installedPackage.scripts.visualizer, "custom viewer");
  assert.equal(installedPackage.scripts["system-dataflow-visualizer"], "custom system viewer");
});

test("rejects missing targets and invalid arguments", async (t) => {
  const repoDirectory = await createRepository(t);
  for (const argumentsList of [
    [],
    [path.join(repoDirectory, "missing")],
    [repoDirectory, "--agent", "unknown"],
    [repoDirectory, "--agent", "codex,unknown"],
    [repoDirectory, "--output-dir"],
    [repoDirectory, "--output-dir", "../outside"],
    [repoDirectory, "--output-dir", repoDirectory],
    [repoDirectory, "--output-dir", "."],
    [repoDirectory, "--tool"],
    [repoDirectory, "--tool", "unknown"],
    [repoDirectory, "--unknown"],
  ]) {
    assert.notEqual(install(argumentsList).status, 0, JSON.stringify(argumentsList));
  }
  for (const toolName of ["refactor-design", "user-journey-dataflow"]) {
    const result = install([repoDirectory, "--tool", toolName]);
    assert.equal(result.status, 1);
    assert.equal(result.stderr.trim(), `Unsupported tool: ${toolName}`);
  }
  await assert.rejects(realpath(path.join(repoDirectory, ".agents")), { code: "ENOENT" });
  await assert.rejects(realpath(path.join(repoDirectory, ".claude")), { code: "ENOENT" });
  await assert.rejects(realpath(path.join(repoDirectory, "ai-coding-toolkit")), { code: "ENOENT" });
});

test("preserves conflicting skill paths and runtime links", async (t) => {
  const repoDirectory = await createRepository(t);
  const skillDirectory = path.join(repoDirectory, ".agents", "skills", "feature-design");
  await mkdir(skillDirectory, { recursive: true });
  await writeFile(path.join(skillDirectory, "SKILL.md"), "existing skill");
  const skillConflict = install([repoDirectory]);
  assert.notEqual(skillConflict.status, 0);
  assert.match(skillConflict.stderr, /Refusing to replace existing path/);
  assert.equal(await readFile(path.join(skillDirectory, "SKILL.md"), "utf8"), "existing skill");

  const otherRepo = await createRepository(t);
  await mkdir(path.join(otherRepo, "ai-coding-toolkit"));
  await symlink(repoDirectory, path.join(otherRepo, "ai-coding-toolkit", "feature-design"), "dir");
  const linkConflict = install([otherRepo]);
  assert.notEqual(linkConflict.status, 0);
  assert.match(linkConflict.stderr, /Refusing to replace existing link/);
  assert.equal(
    await realpath(path.join(otherRepo, "ai-coding-toolkit", "feature-design")),
    await realpath(repoDirectory)
  );
});

test("replaces earlier toolkit links with independent copies", async (t) => {
  const repoDirectory = await realpath(await createRepository(t));
  await mkdir(path.join(repoDirectory, "ai-coding-toolkit"));
  await mkdir(path.join(repoDirectory, ".agents", "skills"), { recursive: true });
  const directories = [
    ["feature-design", "ai-coding-toolkit/feature-design"],
    ["feature-design", ".agents/skills/feature-design"],
  ];
  for (const [sourcePath, destinationPath] of directories) {
    await symlink(
      path.relative(path.dirname(path.join(repoDirectory, destinationPath)), path.join(toolkitDirectory, sourcePath)),
      path.join(repoDirectory, destinationPath),
      "dir"
    );
  }
  const result = install([repoDirectory]);
  assert.equal(result.status, 0, result.stderr);
  for (const [sourcePath, destinationPath] of directories) {
    assert.equal((await lstat(path.join(repoDirectory, destinationPath))).isSymbolicLink(), false);
    assert.equal((await lstat(path.join(toolkitDirectory, sourcePath))).isDirectory(), true);
  }
});
