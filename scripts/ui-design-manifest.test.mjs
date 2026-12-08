import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";

import { parseDslDiff } from "../common/ui-spec/viewer/src/dsl-diff.ts";
import { findDefaultUiDesignManifest, uiDesignManifestPlugin } from "../common/ui-spec/viewer/ui-design-manifest-plugin.mjs";
import { VIEW_TABS, manifestFiles } from "../common/ui-spec/viewer/src/manifest.ts";

test("the UI design writer links all artifacts and the viewer opens available references", async (t) => {
  const repositoryDirectory = await mkdtemp(path.join(os.tmpdir(), "ui-design-manifest-"));
  t.after(() => rm(repositoryDirectory, { recursive: true, force: true }));
  const toolkitDirectory = path.join(repositoryDirectory, "ai-coding-toolkit");
  const featureDirectory = path.join(repositoryDirectory, "docs/plans/feature");
  await mkdir(toolkitDirectory);
  await mkdir(featureDirectory, { recursive: true });
  await writeFile(path.join(toolkitDirectory, "config.json"), '{"outputDirectory":"docs/plans"}\n');

  const oldUiDsl = path.join(featureDirectory, "feature.old.ui.dsl");
  const newUiDsl = path.join(featureDirectory, "feature.new.ui.dsl");
  const diffUiJson = path.join(featureDirectory, "feature.diff.ui.json");
  const diffUiDsl = path.join(featureDirectory, "feature.ui.diff");
  const dsl = await readFile(new URL("../common/ui-spec/ui-root.example.ui.dsl", import.meta.url), "utf8");
  const spec = await readFile(new URL("../common/ui-spec/ui-root.example.ui.json", import.meta.url), "utf8");
  await Promise.all([writeFile(oldUiDsl, dsl), writeFile(newUiDsl, dsl.replace("'none'", "'open_ai'")), writeFile(diffUiJson, spec)]);
  execFileSync(process.execPath, [new URL("../common/ui-spec/diff-ui-spec.mjs", import.meta.url).pathname, oldUiDsl, newUiDsl, diffUiDsl]);
  execFileSync(process.execPath, [new URL("../ui-design/generate/write-ui-design-manifest.mjs", import.meta.url).pathname, oldUiDsl]);

  const manifestPath = path.join(featureDirectory, "ui-design-manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const schema = JSON.parse(await readFile(new URL("../ui-design/generate/ui-design-manifest.schema.json", import.meta.url), "utf8"));
  const validate = new Ajv2020().compile(schema);
  assert.equal(validate(manifest), true, JSON.stringify(validate.errors));
  assert.deepEqual(manifest, { oldUiDsl, newUiDsl, diffUiJson, diffUiDsl });
  assert.deepEqual(manifestFiles(manifest).map(({ path }) => path), [oldUiDsl, newUiDsl, diffUiJson, diffUiDsl]);
  assert.deepEqual(manifestFiles({ oldUiDsl, newUiDsl, diffUiJson }).map(({ path }) => path), [oldUiDsl, newUiDsl, diffUiJson]);
  assert.deepEqual(VIEW_TABS.map(({ label, graph, text }) => [label, manifest[graph], manifest[text]]), [
    ["Old UI", oldUiDsl, oldUiDsl],
    ["New UI", newUiDsl, newUiDsl],
    ["Diff", diffUiJson, diffUiDsl],
  ]);
  assert.equal(await findDefaultUiDesignManifest(repositoryDirectory, toolkitDirectory), manifestPath);

  const handlers = new Map();
  const updates = [];
  const watched = [];
  let middleware;
  const server = {
    watcher: {
      add(file) { watched.push(file); },
      on(event, handler) { handlers.set(event, handler); },
    },
    ws: { send(event, payload) { updates.push({ event, payload }); } },
    middlewares: { use(handler) { middleware = handler; } },
  };
  const [defaultPlugin, referencesPlugin, watcherPlugin] = uiDesignManifestPlugin(repositoryDirectory, toolkitDirectory);
  await watcherPlugin.configureServer(server);
  defaultPlugin.configureServer(server);
  const defaultResponse = { setHeader() {}, end(body) { this.body = body; } };
  await middleware({ method: "GET", url: "/__ui-spec/default-manifest" }, defaultResponse, () => assert.fail("Default request was not handled"));
  assert.equal(JSON.parse(defaultResponse.body).filePath, manifestPath);

  referencesPlugin.configureServer(server);
  const requestReference = async (reference) => {
    const response = {
      statusCode: 200,
      setHeader() {},
      end(body) { this.body = body; },
    };
    await middleware({ method: "GET", url: `/__ui-spec/reference?path=${encodeURIComponent(reference)}` }, response, () => assert.fail("Reference request was not handled"));
    return response;
  };
  const converted = await requestReference(oldUiDsl);
  assert.equal(converted.statusCode, 200);
  assert.deepEqual(JSON.parse(JSON.parse(converted.body).contents), JSON.parse(spec));
  assert.equal(JSON.parse(converted.body).source, await readFile(oldUiDsl, "utf8"));
  const diff = await requestReference(diffUiJson);
  assert.equal(diff.statusCode, 200);
  assert.deepEqual(JSON.parse(JSON.parse(diff.body).contents), JSON.parse(spec));
  const patch = await requestReference(diffUiDsl);
  assert.equal(patch.statusCode, 200);
  assert.equal(JSON.parse(patch.body).contents, await readFile(diffUiDsl, "utf8"));
  assert.equal(JSON.parse(patch.body).source, undefined);
  const rows = parseDslDiff(JSON.parse(patch.body).contents);
  assert.deepEqual(rows.filter((row) => row.oldLine !== undefined).map((row) => row.text), dsl.trimEnd().split("\n"));
  assert.deepEqual(rows.filter((row) => row.newLine !== undefined).map((row) => row.text), dsl.replace("'none'", "'open_ai'").trimEnd().split("\n"));

  await rm(newUiDsl);
  const missing = await requestReference(newUiDsl);
  assert.equal(missing.statusCode, 404);

  const nextDirectory = path.join(repositoryDirectory, "docs/plans/next");
  await mkdir(nextDirectory);
  const nextManifest = path.join(nextDirectory, "ui-design-manifest.json");
  await writeFile(nextManifest, JSON.stringify(manifest));
  await utimes(manifestPath, new Date(1000), new Date(1000));
  await utimes(nextManifest, new Date(2000), new Date(2000));
  assert.equal(await findDefaultUiDesignManifest(repositoryDirectory, toolkitDirectory), nextManifest);

  const refreshedManifest = await requestReference(manifestPath);
  assert.equal(refreshedManifest.statusCode, 200);
  assert.deepEqual(JSON.parse(JSON.parse(refreshedManifest.body).contents), manifest);

  const externalDiff = path.join(repositoryDirectory, "external.ui.diff.json");
  assert.equal((await requestReference(externalDiff)).statusCode, 404);
  await writeFile(externalDiff, spec);
  assert.equal((await requestReference(externalDiff)).statusCode, 200);
  assert.ok(watched.includes(path.join(repositoryDirectory, "docs/plans")));
  assert.ok(watched.includes(externalDiff));
  handlers.get("change")(manifestPath);
  handlers.get("change")(oldUiDsl);
  handlers.get("unlink")(diffUiJson);
  handlers.get("change")(diffUiDsl);
  handlers.get("add")(externalDiff);
  handlers.get("change")(path.join(repositoryDirectory, "unrelated.ui.json"));
  assert.deepEqual(updates, [manifestPath, oldUiDsl, diffUiJson, diffUiDsl, externalDiff].map((file) => ({
    event: "ui-spec:file-change",
    payload: { paths: [file] },
  })));
});
