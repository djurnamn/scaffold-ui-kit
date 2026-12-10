// A kit delivered in several stylings previews every one of them, the reader
// choosing among them (fixtures/stylings-kit, run from a temporary copy): the
// context names the stylings and reads each other one's on demand;
// generation writes the styling the preview opens on where a kit with one
// styling has its files and each other one's under `stylings/<name>/`, with
// one manifest listing every styling's components and what each leaves out;
// the Vite configuration serves each pane its styling's registries and
// themes; the development server prints html and writes the scratch story
// per styling; and the check covers each styling. A kit with one styling
// gets none of it.

import { EventEmitter } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createLogger, createServer } from "vite";
import type { Alias, Connect, Plugin, ViteDevServer } from "vite";
import { buildPreview } from "../src/build";
import { checkPreview } from "../src/check";
import {
  loadPreviewContext,
  otherStylingContexts,
  stylingContext,
  stylingDirectory,
  type PreviewContext,
} from "../src/context";
import { createStaticHtmlSourceLoader } from "../src/controller";
import type { Manifest } from "../src/emit/manifest";
import { writeScratchStubs } from "../src/emit/scratch";
import { excludedLine, generatePreview } from "../src/generate";
import { loadKit } from "../src/load";
import { componentFrameUrl, standaloneFrameUrl } from "../src/protocol";
import {
  applicationRoot,
  buildViteConfiguration,
  configurationModuleSource,
  htmlSourcePlugin,
  scratchRegenerationPlugin,
  stylingModuleSource,
} from "../src/vite-configuration";

const here = dirname(fileURLToPath(import.meta.url));
const stylingsFixture = resolve(here, "fixtures/stylings-kit");
const singleFixture = resolve(here, "fixtures/generate-kit");
const temporaryRoots: string[] = [];

/** A fresh copy of a fixture kit. */
function copyFixture(fixture: string): string {
  const kitRoot = mkdtempSync(join(tmpdir(), "preview-styling-switch-"));
  temporaryRoots.push(kitRoot);
  cpSync(fixture, kitRoot, { recursive: true });
  return kitRoot;
}

const LEFT_OUT = {
  Menu: "the 'utility' styling leaves out Menu, as stylings.utility.exclude says",
  MenuItem:
    "the 'utility' styling leaves out MenuItem, as stylings.utility.exclude says",
};

beforeAll(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterAll(() => {
  vi.restoreAllMocks();
  for (const root of temporaryRoots)
    rmSync(root, { recursive: true, force: true });
});

/** A plugin's `resolveId` and `load`, as Vite calls them. */
type ModulePlugin = Plugin & {
  resolveId(id: string): string | undefined;
  load(id: string): string | undefined;
};

/** The plugin of a Vite configuration by its name, if the kit takes it. */
function pluginNamed(
  context: PreviewContext,
  name: string,
): ModulePlugin | undefined {
  return (buildViteConfiguration(context).plugins as Plugin[]).find(
    (plugin) => plugin?.name === name,
  ) as ModulePlugin | undefined;
}

/** Posts a body to the middleware a development server plugin mounts. */
async function post(
  plugin: Plugin,
  body: unknown,
): Promise<{ status: number; text: string }> {
  const mounted: Connect.NextHandleFunction[] = [];
  const server = {
    middlewares: {
      use: (_path: string, handler: Connect.NextHandleFunction) =>
        mounted.push(handler),
    },
    moduleGraph: {
      getModulesByFile: () => undefined,
      invalidateModule: () => undefined,
    },
    config: { logger: { error: () => undefined } },
  } as unknown as ViteDevServer;
  (plugin.configureServer as (server: ViteDevServer) => void)(server);
  const request = Object.assign(new EventEmitter(), { method: "POST" });
  return new Promise((settle) => {
    const response = {
      statusCode: 0,
      setHeader: () => undefined,
      end(text: string) {
        settle({ status: this.statusCode, text });
      },
    };
    mounted[0](
      request as unknown as Connect.IncomingMessage,
      response as never,
      () => undefined,
    );
    request.emit("data", JSON.stringify(body));
    request.emit("end");
  });
}

describe("the context of a kit delivered in several stylings", () => {
  it("names every styling in the kit's order and the default one, and opens on the default or the one named", () => {
    const kitRoot = copyFixture(stylingsFixture);
    const context = loadPreviewContext(kitRoot);
    expect(context.stylings).toEqual({
      names: ["utility", "semantic"],
      default: "semantic",
    });
    expect(context.stylingName).toBe("semantic");
    const utility = loadPreviewContext(kitRoot, { styling: "utility" });
    expect(utility.stylingName).toBe("utility");
    expect(utility.stylings).toEqual(context.stylings);
  });

  it("reads each other styling's context once, with that styling's modules, themes and exclusions", () => {
    const context = loadPreviewContext(copyFixture(stylingsFixture));
    const others = otherStylingContexts(context);
    expect(others.map((other) => other.stylingName)).toEqual(["utility"]);
    expect(otherStylingContexts(context)).toBe(others);
    const [utility] = others;
    expect(utility.sources[0].moduleBase).toBe("stylings-kit/utility");
    expect(utility.excludedComponents).toEqual(["Menu"]);
    expect(utility.configuration.themes).toEqual([
      { id: "plain", label: "Plain", css: "themes/utility.css" },
    ]);
    expect(utility.styling.extensions).toEqual(["tailwind"]);
    expect(stylingContext(context, undefined)).toBe(context);
    expect(stylingContext(context, "semantic")).toBe(context);
    expect(stylingContext(context, "utility")).toBe(utility);
    expect(stylingContext(context, "flat")).toBeUndefined();
  });

  it("keeps the styling it opens on where a kit with one styling has its files, and each other one under its name", () => {
    const context = loadPreviewContext(copyFixture(stylingsFixture));
    expect(stylingDirectory(context)).toBe("");
    expect(stylingDirectory(context, "semantic")).toBe("");
    expect(stylingDirectory(context, "utility")).toBe("stylings/utility/");
    const utility = loadPreviewContext(context.kitRoot, { styling: "utility" });
    expect(stylingDirectory(utility, "utility")).toBe("");
    expect(stylingDirectory(utility, "semantic")).toBe("stylings/semantic/");
  });

  it("has no stylings to offer for a kit with one styling, or with one entry under stylings", () => {
    const single = loadPreviewContext(copyFixture(singleFixture));
    expect(single.stylings).toBeUndefined();
    expect(single.stylingName).toBeUndefined();
    expect(otherStylingContexts(single)).toEqual([]);

    const kitRoot = copyFixture(stylingsFixture);
    const configurationPath = join(kitRoot, "scaffold-ui-kit.json");
    const configuration = JSON.parse(readFileSync(configurationPath, "utf8"));
    delete configuration.stylings.utility;
    writeFileSync(configurationPath, JSON.stringify(configuration));
    const one = loadPreviewContext(kitRoot);
    expect(one.stylingName).toBe("semantic");
    expect(one.stylings).toBeUndefined();
    expect(otherStylingContexts(one)).toEqual([]);
  });

  it("lists what the styling shown leaves out only when asked to", async () => {
    const context = loadPreviewContext(copyFixture(stylingsFixture), {
      styling: "utility",
    });
    const names = async (listExcluded: boolean) =>
      (await loadKit(context, { listExcluded })).components.map(
        ({ component }) => component.name,
      );
    expect(await names(false)).toEqual(["Badge"]);
    expect(await names(true)).toEqual(["Badge", "Menu", "MenuItem"]);
    expect([
      ...(await loadKit(context, { listExcluded: true })).excluded,
    ]).toEqual(["Menu", "MenuItem"]);
  });
});

describe("generating a kit delivered in several stylings", () => {
  let context: PreviewContext;
  let manifest: Manifest;
  const generated = (path: string): string => join(context.generatedRoot, path);
  const read = (path: string): string => readFileSync(generated(path), "utf8");

  beforeAll(async () => {
    context = loadPreviewContext(copyFixture(stylingsFixture));
    await generatePreview(context, { htmlSources: true });
    manifest = JSON.parse(read("manifest.json")) as Manifest;
  });

  it("writes the styling it opens on at the root and each other one's registries, module data and scratch stubs under its name", () => {
    expect(read("react/registry.tsx")).toContain(
      "from 'stylings-kit/semantic/react'",
    );
    expect(read("react/registry.tsx")).toContain('"components-menu"');
    const utility = read("stylings/utility/react/registry.tsx");
    expect(utility).toContain("from 'stylings-kit/utility/react'");
    expect(utility).toContain('"components-badge"');
    expect(utility).not.toContain('"components-menu"');
    for (const path of [
      "vue/registry.ts",
      "svelte/registry.ts",
      "svelte/Badge.render.svelte",
      "scratch/react.tsx",
      "modules.json",
    ]) {
      expect(existsSync(generated(`stylings/utility/${path}`)), path).toBe(
        true,
      );
    }
    expect(
      existsSync(generated("stylings/utility/svelte/Menu.render.svelte")),
    ).toBe(false);
    expect(
      JSON.parse(read("stylings/utility/modules.json")).defaultModule,
    ).toBe("stylings-kit/utility");
    // One manifest, the shown styling's.
    expect(existsSync(generated("stylings/utility/manifest.json"))).toBe(false);
  });

  it("serves each styling's themes and printed html from its own directory", () => {
    expect(read("public/themes/plain/theme.css")).toContain("semantic");
    expect(read("public/stylings/utility/themes/plain/theme.css")).toContain(
      "utility",
    );
    const semantic = JSON.parse(
      read("public/html-source/components-badge.json"),
    ) as Record<string, { markup: string }>;
    expect(semantic[""].markup).toContain('class="badge"');
    const utility = JSON.parse(
      read("public/stylings/utility/html-source/components-badge.json"),
    ) as Record<string, { markup: string }>;
    expect(utility[""].markup).toContain('class="p-4"');
    expect(
      existsSync(generated("public/html-source/components-menu.json")),
    ).toBe(true);
    expect(
      existsSync(
        generated("public/stylings/utility/html-source/components-menu.json"),
      ),
    ).toBe(false);
  });

  it("lists every styling's components in the manifest, with what each styling leaves out and where its modules differ", () => {
    expect(manifest.components.map((component) => component.name)).toEqual([
      "Badge",
      "Menu",
      "MenuItem",
    ]);
    expect(manifest.stylings).toEqual({
      names: ["utility", "semantic"],
      default: "semantic",
      shown: "semantic",
      excluded: { utility: LEFT_OUT },
      modules: {
        utility: Object.fromEntries(
          ["Badge", "Menu", "MenuItem"].map((name) => [
            name,
            {
              react: "stylings-kit/utility/react",
              vue: "stylings-kit/utility/vue",
              svelte: "stylings-kit/utility/svelte",
            },
          ]),
        ),
      },
      themes: {
        semantic: [{ id: "plain", label: "Plain" }],
        utility: [{ id: "plain", label: "Plain" }],
      },
    });
    expect(manifest.imports?.Badge.modules.react).toBe(
      "stylings-kit/semantic/react",
    );
    expect(excludedLine("utility", "Menu")).toBe(LEFT_OUT.Menu);
  });

  it("lists a component the styling it opens on leaves out, built for the other styling alone", async () => {
    const utility = loadPreviewContext(copyFixture(stylingsFixture), {
      styling: "utility",
    });
    await generatePreview(utility);
    const own = (path: string) =>
      readFileSync(join(utility.generatedRoot, path), "utf8");
    const opened = JSON.parse(own("manifest.json")) as Manifest;
    expect(opened.stylings?.shown).toBe("utility");
    expect(opened.components.map((component) => component.name)).toEqual([
      "Badge",
      "Menu",
      "MenuItem",
    ]);
    expect(opened.stylings?.excluded).toEqual({ utility: LEFT_OUT });
    expect(own("react/registry.tsx")).not.toContain('"components-menu"');
    expect(own("stylings/semantic/react/registry.tsx")).toContain(
      '"components-menu"',
    );
  });

  it("keeps the id of the styling option free of the kit's own options", async () => {
    const kitRoot = copyFixture(stylingsFixture);
    const configurationPath = join(kitRoot, "scaffold-ui-kit.json");
    const configuration = JSON.parse(readFileSync(configurationPath, "utf8"));
    configuration.preview.options = [
      {
        id: "styling",
        label: "styling",
        default: false,
        scope: "global",
        apply: { type: "class", className: "styled" },
      },
    ];
    writeFileSync(configurationPath, JSON.stringify(configuration));
    await expect(generatePreview(loadPreviewContext(kitRoot))).rejects.toThrow(
      "names a preview option 'styling', the id of the option the preview adds for a kit delivered in several stylings",
    );
  });

  it("reports the reserved option id from the check too, in the same words", async () => {
    const kitRoot = copyFixture(stylingsFixture);
    const configurationPath = join(kitRoot, "scaffold-ui-kit.json");
    const configuration = JSON.parse(readFileSync(configurationPath, "utf8"));
    configuration.preview.options = [
      {
        id: "styling",
        label: "styling",
        default: false,
        scope: "global",
        apply: { type: "class", className: "styled" },
      },
    ];
    writeFileSync(configurationPath, JSON.stringify(configuration));
    const { errors } = await checkPreview(kitRoot);
    const reported = errors.filter((line) =>
      line.includes("names a preview option 'styling'"),
    );
    expect(reported).toHaveLength(1);
    await expect(generatePreview(loadPreviewContext(kitRoot))).rejects.toThrow(
      reported[0],
    );
  });

  it("generates the other stylings when one fails alone, its stories saying why, and keeps what a tree held", async () => {
    const kitRoot = copyFixture(stylingsFixture);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const good = await generatePreview(loadPreviewContext(kitRoot));
    expect(good.failures).toBeUndefined();
    const generatedRoot = join(kitRoot, ".preview-generated");
    const utilityTheme = join(
      generatedRoot,
      "public/stylings/utility/themes/plain/theme.css",
    );
    expect(existsSync(utilityTheme)).toBe(true);

    // The utility styling's theme goes missing: a regeneration keeps its
    // last tree, and the semantic styling is generated as before.
    rmSync(join(kitRoot, "themes/utility.css"));
    const line = `the 'utility' styling could not be generated: theme 'plain' stylesheet not found: ${join(kitRoot, "themes/utility.css")}`;
    const kept = await generatePreview(loadPreviewContext(kitRoot), {
      clean: false,
    });
    expect(kept.failures).toEqual({ utility: line });
    expect(errors).toHaveBeenCalledWith(`[preview:generate] ${line}`);
    expect(existsSync(utilityTheme)).toBe(true);
    const manifestOf = () =>
      JSON.parse(
        readFileSync(join(generatedRoot, "manifest.json"), "utf8"),
      ) as Manifest;
    expect(manifestOf().stylings?.failed).toEqual({ utility: line });

    // From an empty tree the same failure still leaves every styling's
    // registries in place, so each pane loads.
    const fresh = await generatePreview(loadPreviewContext(kitRoot));
    expect(fresh.failures).toEqual({ utility: line });
    for (const path of [
      "react/registry.tsx",
      "public/themes/plain/theme.css",
      "stylings/utility/react/registry.tsx",
      "stylings/utility/scratch/react.tsx",
    ])
      expect(existsSync(join(generatedRoot, path)), path).toBe(true);
    expect(existsSync(utilityTheme)).toBe(false);

    // The styling the preview opens on can be the one that fails.
    const opened = await generatePreview(
      loadPreviewContext(kitRoot, { styling: "utility" }),
    );
    expect(opened.failures).toEqual({ utility: line });
    expect(manifestOf().stylings).toMatchObject({
      shown: "utility",
      failed: { utility: line },
    });
    expect(
      existsSync(join(generatedRoot, "stylings/semantic/react/registry.tsx")),
    ).toBe(true);

    // The static build does not ship a styling that could not be generated.
    const built = await buildPreview(kitRoot, async () => {
      throw new Error("not reached");
    });
    expect(built.built).toBe(false);
    expect(built.errors).toContain(line);
    errors.mockRestore();
  });

  it("reports a styling not shown whose themes hold a null entry as that styling's failure, rather than stopping on it", async () => {
    const kitRoot = copyFixture(stylingsFixture);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const configurationPath = join(kitRoot, "scaffold-ui-kit.json");
    const configuration = JSON.parse(readFileSync(configurationPath, "utf8"));
    configuration.stylings.utility.preview.themes = [null];
    writeFileSync(configurationPath, JSON.stringify(configuration));
    const context = loadPreviewContext(kitRoot);
    expect(context.stylingName).toBe("semantic");
    const result = await generatePreview(context);
    expect(Object.keys(result.failures ?? {})).toEqual(["utility"]);
    expect(result.failures!.utility).toContain(
      "preview.themes[0] must be an object of id, label, css and assets",
    );
    const manifest = JSON.parse(
      readFileSync(join(kitRoot, ".preview-generated/manifest.json"), "utf8"),
    ) as Manifest;
    expect(manifest.stylings?.themes).toEqual({
      semantic: [{ id: "plain", label: "Plain" }],
      utility: [],
    });
    // A pane of that styling loads no theme in place of the null entry.
    const source = configurationModuleSource(context);
    const read = (search: string) =>
      new Function(
        "globalThis",
        `${source.replace(/export const /g, "const ")}\nreturn themes;`,
      )({ location: { search } }) as unknown;
    expect(read("?styling=utility")).toEqual([]);
    errors.mockRestore();
  });

  it("notes a stylesheet beside a template that one styling's naming does not take against that styling", async () => {
    const kitRoot = copyFixture(stylingsFixture);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    // The utility styling names no node: a rule of the root's own class
    // goes to the root there, and one needing that class elsewhere cannot.
    writeFileSync(
      join(kitRoot, "src/components/badge.styles.css"),
      ":root:has(.badge) { margin: 0; }\n",
    );
    const { failures } = await generatePreview(loadPreviewContext(kitRoot));
    expect(Object.keys(failures ?? {})).toEqual(["utility"]);
    expect(failures?.utility).toMatch(
      /^the 'utility' styling could not be generated: /,
    );
    // What every styling shares still stops the generation, the tree kept.
    writeFileSync(
      join(kitRoot, "src/components/broken.ts"),
      "export default {",
    );
    await expect(
      generatePreview(loadPreviewContext(kitRoot)),
    ).rejects.toThrow();
    expect(
      existsSync(join(kitRoot, ".preview-generated/react/registry.tsx")),
    ).toBe(true);
    errors.mockRestore();
  });

  it("writes a kit with one styling as before: no stylings in its manifest and no directory for them", async () => {
    const single = loadPreviewContext(copyFixture(singleFixture));
    await generatePreview(single, { htmlSources: true });
    const own = JSON.parse(
      readFileSync(join(single.generatedRoot, "manifest.json"), "utf8"),
    ) as Manifest;
    expect(own.stylings).toBeUndefined();
    expect(existsSync(join(single.generatedRoot, "stylings"))).toBe(false);
    expect(existsSync(join(single.generatedRoot, "public/stylings"))).toBe(
      false,
    );
  });
});

describe("the Vite configuration of a kit delivered in several stylings", () => {
  let context: PreviewContext;
  let single: PreviewContext;

  beforeAll(() => {
    context = loadPreviewContext(copyFixture(stylingsFixture));
    single = loadPreviewContext(copyFixture(singleFixture));
  });

  it("loads a pane's registries through a module that imports the styling its address names, on demand", () => {
    const plugin = pluginNamed(context, "preview-styling-modules")!;
    const alias = (
      buildViteConfiguration(context).resolve!.alias as Alias[]
    )[0];
    expect(
      "@preview-generated/react/registry".replace(
        alias.find,
        alias.replacement,
      ),
    ).toBe("@preview-styling/react/registry");
    expect(
      "@preview-generated/scratch/registry".replace(
        alias.find,
        alias.replacement,
      ),
    ).toBe("@preview-styling/scratch/registry");
    // The manifest and every other generated file load as they are.
    expect(
      (alias.find as RegExp).test("@preview-generated/manifest.json"),
    ).toBe(false);
    const id = plugin.resolveId("@preview-styling/react/registry")!;
    expect(plugin.resolveId("@preview-styling/other")).toBeUndefined();
    const source = plugin.load(id)!;
    expect(source).toBe(stylingModuleSource(context, "react/registry"));
    expect(source).toContain(
      `"semantic": () => import(${JSON.stringify(join(context.generatedRoot, "react/registry.tsx"))})`,
    );
    expect(source).toContain(
      `"utility": () => import(${JSON.stringify(join(context.generatedRoot, "stylings/utility/react/registry.tsx"))})`,
    );
    // An address that names none loads the styling the preview opens on.
    expect(source).toContain(
      `named === '' ? loaders["semantic"] : loaders[named]`,
    );
    // One that names a styling the kit lacks fails, saying which it has.
    const guard = source.slice(
      source.indexOf("if (named"),
      source.indexOf("const loaded"),
    );
    const flags: Record<string, unknown> = {};
    const load = (named: string) =>
      new Function("globalThis", "named", guard)(flags, named) as unknown;
    expect(() => load("")).not.toThrow();
    expect(() => load("utility")).not.toThrow();
    expect(() => load("utilty")).toThrow(
      "The preview has no styling 'utilty'. The kit's stylings: utility, semantic.",
    );
    expect(flags.__previewStylingError).toBe(
      "The preview has no styling 'utilty'. The kit's stylings: utility, semantic.",
    );
    expect(source).toContain("preview/unavailable-note.ts");
    for (const name of [
      "registry",
      "declaredAttributes",
      "reactAttributeNames",
    ])
      expect(source).toContain(`export const ${name} = loaded.${name};`);
    // The scratch story is each styling's own, and says nothing itself.
    const scratch = stylingModuleSource(context, "scratch/vue");
    expect(scratch).toContain(
      JSON.stringify(
        join(context.generatedRoot, "stylings/utility/scratch/vue.ts"),
      ),
    );
    expect(scratch).not.toContain("unavailable-note");
  });

  it("compiles every styling's registries as the server starts, so no styling's dependencies are found after the rest are optimized", () => {
    const { server } = buildViteConfiguration(context);
    const files = server!.warmup!.clientFiles!;
    for (const directory of ["", "stylings/utility/"]) {
      for (const file of [
        "react/registry.tsx",
        "vue/registry.ts",
        "svelte/registry.ts",
        "scratch/react.tsx",
      ]) {
        expect(files).toContain(join(context.generatedRoot, directory, file));
      }
    }
    expect(files).toHaveLength(12);
  });

  it.each(["packages/@acme/kit", "packages/@acme/kit (next)"])(
    "warms every styling's registries of a kit at %s, giving Vite paths it does not read as escaped file names",
    async (kitPath) => {
      // The real path, as Vite keys its modules by it.
      const parent = realpathSync(
        mkdtempSync(join(tmpdir(), "preview-styling-warmup-")),
      );
      temporaryRoots.push(parent);
      const kitRoot = join(parent, kitPath);
      mkdirSync(kitRoot, { recursive: true });
      cpSync(stylingsFixture, kitRoot, { recursive: true });
      const kit = loadPreviewContext(kitRoot);
      const entries = buildViteConfiguration(kit).server!.warmup!.clientFiles!;
      expect(entries.some((entry) => entry.includes("\\"))).toBe(false);
      const files = entries.map((entry) => resolve(applicationRoot, entry));
      expect(files).toContain(
        join(kit.generatedRoot, "stylings/utility/react/registry.tsx"),
      );
      // Stand-ins for the generated modules keep the test to the paths.
      for (const file of files) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, "export const registry = {};\n");
      }
      const errors: string[] = [];
      const logger = createLogger("silent");
      logger.error = (message) => {
        errors.push(message);
      };
      const server = await createServer({
        configFile: false,
        root: applicationRoot,
        customLogger: logger,
        cacheDir: join(parent, "vite-cache"),
        optimizeDeps: { noDiscovery: true, include: [] },
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
          warmup: { clientFiles: entries },
          fs: { allow: [parent] },
        },
      });
      try {
        const warmed = () =>
          files.filter(
            (file) => server.moduleGraph.getModulesByFile(file) !== undefined,
          );
        for (let attempt = 0; attempt < 100; attempt++) {
          if (warmed().length === files.length) break;
          await new Promise((settle) => setTimeout(settle, 50));
        }
        expect(warmed()).toEqual(files);
        expect(errors).toEqual([]);
      } finally {
        await server.close();
      }
    },
  );

  it("leaves the build's browser targets as they are, so nested styles are flattened, and names each styling's chunks", () => {
    const { build } = buildViteConfiguration(context);
    expect(build!.target).toBeUndefined();
    const name = (
      build!.rollupOptions!.output as {
        chunkFileNames: (chunk: { facadeModuleId: string | null }) => string;
      }
    ).chunkFileNames;
    expect(
      name({
        facadeModuleId: join(
          context.generatedRoot,
          "stylings/utility/vue/registry.ts",
        ),
      }),
    ).toBe("assets/styling-utility-[name]-[hash].js");
    expect(
      name({ facadeModuleId: join(context.generatedRoot, "vue/registry.ts") }),
    ).toBe("assets/styling-semantic-[name]-[hash].js");
    expect(name({ facadeModuleId: null })).toBe("assets/[name]-[hash].js");
    expect(name({ facadeModuleId: "/kit/src/other.ts" })).toBe(
      "assets/[name]-[hash].js",
    );
  });

  it("serves a pane of another styling that styling's themes, from its directory", () => {
    const source = configurationModuleSource(context);
    expect(source.match(/export const themes/g)).toHaveLength(1);
    const flags: Record<string, unknown> = {};
    const read = (search: string) =>
      new Function(
        "globalThis",
        `${source.replace(/export const /g, "const ")}\nreturn themes;`,
      )(Object.assign(flags, { location: { search } })) as unknown;
    expect(read("")).toEqual([
      { id: "plain", label: "Plain", css: "themes/semantic.css" },
    ]);
    expect(read("?r=1&styling=utility")).toEqual([
      {
        id: "plain",
        label: "Plain",
        css: "themes/utility.css",
        directory: "stylings/utility/",
      },
    ]);
    // The page lists the kit's stylings, and refuses a name the kit lacks
    // rather than showing the one it opens on.
    expect(flags.__previewStylings).toEqual(["utility", "semantic"]);
    expect(() => read("?styling=flat")).toThrow(
      "The preview has no styling 'flat'. The kit's stylings: utility, semantic.",
    );
    expect(flags.__previewStylingError).toBe(
      "The preview has no styling 'flat'. The kit's stylings: utility, semantic.",
    );
  });

  it("gives a kit with one styling none of it: its pages import the generated registries themselves", () => {
    const configuration = buildViteConfiguration(single);
    expect(pluginNamed(single, "preview-styling-modules")).toBeUndefined();
    expect(
      (configuration.resolve!.alias as Alias[]).some(
        (alias) =>
          alias.find instanceof RegExp &&
          alias.find.test("@preview-generated/react/registry"),
      ),
    ).toBe(false);
    expect(configuration.build!.target).toBeUndefined();
    expect(configuration.build!.rollupOptions!.output).toBeUndefined();
    expect(configuration.server!.warmup).toBeUndefined();
    const source = configurationModuleSource(single);
    // It lists its stylings for a test helper, and reads no address.
    expect(source).not.toContain("location");
    expect(source.split("\n")).toHaveLength(6);
    const flags: Record<string, unknown> = {};
    new Function("globalThis", source.replace(/export const /g, "const "))(
      flags,
    );
    expect(flags.__previewStylings).toEqual(
      single.stylingName === undefined ? [] : [single.stylingName],
    );
  });
});

describe("the development server of a kit delivered in several stylings", () => {
  let context: PreviewContext;

  beforeAll(async () => {
    context = loadPreviewContext(copyFixture(stylingsFixture));
    await generatePreview(context);
  });

  it("prints html in the styling asked for, and refuses a styling the kit lacks", async () => {
    const plugin = htmlSourcePlugin(context);
    const story = { rootComponent: "Badge", props: {} };
    const shown = await post(plugin, story);
    expect(JSON.parse(shown.text).markup).toContain('class="badge"');
    const utility = await post(plugin, { ...story, styling: "utility" });
    expect(utility.status).toBe(200);
    expect(JSON.parse(utility.text).markup).toContain('class="p-4"');
    // The styling leaves the component out: it has none to print.
    const menu = await post(plugin, {
      rootComponent: "Menu",
      props: {},
      styling: "utility",
    });
    expect(menu.status).toBe(404);
    const unknown = await post(plugin, { ...story, styling: "flat" });
    expect(unknown).toEqual({
      status: 404,
      text: "The kit has no styling named flat.",
    });
  });

  it("writes the scratch story beside the registries of the styling asked for, importing that styling's modules", async () => {
    const utilityRoot = join(context.generatedRoot, "stylings/utility");
    const plugin = scratchRegenerationPlugin(context.generatedRoot, {
      utility: utilityRoot,
    });
    writeScratchStubs(context.generatedRoot);
    const payload = { rootComponent: "Badge", props: {} };
    expect(await post(plugin, { ...payload, styling: "utility" })).toEqual({
      status: 200,
      text: "ok",
    });
    expect(
      readFileSync(join(utilityRoot, "scratch/react.tsx"), "utf8"),
    ).toContain("from 'stylings-kit/utility/react'");
    // The styling the preview opens on keeps its own, untouched.
    expect(
      readFileSync(join(context.generatedRoot, "scratch/react.tsx"), "utf8"),
    ).not.toContain("stylings-kit");
    expect(await post(plugin, payload)).toEqual({ status: 200, text: "ok" });
    expect(
      readFileSync(join(context.generatedRoot, "scratch/react.tsx"), "utf8"),
    ).toContain("from 'stylings-kit/semantic/react'");
    expect(await post(plugin, { ...payload, styling: "flat" })).toEqual({
      status: 404,
      text: "The kit has no styling named flat.",
    });
    // The Vite configuration hands the plugin each other styling's tree.
    expect(pluginNamed(context, "preview-scratch-regeneration")).toBeDefined();
  });
});

describe("the addresses of a styling", () => {
  it("names the styling in a pane's address only when one is given", () => {
    expect(componentFrameUrl("vue", 2, "/")).toBe(
      "/preview/vue/preview.html?r=2",
    );
    expect(componentFrameUrl("vue", 2, "/", "utility")).toBe(
      "/preview/vue/preview.html?r=2&styling=utility",
    );
    expect(componentFrameUrl("html", undefined, "/kit/", "utility")).toBe(
      "/kit/preview/html/preview.html?styling=utility",
    );
    const story = { id: "components-badge", props: {}, options: {} };
    expect(standaloneFrameUrl("react", story, "/")).not.toContain("styling");
    expect(
      new URL(
        standaloneFrameUrl("react", story, "/", "utility"),
        "http://localhost",
      ).searchParams.get("styling"),
    ).toBe("utility");
  });

  it("reads a styling's printed html from that styling's directory in the static build", async () => {
    const fetched: string[] = [];
    const loader = createStaticHtmlSourceLoader("/kit/", (async (
      url: string,
    ) => {
      fetched.push(url);
      return Response.json({ "": { markup: url } });
    }) as typeof fetch);
    await loader("components-badge");
    await loader("components-badge", "utility");
    await loader("components-badge", "utility");
    expect(fetched).toEqual([
      "/kit/html-source/components-badge.json",
      "/kit/stylings/utility/html-source/components-badge.json",
    ]);
  });
});

describe("checking a kit delivered in several stylings", () => {
  /** The fixture with a story for each component and one for none. */
  function kitWithStories(): string {
    const kitRoot = copyFixture(stylingsFixture);
    const configurationPath = join(kitRoot, "scaffold-ui-kit.json");
    const configuration = JSON.parse(readFileSync(configurationPath, "utf8"));
    configuration.preview.sources[0].storiesDirectory = "preview/stories";
    writeFileSync(configurationPath, JSON.stringify(configuration));
    for (const name of ["Badge", "Menu", "Gone"]) {
      const path = join(kitRoot, `preview/stories/${name}.story.ts`);
      cpSync(join(kitRoot, "preview/shell.ts"), path);
      writeFileSync(path, "export default {};\n");
    }
    return kitRoot;
  }

  it("checks every styling by default, giving a line they share once and naming the stylings of one they do not", async () => {
    const kitRoot = kitWithStories();
    // An entry the utility styling's modules lack.
    const packagePath = join(kitRoot, "package.json");
    const manifest = JSON.parse(readFileSync(packagePath, "utf8"));
    delete manifest.exports["./utility/vue"];
    writeFileSync(packagePath, JSON.stringify(manifest));

    const all = await checkPreview(kitRoot);
    const gone = all.errors.filter((line) =>
      line.includes("matches no component"),
    );
    expect(gone).toHaveLength(1);
    expect(gone[0]).toMatch(/^Gone: /);
    expect(gone[0]).not.toContain("(in the");
    const exportsLines = all.errors.filter((line) =>
      line.includes("exports entry"),
    );
    expect(exportsLines).toHaveLength(1);
    expect(exportsLines[0]).toContain(
      "the kit builds the vue target in the 'utility' styling",
    );
    // Menu's story is checked in the styling that has it.
    expect(all.skipped).toEqual([]);

    const semantic = await checkPreview(kitRoot, { styling: "semantic" });
    expect(
      semantic.errors.filter((line) => line.includes("exports entry")),
    ).toEqual([]);
    const utility = await checkPreview(kitRoot, { styling: "utility" });
    expect(utility.skipped).toEqual([
      "Menu: styling 'utility' excludes the component, so its story is not checked",
    ]);
    expect(
      new Set(all.errors.map((line) => line.replace(/ \(in the .*\)$/, ""))),
    ).toEqual(new Set([...semantic.errors, ...utility.errors]));
  });

  it("says which stylings report a line that does not name its own", async () => {
    const kitRoot = kitWithStories();
    const configurationPath = join(kitRoot, "scaffold-ui-kit.json");
    const configuration = JSON.parse(readFileSync(configurationPath, "utf8"));
    // What the preview warns of for a styling whose stylesheets hold @apply.
    configuration.targets = ["react"];
    configuration.stylings.utility.tailwind = { output: "apply" };
    configuration.stylings.utility.stylesheetPlacement = "separate-file";
    writeFileSync(configurationPath, JSON.stringify(configuration));
    const { warnings } = await checkPreview(kitRoot);
    const applies = warnings.filter((line) =>
      line.includes("Tailwind @apply statements"),
    );
    expect(applies).toHaveLength(1);
    expect(applies[0]).toMatch(/ \(in the 'utility' styling\)$/);
    const alone = await checkPreview(kitRoot, { styling: "utility" });
    expect(
      alone.warnings.filter((line) =>
        line.includes("Tailwind @apply statements"),
      )[0],
    ).not.toContain("(in the");
  });
});
