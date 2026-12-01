// A kit delivered in several stylings previews one of them: its default, or
// the one `--styling` names. The context holds that styling's settings, a
// source's `moduleBase` names it with `{styling}`, and the html pane reads
// the styles the build wrote under that styling's directory.

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkPreview } from "../src/check";
import { loadPreviewContext } from "../src/context";
import { htmlComponentStylesheet } from "../src/html-stylesheet";
import { loadKit } from "../src/load";
import type { EnumeratedComponent } from "../src/lib/types";

const kitRoots: string[] = [];

function write(kitRoot: string, path: string, content: string): void {
  mkdirSync(dirname(join(kitRoot, path)), { recursive: true });
  writeFileSync(join(kitRoot, path), content);
}

function kit(): string {
  const kitRoot = mkdtempSync(join(tmpdir(), "preview-stylings-"));
  kitRoots.push(kitRoot);
  write(
    kitRoot,
    "scaffold-ui-kit.json",
    JSON.stringify({
      name: "acme",
      targets: ["react", "html"],
      stylesheetPlacement: "separate-file",
      stylings: {
        semantic: { styling: ["bem"], bem: { modifierSeparator: "-" } },
        utility: { styling: ["tailwind"], stylesheetPlacement: "in-file" },
      },
      preview: {
        shell: "preview/shell.ts",
        sources: [
          { id: "kit", label: "Kit", order: 0, moduleBase: "acme/{styling}" },
        ],
      },
    }),
  );
  write(kitRoot, "preview/shell.ts", "export {};\n");
  write(kitRoot, "dist/semantic/html/Badge.css", ".badge { color: red; }\n");
  write(
    kitRoot,
    "dist/utility/html/Badge.html",
    "<style>\n.from-utility { color: blue; }\n</style>\n<span></span>\n",
  );
  return kitRoot;
}

const badge = [{ name: "Badge" }] as EnumeratedComponent[];

afterEach(() => {
  for (const kitRoot of kitRoots.splice(0)) {
    rmSync(kitRoot, { recursive: true, force: true });
  }
});

describe("the preview of a kit delivered in several stylings", () => {
  it("shows the default styling when none is named", () => {
    const context = loadPreviewContext(kit());
    expect(context.stylingName).toBe("semantic");
    expect(context.sources[0].moduleBase).toBe("acme/semantic");
    expect(context.styling).toEqual({
      extensions: ["bem"],
      placement: "separate-file",
      bem: { modifierSeparator: "-" },
    });
    expect(htmlComponentStylesheet(context, badge, ["Badge"])).toContain(
      ".badge { color: red; }",
    );
  });

  it("shows the styling it is given", () => {
    const context = loadPreviewContext(kit(), { styling: "utility" });
    expect(context.stylingName).toBe("utility");
    expect(context.sources[0].moduleBase).toBe("acme/utility");
    expect(context.styling).toEqual({
      extensions: ["tailwind"],
      placement: "in-file",
    });
    const css = htmlComponentStylesheet(context, badge, ["Badge"]);
    expect(css).toContain(".from-utility { color: blue; }");
    expect(css).not.toContain(".badge");
  });

  it("refuses a styling the kit does not have", () => {
    expect(() => loadPreviewContext(kit(), { styling: "flat" })).toThrow(
      "acme has no styling 'flat'; it is delivered in semantic, utility",
    );
  });
});

describe("a styling's own preview themes", () => {
  const kitThemes = [
    { id: "default", label: "Default", css: "dist/tailwind.css" },
  ];
  const semanticThemes = [
    {
      id: "default",
      label: "Default",
      css: "dist/semantic/stylesheets/tailwind-theme.css",
    },
  ];

  function kitWithThemes(
    change: (
      stylings: Record<string, { preview?: Record<string, unknown> }>,
    ) => void = () => {},
  ): string {
    const kitRoot = kit();
    const configurationPath = join(kitRoot, "scaffold-ui-kit.json");
    const configuration = JSON.parse(readFileSync(configurationPath, "utf8"));
    configuration.preview.themes = kitThemes;
    configuration.stylings.semantic.preview = { themes: semanticThemes };
    change(configuration.stylings);
    writeFileSync(configurationPath, JSON.stringify(configuration));
    return kitRoot;
  }

  it("loads the shown styling's themes in place of the kit's", () => {
    const kitRoot = kitWithThemes();
    const semantic = loadPreviewContext(kitRoot);
    expect(semantic.configuration.themes).toEqual(semanticThemes);
    // The rest of the block is the kit's.
    expect(semantic.configuration.shell).toBe("preview/shell.ts");
    expect(semantic.sources[0].moduleBase).toBe("acme/semantic");
  });

  it("loads the kit's themes for a styling that sets none", () => {
    const utility = loadPreviewContext(kitWithThemes(), { styling: "utility" });
    expect(utility.configuration.themes).toEqual(kitThemes);
    // A kit whose stylings set none is read as before.
    expect(loadPreviewContext(kit()).configuration.themes).toEqual([]);
  });

  it("reads a styling's themes as the kit's are read, and refuses another key", () => {
    expect(() =>
      loadPreviewContext(
        kitWithThemes((stylings) => {
          stylings.semantic.preview = { themes: "dist/theme.css" };
        }),
      ),
    ).toThrow("preview.themes must be a list");
    expect(() =>
      loadPreviewContext(
        kitWithThemes((stylings) => {
          stylings.utility.preview = { port: 4000 };
        }),
      ),
    ).toThrow(
      "unknown key 'stylings.utility.preview.port'; a styling's preview block takes themes",
    );
  });
});

describe("what a styling leaves out", () => {
  function kitWithExclusion(moduleBase: string): string {
    const kitRoot = kit();
    const configurationPath = join(kitRoot, "scaffold-ui-kit.json");
    const configuration = JSON.parse(readFileSync(configurationPath, "utf8"));
    configuration.stylings.utility.exclude = ["Menu"];
    configuration.preview.sources[0] = {
      id: "kit",
      label: "Kit",
      order: 0,
      moduleBase,
      templatesDirectory: "src/components",
    };
    writeFileSync(configurationPath, JSON.stringify(configuration));
    write(kitRoot, "package.json", JSON.stringify({ name: "acme" }));
    const template = (name: string, parts = ""): string =>
      `export default { type: 'component', name: '${name}', ${parts}children: [{ type: 'element', tag: 'div' }] };\n`;
    write(kitRoot, "src/components/badge.ts", template("Badge"));
    write(
      kitRoot,
      "src/components/menu.ts",
      template("Menu", "parts: ['MenuItem'], "),
    );
    write(kitRoot, "src/components/menu-item.ts", template("MenuItem"));
    return kitRoot;
  }

  it("is not listed in the styling that leaves it out, its parts with it", async () => {
    const kitRoot = kitWithExclusion("acme/{styling}");
    const names = async (styling?: string) =>
      (
        await loadKit(
          loadPreviewContext(kitRoot, styling === undefined ? {} : { styling }),
        )
      ).components.map(({ component }) => component.name);
    expect(await names()).toEqual(["Badge", "Menu", "MenuItem"]);
    expect(await names("utility")).toEqual(["Badge"]);

    // A stylesheet beside a template the styling leaves out is not read
    // for that styling, whose classes it may not be written against.
    write(
      kitRoot,
      "src/components/menu.styles.css",
      ".menu-list { margin: 0; }\n",
    );
    await expect(names()).rejects.toThrow(
      "No node of the component carries a class of the rule",
    );
    expect(await names("utility")).toEqual(["Badge"]);
  });

  it("skips the story of a component the styling shown leaves out, and says so", async () => {
    const kitRoot = kitWithExclusion("acme/{styling}");
    const configurationPath = join(kitRoot, "scaffold-ui-kit.json");
    const configuration = JSON.parse(readFileSync(configurationPath, "utf8"));
    configuration.preview.sources[0].storiesDirectory = "preview/stories";
    writeFileSync(configurationPath, JSON.stringify(configuration));
    for (const name of ["Badge", "Menu", "MenuItem", "Gone"]) {
      write(
        kitRoot,
        `preview/stories/${name}.story.ts`,
        "export default {};\n",
      );
    }
    const unmatched = (errors: string[]) =>
      errors
        .filter((line) => line.includes("matches no component"))
        .map((line) => line.split(":")[0]);

    const semantic = await checkPreview(kitRoot);
    expect(unmatched(semantic.errors)).toEqual(["Gone"]);
    expect(semantic.skipped).toEqual([]);

    // The root's story and its part's go with the components; a story no
    // styling has a component for is still an error.
    const utility = await checkPreview(kitRoot, {
      styling: "utility",
      strict: true,
    });
    expect(unmatched(utility.errors)).toEqual(["Gone"]);
    expect(utility.skipped).toEqual([
      "Menu, MenuItem: styling 'utility' excludes these components, so their stories are not checked",
    ]);

    rmSync(join(kitRoot, "preview/stories/MenuItem.story.ts"));
    expect(
      (await checkPreview(kitRoot, { styling: "utility" })).skipped,
    ).toEqual([
      "Menu: styling 'utility' excludes the component, so its story is not checked",
    ]);
  });

  it("checks the exports of the styling's own modules", async () => {
    const kitRoot = kitWithExclusion("acme/{styling}");
    const { errors } = await checkPreview(kitRoot, { styling: "utility" });
    expect(errors).toContainEqual(
      expect.stringContaining(
        `the kit builds the react target in the 'utility' styling, but its package.json has no exports entry for './utility/react', so the preview cannot import 'acme/utility/react'; add one, such as "./utility/react": "./dist/utility/react/index.ts"`,
      ),
    );
    write(
      kitRoot,
      "package.json",
      JSON.stringify({
        name: "acme",
        exports: { "./utility/react": "./dist/utility/react/index.ts" },
      }),
    );
    const fixed = await checkPreview(kitRoot, { styling: "utility" });
    expect(
      fixed.errors.filter((line) => line.includes("exports entry")),
    ).toEqual([]);
  });

  it("points a source that names no styling at the token", async () => {
    const { errors } = await checkPreview(kitWithExclusion("acme"));
    expect(errors).toContainEqual(
      expect.stringContaining(
        `no exports entry for './react', so the preview cannot import 'acme/react'; add one, such as "./react": "./dist/semantic/react/index.ts", or set the source's moduleBase to 'acme/{styling}'`,
      ),
    );
  });
});

describe("a styling's own base stylesheet", () => {
  it("starts each styling's html pane CSS with its own, the kit's when it sets none", () => {
    const kitRoot = kit();
    const path = join(kitRoot, "scaffold-ui-kit.json");
    const configuration = JSON.parse(readFileSync(path, "utf8"));
    configuration.baseStylesheet = "src/styles/base.css";
    configuration.stylings.utility.baseStylesheet = "src/styles/utility.css";
    writeFileSync(path, JSON.stringify(configuration));
    write(kitRoot, "src/styles/base.css", ".kit-base { margin: 0; }\n");
    write(
      kitRoot,
      "src/styles/utility.css",
      ".utility-base { margin: 1px; }\n",
    );

    const semantic = loadPreviewContext(kitRoot);
    expect(semantic.baseStylesheetAbsolute).toBe(
      join(kitRoot, "src/styles/base.css"),
    );
    expect(htmlComponentStylesheet(semantic, badge, ["Badge"])).toMatch(
      /^\/\* base stylesheet \*\/\n\.kit-base \{ margin: 0; \}\n\n\/\* Badge \*\//,
    );
    const utility = loadPreviewContext(kitRoot, { styling: "utility" });
    expect(utility.baseStylesheetAbsolute).toBe(
      join(kitRoot, "src/styles/utility.css"),
    );
    expect(htmlComponentStylesheet(utility, badge, ["Badge"])).toContain(
      ".utility-base { margin: 1px; }",
    );
  });

  it("reads a base stylesheet only a styling sets", () => {
    const kitRoot = kit();
    const path = join(kitRoot, "scaffold-ui-kit.json");
    const configuration = JSON.parse(readFileSync(path, "utf8"));
    configuration.stylings.semantic.baseStylesheet = "src/styles/semantic.css";
    writeFileSync(path, JSON.stringify(configuration));
    write(
      kitRoot,
      "src/styles/semantic.css",
      ".semantic-base { margin: 2px; }\n",
    );
    const semantic = loadPreviewContext(kitRoot);
    expect(htmlComponentStylesheet(semantic, badge, ["Badge"])).toContain(
      ".semantic-base { margin: 2px; }",
    );
    const utility = loadPreviewContext(kitRoot, { styling: "utility" });
    expect(utility.baseStylesheetAbsolute).toBeUndefined();
  });
});

describe("a stylesheet written for another styling", () => {
  it("is read in the classes of the styling the kit names and attached in the one shown", async () => {
    const kitRoot = kit();
    const configurationPath = join(kitRoot, "scaffold-ui-kit.json");
    const configuration = JSON.parse(readFileSync(configurationPath, "utf8"));
    configuration.stylings.suit = { styling: ["suit"] };
    configuration.preview.sources[0].templatesDirectory = "src/components";
    writeFileSync(configurationPath, JSON.stringify(configuration));
    write(
      kitRoot,
      "src/components/badge.ts",
      "export default { type: 'component', name: 'Badge', children: [{ type: 'element', tag: 'span', children: [{ type: 'element', tag: 'b', naming: { part: 'dot' } }] }] };\n",
    );
    write(
      kitRoot,
      "src/components/badge.styles.css",
      ".badge .badge__dot { width: 1rem; }\n",
    );
    const context = loadPreviewContext(kitRoot, { styling: "suit" });
    expect(context.stylesheetStyling?.name).toBe("semantic");
    const [{ component }] = (await loadKit(context)).components;
    expect(JSON.stringify(component.template)).toContain(
      '".Badge &":{"width":"1rem"}',
    );
    // The styling the stylesheets are written for reads them as they are.
    expect(loadPreviewContext(kitRoot).stylesheetStyling).toBeUndefined();
  });
});
