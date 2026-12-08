import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

import { defaultOutputFilePlugin } from "../../default-output-file-plugin.mjs";
import { parseSpec } from "../parser/parser.ts";

async function newestManifest(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }

  let newest;
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const entryPath = path.join(directory, entry.name);
    let candidate;
    if (entry.isDirectory()) {
      candidate = await newestManifest(entryPath);
    } else if (entry.name === "ui-design-manifest.json") {
      candidate = { path: entryPath, modifiedTime: (await stat(entryPath)).mtimeMs };
    }
    if (candidate !== undefined && (newest === undefined || candidate.modifiedTime > newest.modifiedTime)) newest = candidate;
  }
  return newest;
}

export async function findDefaultUiDesignManifest(repositoryDirectory, toolkitDirectory) {
  const config = JSON.parse(await readFile(path.join(toolkitDirectory, "config.json"), "utf8"));
  return (await newestManifest(path.resolve(repositoryDirectory, config.outputDirectory)))?.path;
}

function isUiDesignFile(filePath) {
  return path.basename(filePath) === "ui-design-manifest.json" || filePath.endsWith(".ui.dsl") ||
    filePath.endsWith(".ui.json") || filePath.endsWith(".ui.diff.json") || filePath.endsWith(".ui.diff");
}

function referencePlugin(repositoryDirectory, watchedReferences) {
  const watchedDirectories = new Set();
  const install = (server, watch) => {
    server.middlewares.use(async (request, response, next) => {
      const url = new URL(request.url ?? "", "http://localhost");
      if (request.method === "GET" && url.pathname === "/__ui-spec/reference") {
        const reference = url.searchParams.get("path");
        if (reference === null || !path.isAbsolute(reference) || !isUiDesignFile(reference)) {
          response.statusCode = 400;
          response.end("Invalid UI design reference");
        } else {
          const filePath = path.resolve(reference);
          if (watch) {
            if (!watchedReferences.has(filePath)) {
              watchedReferences.set(filePath, new Set([filePath]));
              server.watcher.add(filePath);
            }
            watchedReferences.get(filePath).add(reference);
          }
          try {
            const source = await readFile(filePath, "utf8");
            const fileName = path.relative(repositoryDirectory, filePath);
            // A DSL file is sent parsed for the graph and as its own text for the text view.
            const body = reference.endsWith(".ui.dsl") ? { fileName, contents: JSON.stringify(parseSpec(source)), source } : { fileName, contents: source };
            response.setHeader("Content-Type", "application/json");
            response.end(JSON.stringify(body));
          } catch (error) {
            if (watch && error.code === "ENOENT") {
              const directory = path.dirname(filePath);
              if (!watchedDirectories.has(directory)) {
                server.watcher.add(directory);
                watchedDirectories.add(directory);
              }
            }
            response.statusCode = error.code === "ENOENT" ? 404 : error instanceof SyntaxError ? 422 : 500;
            response.end(error instanceof Error ? error.message : String(error));
          }
        }
      } else {
        next();
      }
    });
  };
  return { name: "ui-design-references", configureServer: (server) => install(server, true), configurePreviewServer: (server) => install(server, false) };
}

export function uiDesignManifestPlugin(repositoryDirectory, toolkitDirectory) {
  const watchedReferences = new Map();
  return [
    defaultOutputFilePlugin("default-ui-design-manifest", "/__ui-spec/default-manifest", findDefaultUiDesignManifest, repositoryDirectory, toolkitDirectory, { includeFilePath: true }),
    referencePlugin(repositoryDirectory, watchedReferences),
    {
      name: "watch-ui-design-files",
      async configureServer(server) {
        let config;
        try {
          config = JSON.parse(await readFile(path.join(toolkitDirectory, "config.json"), "utf8"));
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
        const outputDirectory = config && path.resolve(repositoryDirectory, config.outputDirectory);
        if (outputDirectory !== undefined) server.watcher.add(outputDirectory);
        const sendChange = (filePath) => {
          const resolved = path.resolve(filePath);
          const references = watchedReferences.get(resolved);
          const relativePath = outputDirectory && path.relative(outputDirectory, resolved);
          const generatedFile = relativePath !== undefined && relativePath !== ".." &&
            !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath) && isUiDesignFile(resolved);
          if (generatedFile || references !== undefined) {
            server.ws.send("ui-spec:file-change", { paths: references === undefined ? [resolved] : [...references] });
          }
        };
        for (const event of ["add", "change", "unlink"]) server.watcher.on(event, sendChange);
      },
    },
  ];
}
