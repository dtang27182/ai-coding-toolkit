import { spawnSync } from "node:child_process";
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { defineConfig } from "vite";

import { defaultOutputFilePlugin } from "../../common/default-output-file-plugin.mjs";

const visualizerDirectory = path.dirname(fileURLToPath(import.meta.url));
const toolkitDirectory = path.resolve(visualizerDirectory, "../..");
const repositoryDirectory = process.cwd();

async function newestRichDiff(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") {
      return undefined;
    } else {
      throw error;
    }
  }

  let newest;
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const entryPath = path.join(directory, entry.name);
    let candidate;
    if (entry.isDirectory()) {
      candidate = await newestRichDiff(entryPath);
    } else if (entry.name.endsWith(".rich-diff.json")) {
      candidate = { path: entryPath, modifiedTime: (await stat(entryPath)).mtimeMs };
    }
    if (candidate !== undefined && (newest === undefined || candidate.modifiedTime > newest.modifiedTime)) {
      newest = candidate;
    }
  }
  return newest;
}

async function findDefaultRichDiff(repository, toolkit) {
  const config = JSON.parse(await readFile(path.join(toolkit, "config.json"), "utf8"));
  return (await newestRichDiff(path.resolve(repository, config.outputDirectory)))?.path;
}

function gitRoot(directory) {
  const result = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: directory, encoding: "utf8" });
  return result.status === 0 ? result.stdout.replace(/\r?\n$/, "") : undefined;
}

function richDiffReferencesPlugin() {
  return {
    name: "rich-diff-references",
    configureServer(server) {
      const repositoryRoot = gitRoot(repositoryDirectory);
      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url ?? "", "http://localhost");
        if (request.method === "GET" && url.pathname === "/__rich-diff/reference") {
          const reference = url.searchParams.get("path");
          if (
            reference === null ||
            !path.isAbsolute(reference) ||
            !(reference.endsWith(".enriched-patch.json") || reference.endsWith(".impl-dataflow.json"))
          ) {
            response.statusCode = 400;
            response.end("Invalid rich-diff reference");
          } else {
            try {
              const contents = await readFile(reference, "utf8");
              if (
                repositoryRoot !== undefined &&
                reference.endsWith(".enriched-patch.json") &&
                gitRoot(path.dirname(await realpath(reference))) === repositoryRoot
              ) {
                response.setHeader("X-Repository-Url", pathToFileURL(path.join(repositoryRoot, path.sep)).href);
              }
              response.setHeader("Content-Type", "application/json");
              response.end(contents);
            } catch (error) {
              response.statusCode = error.code === "ENOENT" ? 404 : 500;
              response.end(error instanceof Error ? error.message : String(error));
            }
          }
        } else {
          next();
        }
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [
    defaultOutputFilePlugin(
      "default-rich-diff",
      "/__rich-diff/default",
      findDefaultRichDiff,
      repositoryDirectory,
      toolkitDirectory,
    ),
    richDiffReferencesPlugin(),
  ],
  build: {
    rollupOptions: {
      input: {
        index: path.join(visualizerDirectory, "index.html"),
        implementation: path.join(visualizerDirectory, "implementation.html"),
      },
    },
  },
});
