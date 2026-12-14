#!/usr/bin/env tsx
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const REGISTRY_DIR = join(ROOT, "registry");
const OUT_DIR = join(REGISTRY_DIR, "r");
const SRC_DIR = join(ROOT, "src");

const writeStdout = (message: string): void => {
  process.stdout.write(`${message}\n`);
};

type RegistryType =
  | "registry:component"
  | "registry:lib"
  | "registry:hook"
  | "registry:ui"
  | "registry:block";

interface RegistryFile {
  path: string;
  type: RegistryType;
  target?: string;
  content?: string;
}

interface RegistryDescriptor {
  $schema?: string;
  name: string;
  type: RegistryType;
  title?: string;
  description?: string;
  dependencies?: string[];
  devDependencies?: string[];
  registryDependencies?: string[];
  files: RegistryFile[];
  cssVars?: Record<string, Record<string, string>>;
}

interface Failure {
  file: string;
  message: string;
}

const failures: Failure[] = [];

const addFailure = (file: string, message: string): void => {
  failures.push({ file, message });
};

const readJson = async <T>(path: string): Promise<T> =>
  JSON.parse(await readFile(path, "utf-8")) as T;

const stripExtension = (value: string): string => value.replace(/\.(tsx|ts|jsx|js|css)$/, "");

const importSpecifiers = (content: string): string[] => {
  // Strip block + line comments before scanning for imports. Without this,
  // CSS `/* ... @import "loopzero-ui/fonts-cdn.css" ... */` narrative
  // comments are falsely treated as runtime imports.
  const stripped = content.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");

  const specs: string[] = [];
  const patterns = [/from\s+["']([^"']+)["']/g, /import\s+["']([^"']+)["']/g];

  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    match = pattern.exec(stripped);
    while (match !== null) {
      if (match[1]) specs.push(match[1]);
      match = pattern.exec(stripped);
    }
  }

  return specs;
};

const registryNameFromTarget = (specifier: string): string | undefined => {
  if (specifier.startsWith("@/components/ui/")) return specifier.replace("@/components/ui/", "");
  if (specifier.startsWith("@/components/blocks/"))
    return specifier.replace("@/components/blocks/", "");
  if (specifier === "@/lib/cn") return "cn";
  if (specifier === "@/lib/types") return "types";
  if (specifier === "@/types/chat") return "chat-types";
  if (specifier === "@/types/rule") return "rule-types";
  if (specifier === "@/types/mode") return "mode-types";
  if (specifier === "@/types/agent") return "agent-types";
  if (specifier === "@/types/permission") return "permission-types";
  if (specifier === "@/types/task") return "task-types";
  return undefined;
};

type RegistryIndex = {
  metadata?: { requires?: { tsconfigPathAlias?: Record<string, string[]> } };
  items: Array<{ name: string; type: RegistryType; title: string; description: string }>;
};

const BUILTIN_RUNTIMES = new Set(["react", "react-dom", "react/jsx-runtime"]);

async function readDescriptors(): Promise<Map<string, RegistryDescriptor>> {
  const descriptorFiles = (await readdir(REGISTRY_DIR))
    .filter(
      (file) =>
        file.endsWith(".json") && file !== "index.json" && file !== "component-classification.json",
    )
    .sort();
  const descriptors = new Map<string, RegistryDescriptor>();
  for (const descriptorFile of descriptorFiles) {
    const descriptor = await readJson<RegistryDescriptor>(join(REGISTRY_DIR, descriptorFile));
    descriptors.set(descriptor.name, descriptor);
    checkDescriptor(descriptorFile, descriptor);
  }
  return descriptors;
}

function checkDescriptor(descriptorFile: string, descriptor: RegistryDescriptor): void {
  if (!descriptor.$schema?.includes("registry-item.json")) {
    addFailure(descriptorFile, "must declare the shadcn registry item schema");
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(descriptor.name)) {
    addFailure(descriptorFile, `invalid registry item name "${descriptor.name}"`);
  }
  if (!descriptor.title || !descriptor.description) {
    addFailure(descriptorFile, "must include title and description");
  }
  if (!Array.isArray(descriptor.files) || descriptor.files.length === 0) {
    addFailure(descriptorFile, "must include at least one file");
  }
  for (const file of descriptor.files ?? []) {
    if (!existsSync(join(SRC_DIR, file.path))) {
      addFailure(descriptorFile, `references missing source file src/${file.path}`);
    }
    if (!file.target) {
      addFailure(descriptorFile, `file ${file.path} must declare target`);
    }
  }
}

function checkIndex(index: RegistryIndex, descriptors: Map<string, RegistryDescriptor>): void {
  const indexNames = new Set(index.items.map((item) => item.name));
  for (const name of descriptors.keys()) {
    if (!indexNames.has(name)) addFailure("index.json", `missing descriptor item "${name}"`);
  }
  for (const name of indexNames) {
    if (!descriptors.has(name)) addFailure("index.json", `references missing descriptor "${name}"`);
  }

  // T2.3: gate the `@/` alias precondition. Items inline source that imports
  // from `@/`; consumers must have that alias mapped in tsconfig. The index
  // must declare the requirement so downstream tooling can surface it.
  const declaredAlias = index.metadata?.requires?.tsconfigPathAlias?.["@/*"];
  if (!declaredAlias || declaredAlias.length === 0) {
    addFailure(
      "index.json",
      'metadata.requires.tsconfigPathAlias["@/*"] is required; consumers need the "@/" path alias mapped to ./src for shadcn-style copy-paste to resolve "@/lib/cn", "@/components/ui/...", etc.',
    );
  }
}

/**
 * Maps a local import specifier to the registry item that ships it, or undefined for a specifier
 * that names no item.
 *
 * A reverse map from shipped file target to owning item resolves imports like
 * `@/components/ui/toaster` to the item that ships that file (toast.json, whose files[] includes
 * the target `components/ui/toaster.tsx`). Without it, multi-file items (toast ships toast and
 * toaster) cause spurious "missing dependency" failures on consumers that import the second file.
 */
function dependencyResolver(
  descriptors: Map<string, RegistryDescriptor>,
): (specifier: string) => string | undefined {
  const targetToItemName = new Map<string, string>();
  for (const [name, descriptor] of descriptors) {
    for (const file of descriptor.files ?? []) {
      if (!file.target) continue;
      // Multiple items shouldn't ship the same target; if they do, the last writer wins.
      targetToItemName.set(stripExtension(`@/${file.target}`), name);
    }
  }
  return (specifier) => {
    const stripped = stripExtension(specifier);
    const direct = registryNameFromTarget(stripped);
    if (!direct) return undefined;
    // `direct` may not be an item itself (e.g. `toaster`): try the reverse-target map, and fall
    // back to `direct` so the missing-dependency failure still names it.
    if (descriptors.has(direct)) return direct;
    return targetToItemName.get(stripped) ?? direct;
  };
}

/** The package an external import specifier names: `@scope/pkg` or `pkg`, without the subpath. */
const packageName = (specifier: string): string | undefined =>
  specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0];

const isLocalSpecifier = (specifier: string): boolean =>
  specifier.startsWith("@/") || specifier.startsWith(".") || specifier.startsWith("/");

interface ItemContext {
  name: string;
  registryDependencies: Set<string>;
  resolveDependency: (specifier: string) => string | undefined;
  usedPackages: Set<string>;
}

function checkImport(item: ItemContext, specifier: string): void {
  const builtFile = `registry/r/${item.name}.json`;
  if (specifier.startsWith("..")) {
    addFailure(builtFile, `contains consumer-unsafe relative import "${specifier}"`);
    return;
  }
  if (specifier.endsWith(".js")) {
    addFailure(builtFile, `contains source ESM extension import "${specifier}"`);
  }
  if (isLocalSpecifier(specifier)) {
    const dependency = item.resolveDependency(specifier);
    if (dependency && dependency !== item.name && !item.registryDependencies.has(dependency)) {
      addFailure(
        `${item.name}.json`,
        `imports ${specifier} but registryDependencies is missing "${dependency}"`,
      );
    }
    return;
  }
  const pkg = packageName(specifier);
  if (pkg && !BUILTIN_RUNTIMES.has(pkg)) item.usedPackages.add(pkg);
}

function checkBuiltImports(
  descriptor: RegistryDescriptor,
  built: RegistryDescriptor,
  resolveDependency: (specifier: string) => string | undefined,
): void {
  const item: ItemContext = {
    name: descriptor.name,
    registryDependencies: new Set(descriptor.registryDependencies ?? []),
    resolveDependency,
    usedPackages: new Set(),
  };
  for (const file of built.files) {
    if (!file.content) {
      addFailure(`registry/r/${item.name}.json`, `file ${file.path} is missing inlined content`);
      continue;
    }
    for (const specifier of importSpecifiers(file.content)) checkImport(item, specifier);
  }
  const declaredPackages = new Set(descriptor.dependencies ?? []);
  for (const pkg of item.usedPackages) {
    if (!declaredPackages.has(pkg)) {
      addFailure(`${item.name}.json`, `imports "${pkg}" but dependencies array is missing it`);
    }
  }
}

function checkKnownDependencies(
  descriptor: RegistryDescriptor,
  descriptors: Map<string, RegistryDescriptor>,
): void {
  for (const dependency of descriptor.registryDependencies ?? []) {
    if (!descriptors.has(dependency) && !dependency.startsWith("http")) {
      addFailure(`${descriptor.name}.json`, `unknown registryDependency "${dependency}"`);
    }
  }
}

/**
 * Drift guard (M-D): every `@/lib/<x>` or `@/components/<layer>/<x>` import in a built item must be
 * declared in registryDependencies, or `shadcn add` ships a consumer an unresolvable import. Added
 * after a skeleton bug slipped past.
 */
function checkLayerImports(descriptor: RegistryDescriptor, built: RegistryDescriptor): void {
  const declared = new Set(
    (descriptor.registryDependencies ?? []).map(
      (d) =>
        d
          .split("/")
          .pop()
          ?.replace(/\.json$/, "") ?? d,
    ),
  );
  for (const file of built.files ?? []) {
    if (!file.content) continue;
    for (const spec of importSpecifiers(file.content)) {
      const m = spec.match(/^@\/(?:lib|components\/(?:primitives|composites))\/([a-z0-9-]+)/);
      if (m?.[1] && m[1] !== descriptor.name && !declared.has(m[1])) {
        addFailure(
          `${descriptor.name}.json`,
          `imports "@/.../${m[1]}" but registryDependencies is missing "${m[1]}"`,
        );
      }
    }
  }
}

/** The generated item for each descriptor; a missing one is reported and left out. */
async function readBuiltItems(
  descriptors: Map<string, RegistryDescriptor>,
): Promise<Map<string, RegistryDescriptor>> {
  const builtItems = new Map<string, RegistryDescriptor>();
  for (const name of descriptors.keys()) {
    const builtPath = join(OUT_DIR, `${name}.json`);
    if (!existsSync(builtPath)) {
      addFailure(`${name}.json`, `missing generated registry/r/${name}.json`);
      continue;
    }
    builtItems.set(name, await readJson<RegistryDescriptor>(builtPath));
  }
  return builtItems;
}

async function main(): Promise<void> {
  const descriptors = await readDescriptors();
  checkIndex(await readJson<RegistryIndex>(join(REGISTRY_DIR, "index.json")), descriptors);

  const builtItems = await readBuiltItems(descriptors);
  const resolveDependency = dependencyResolver(descriptors);
  for (const [name, built] of builtItems) {
    checkBuiltImports(descriptors.get(name) as RegistryDescriptor, built, resolveDependency);
  }
  for (const descriptor of descriptors.values()) checkKnownDependencies(descriptor, descriptors);
  for (const [name, built] of builtItems) {
    checkLayerImports(descriptors.get(name) as RegistryDescriptor, built);
  }

  if (failures.length > 0) {
    console.error("Registry validation failed:");
    for (const failure of failures) {
      console.error(`- ${failure.file}: ${failure.message}`);
    }
    process.exit(1);
  }

  writeStdout(`Registry validation passed for ${descriptors.size} item(s).`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
