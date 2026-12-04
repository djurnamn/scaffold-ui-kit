// The html pane's markup for a kit that converts its Tailwind utilities
// through the compiler: converted with the same compiler and theme the
// kit's build loads, so it shows the build's styles, not the built-in
// table's.

import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadPreviewContext, type PreviewContext } from "../src/context";
import { loadKit } from "../src/load";
import { printHtmlSource } from "../src/story-source";
import type { EnumeratedComponent } from "../src/lib/types";

const fixture = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures/generate-kit",
);

let kitRoot: string;

function write(path: string, content: string): void {
  mkdirSync(dirname(join(kitRoot, path)), { recursive: true });
  writeFileSync(join(kitRoot, path), content);
}

function configure(tailwind: string, rest = ""): void {
  const configurationPath = join(kitRoot, "scaffold-ui-kit.ts");
  writeFileSync(
    configurationPath,
    readFileSync(join(fixture, "scaffold-ui-kit.ts"), "utf8").replace(
      "styling: [],",
      `styling: ['tailwind'],\n  stylesheetPlacement: 'inline',\n  tailwind: ${tailwind},${rest}`,
    ),
  );
}

async function tagMarkup(
  context: PreviewContext,
  name = "Tag",
): Promise<string> {
  const components: EnumeratedComponent[] = (
    await loadKit(context)
  ).components.map((entry) => entry.component);
  const result = await printHtmlSource(context, components, {
    component: components.find((component) => component.name === name)!,
    props: {},
    named: {},
  });
  return result.markup ?? "";
}

beforeAll(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  kitRoot = mkdtempSync(join(tmpdir(), "preview-html-compiler-"));
  cpSync(fixture, kitRoot, { recursive: true });
  write("src/tokens.css", "@theme { --color-brand: #123456; }");
  write(
    "src/components/tag.ts",
    `export default {
  type: 'component',
  name: 'Tag',
  children: [{ type: 'element', tag: 'span', attributes: { class: 'tag' }, extensions: { tailwind: { classes: ['bg-brand', 'p-4', 'p-2'] } } }],
};
`,
  );
  write(
    "src/components/chip.ts",
    `export default {
  type: 'component',
  name: 'Chip',
  children: [{ type: 'element', tag: 'span', attributes: { class: 'chip', style: { backgroundColor: 'var(--color-brand)', color: 'var(--color-zinc-900)' } } }],
};
`,
  );
});

afterAll(() => {
  vi.restoreAllMocks();
  rmSync(kitRoot, { recursive: true, force: true });
});

describe("the html source of a kit converting through the Tailwind compiler", () => {
  it("converts with the compiler and the kit theme, as the build does", async () => {
    configure("{ output: 'styles', compiler: { theme: 'src/tokens.css' } }");
    const context = loadPreviewContext(kitRoot);
    expect(context.styling.tailwindCompiler).toEqual({
      theme: "src/tokens.css",
    });
    // bg-brand is a utility of the theme alone, and the utilities leave
    // the class list as they do in the built page.
    expect(await tagMarkup(context)).toBe('<span class="tag"></span>\n');
  });

  it("loads no compiler for a kit that leaves it out", async () => {
    configure("{ output: 'styles' }");
    const context = loadPreviewContext(kitRoot);
    expect(context.styling.tailwindCompiler).toBeUndefined();
    await expect(tagMarkup(context)).rejects.toThrow(
      "Cannot convert Tailwind utility 'bg-brand': unsupported value",
    );
  });

  it("loads the compiler with the reset the kit asks for", async () => {
    configure(
      "{ output: 'styles', compiler: { theme: 'src/tokens.css', preflightReset: true } }",
    );
    const context = loadPreviewContext(kitRoot);
    expect(context.styling.tailwindCompiler).toEqual({
      theme: "src/tokens.css",
      preflightReset: true,
    });
    expect(await tagMarkup(context)).toBe('<span class="tag"></span>\n');
  });

  it("loads it for classSource when the utilities pass through as classes", async () => {
    configure("{ compiler: { theme: 'src/tokens.css' }, classSource: true }");
    const context = loadPreviewContext(kitRoot);
    expect(context.styling.tailwindCompiler).toEqual({
      theme: "src/tokens.css",
    });
    expect(await tagMarkup(context)).toBe(
      '<span class="tag bg-brand p-4 p-2"></span>\n',
    );
  });

  it("loads it for convertStyles when the utilities pass through as classes", async () => {
    configure("{ convertStyles: true, compiler: { theme: 'src/tokens.css' } }");
    const context = loadPreviewContext(kitRoot);
    expect(context.styling.tailwindCompiler).toEqual({
      theme: "src/tokens.css",
    });
    // The theme is no shared module, so its variable stays an arbitrary
    // value, as in the build; the default theme's converts.
    expect(await tagMarkup(context, "Chip")).toBe(
      '<span class="chip bg-[var(--color-brand)] text-zinc-900"></span>\n',
    );

    // Shared, the theme's variable becomes its token's utility.
    configure(
      "{ convertStyles: true, compiler: { theme: 'src/tokens.css' } }",
      "\n  add: { shared: [{ source: 'src/tokens.css' }] },",
    );
    expect(await tagMarkup(loadPreviewContext(kitRoot), "Chip")).toBe(
      '<span class="chip bg-brand text-zinc-900"></span>\n',
    );
  });

  it("reads a base stylesheet that is the theme as shared, as the build does", async () => {
    configure(
      "{ convertStyles: true, compiler: { theme: 'src/tokens.css' } }",
      "\n  baseStylesheet: 'src/tokens.css',",
    );
    expect(await tagMarkup(loadPreviewContext(kitRoot), "Chip")).toBe(
      '<span class="chip bg-brand text-zinc-900"></span>\n',
    );
  });

  it("keeps the theme's variables arbitrary values where a stylesheet it imports is not shared", async () => {
    write("src/tokens.css", '@import "./palette.css";');
    write("src/palette.css", "@theme { --color-brand: #123456; }");
    try {
      configure(
        "{ convertStyles: true, compiler: { theme: 'src/tokens.css' } }",
        "\n  add: { shared: [{ source: 'src/tokens.css' }] },",
      );
      expect(await tagMarkup(loadPreviewContext(kitRoot), "Chip")).toBe(
        '<span class="chip bg-[var(--color-brand)] text-zinc-900"></span>\n',
      );
    } finally {
      write("src/tokens.css", "@theme { --color-brand: #123456; }");
    }
  });

  it("loads none when the utilities pass through as classes", async () => {
    configure("{ compiler: { theme: 'src/missing.css' } }");
    const context = loadPreviewContext(kitRoot);
    expect(context.styling.tailwindCompiler).toBeUndefined();
    expect(await tagMarkup(context)).toBe(
      '<span class="tag bg-brand p-4 p-2"></span>\n',
    );
  });
});
