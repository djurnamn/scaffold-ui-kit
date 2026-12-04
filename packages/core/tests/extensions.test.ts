import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { process, validateTemplate } from "@js-template-engine/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { KitConfiguration } from "../src/configuration";
import {
  buildExtensions,
  everyTargetExtension,
  tailwindThemeShared,
} from "../src/extensions";

const baseConfiguration: KitConfiguration = {
  name: "kit",
  targets: ["react"],
  styling: ["bem"],
};

const buttonTemplate = {
  type: "component" as const,
  name: "Button",
  children: [{ type: "element" as const, tag: "button" }],
};

describe("buildExtensions", () => {
  it("builds a literal-mode BEM extension by default", () => {
    const [styling] = buildExtensions("react", baseConfiguration);
    // The runtime hook is only present in runtime mode.
    expect((styling as { runtime?: unknown }).runtime).toBeUndefined();
  });

  it("builds the SUIT extension for suit", () => {
    const [styling] = buildExtensions("react", {
      ...baseConfiguration,
      styling: ["suit"],
    });
    expect(styling.key).toBe("suit");
    expect((styling as { classKind?: string }).classKind).toBe("semantic");
  });

  it("reads one first-party convention's keys under the other, with no configuration", () => {
    const rendered = (
      styling: KitConfiguration["styling"],
      extensions: Record<string, unknown>,
      child: Record<string, unknown>,
    ): string =>
      process(
        {
          type: "component",
          name: "Alert",
          children: [
            {
              type: "element",
              tag: "div",
              extensions,
              children: [{ type: "element", tag: "span", extensions: child }],
            },
          ],
        },
        {
          extensions: buildExtensions("html", {
            ...baseConfiguration,
            styling,
          }),
        },
      ).files[0].content.replace(/\n\s*>/g, ">");
    // A kit written with extensions.bem, built as SUIT CSS.
    expect(
      rendered(
        ["suit"],
        { bem: { block: "mk-alert", modifiers: ["with-icon"] } },
        { bem: { element: "icon-label" } },
      ),
    ).toContain(
      '<div class="MkAlert MkAlert--withIcon"><span class="MkAlert-iconLabel">',
    );
    // And one written with extensions.suit, built as BEM.
    expect(
      rendered(
        ["bem"],
        { suit: { componentName: "MkAlert", states: ["isOpen"] } },
        { suit: { descendantName: "iconLabel" } },
      ),
    ).toContain(
      '<div class="mk-alert mk-alert--is-open"><span class="mk-alert__icon-label">',
    );
  });

  it("forwards the bem block to the BEM extension", () => {
    const [styling] = buildExtensions("react", {
      ...baseConfiguration,
      bem: { mode: "runtime", importSource: "@scope/bem" },
    });
    const runtime = (styling as { runtime?: { importSource: string } }).runtime;
    expect(runtime).toBeDefined();
    expect(runtime?.importSource).toBe("@scope/bem");
  });

  it("forwards how the bem block writes a state, and its prefix", () => {
    const template = {
      ...buttonTemplate,
      children: [
        {
          type: "element" as const,
          tag: "button",
          naming: { states: ["busy"] },
        },
      ],
    };
    const render = (configuration: KitConfiguration): string =>
      process(template, { extensions: buildExtensions("html", configuration) })
        .files[0].content;
    expect(render(baseConfiguration)).toContain('class="button button--busy"');
    expect(render({ ...baseConfiguration, bem: { state: "class" } })).toContain(
      'class="button is-busy"',
    );
    expect(
      render({
        ...baseConfiguration,
        bem: { state: "class", statePrefix: "has-" },
      }),
    ).toContain('class="button has-busy"');
  });

  it("gives every naming convention the naming block, and each its casing", () => {
    const template = {
      ...buttonTemplate,
      children: [
        {
          type: "element" as const,
          tag: "button",
          children: [
            {
              type: "element" as const,
              tag: "span",
              naming: { part: "iconLabel" },
            },
          ],
        },
      ],
    };
    const render = (configuration: KitConfiguration): string =>
      process(template, { extensions: buildExtensions("html", configuration) })
        .files[0].content;
    const naming = { namespace: "djui" };
    expect(
      render({
        ...baseConfiguration,
        naming,
        bem: { casing: { block: "pascal" } },
      }),
    ).toContain('<span class="DjuiButton__icon-label">');
    expect(
      render({
        ...baseConfiguration,
        styling: ["suit"],
        naming,
        suit: { casing: { descendantName: "kebab" } },
      }),
    ).toContain('<span class="djui-Button-icon-label">');
    const unnamed = {
      ...buttonTemplate,
      children: [{ type: "element" as const, tag: "button" }],
    };
    expect(
      process(unnamed, {
        extensions: buildExtensions("html", {
          ...baseConfiguration,
          naming: { root: "always" },
        }),
      }).files[0].content,
    ).toContain('<button class="button">');
  });

  it("builds a legacy-mode Svelte extension by default", () => {
    const extensions = buildExtensions("svelte", {
      ...baseConfiguration,
      targets: ["svelte"],
      styling: [],
    });
    const [file] = process(buttonTemplate, { extensions }).files;
    expect(file.content).not.toContain("$props()");
    expect(file.content).not.toContain("svelte:options");
  });

  it("forwards the svelte block to the Svelte extension", () => {
    const extensions = buildExtensions("svelte", {
      ...baseConfiguration,
      targets: ["svelte"],
      styling: [],
      svelte: { mode: "runes" },
    });
    const [file] = process(buttonTemplate, { extensions }).files;
    expect(file.content).toMatch(/\$props\(\)|svelte:options/);
  });
});

describe("reserved names across targets", () => {
  const withProp = (name: string) => ({
    ...buttonTemplate,
    props: { [name]: { type: "string" } },
  });

  it("reserves every target's names in each target's build", () => {
    // `useAttrs` is a name only the Vue output declares, `props` only React's.
    for (const target of ["react", "vue", "svelte", "html"] as const) {
      const extensions = buildExtensions(target, {
        ...baseConfiguration,
        styling: [],
      });
      for (const name of ["useAttrs", "props", "restProperties"]) {
        expect(() =>
          process(withProp(name), {
            extensions,
            reserveNamesOf: everyTargetExtension(),
          }),
        ).toThrowError(`The prop '${name}' takes the name of`);
      }
    }
  });

  it("steers each target's prop aliases clear of every target's names", () => {
    const extensions = buildExtensions("react", {
      ...baseConfiguration,
      styling: [],
    });
    const template = {
      ...buttonTemplate,
      props: { "use-attrs": { type: "string" } },
    };
    const [file] = process(template, {
      extensions,
      reserveNamesOf: everyTargetExtension(),
    }).files;
    expect(file.content).toContain("'use-attrs': useAttrsProp");
    // A build reserving only its own target's names aliases it plainly.
    const [plain] = process(template, { extensions }).files;
    expect(plain.content).toContain("'use-attrs': useAttrs ");
  });
});

describe("everyTargetExtension", () => {
  it("leaves buildExtensions with only the build's own extensions", () => {
    expect(
      buildExtensions("react", baseConfiguration).map(({ key }) => key),
    ).toEqual(["bem", "react", "sass"]);
  });

  it("validates a template for every target", () => {
    const template = {
      ...buttonTemplate,
      props: {
        "aria-pressed": { type: "boolean" },
        ariaPressed: { type: "boolean" },
      },
    };
    expect(() =>
      validateTemplate(template, { extensions: everyTargetExtension() }),
    ).toThrowError("in Vue, which camelizes a prop's name");
    expect(() => validateTemplate(template)).not.toThrow();
  });
});

describe("tailwindThemeShared", () => {
  let kitDirectory: string;
  const compiler = { theme: "src/styles/theme.css" };
  const write = (path: string, content: string): void => {
    mkdirSync(dirname(join(kitDirectory, path)), { recursive: true });
    writeFileSync(join(kitDirectory, path), content);
  };
  beforeEach(() => {
    kitDirectory = mkdtempSync(join(tmpdir(), "theme-shared-"));
    write("src/styles/theme.css", "@theme { --color-primary: #123456; }");
  });
  afterEach(() => {
    rmSync(kitDirectory, { recursive: true, force: true });
  });
  const shared = (modules: Array<Record<string, unknown>> | undefined) =>
    tailwindThemeShared(compiler, modules, kitDirectory);

  it("reads a shared module that is the theme, or a directory copied whole holding it", () => {
    expect(shared([{ source: "src/styles/theme.css" }])).toBe(true);
    expect(shared([{ source: "./src/styles/" }])).toBe(true);
    expect(shared([{ source: "src" }])).toBe(true);
  });

  it("is false without a theme, without a module holding it, or where add does not copy it", () => {
    expect(tailwindThemeShared(true, [{ source: "src" }], kitDirectory)).toBe(
      false,
    );
    expect(shared(undefined)).toBe(false);
    expect(shared([{ source: "src/lib" }])).toBe(false);
    expect(shared([{ source: "src/styles/theme" }])).toBe(false);
    // Only the modules the components import are copied, of a directory
    // and of a single file alike.
    expect(shared([{ source: "src/styles", copy: "reached" }])).toBe(false);
    expect(shared([{ source: "src/styles/theme.css", copy: "reached" }])).toBe(
      false,
    );
    expect(shared([{ source: "src", exclude: ["styles"] }])).toBe(false);
    expect(shared([{ source: "src/styles", exclude: ["theme.css"] }])).toBe(
      false,
    );
  });

  it("takes every local stylesheet the theme imports to be shared too", () => {
    write(
      "src/styles/theme.css",
      '/* @import "./ignored.css"; */\n@import "tailwindcss";\n@import "tw-animate-css";\n@import "./tokens/colors.css";\n@theme { --radius-card: 12px; }',
    );
    write("src/styles/tokens/colors.css", "@import url(../../palette.css);");
    write("src/palette.css", "@theme { --color-primary: #123456; }");
    // The theme alone is shared; its imports are not.
    expect(shared([{ source: "src/styles/theme.css" }])).toBe(false);
    expect(
      shared([
        { source: "src/styles/theme.css" },
        { source: "src/styles/tokens/colors.css" },
      ]),
    ).toBe(false);
    expect(
      shared([
        { source: "src/styles/theme.css" },
        { source: "src/styles/tokens/colors.css" },
        { source: "src/palette.css" },
      ]),
    ).toBe(true);
    // A directory module holding them all.
    expect(shared([{ source: "src" }])).toBe(true);
    expect(shared([{ source: "src", exclude: ["palette.css"] }])).toBe(false);
  });
});
