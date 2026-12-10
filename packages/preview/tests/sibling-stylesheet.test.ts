// A template that keeps its styles in a stylesheet beside it is loaded with
// that stylesheet's rules on its nodes, as the kit's build reads it.

import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadPreviewContext } from "../src/context";
import { loadKit } from "../src/load";

const fixture = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "fixtures/generate-kit",
);

let kitRoot: string;

function write(path: string, content: string): void {
  mkdirSync(dirname(join(kitRoot, path)), { recursive: true });
  writeFileSync(join(kitRoot, path), content);
}

beforeAll(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  kitRoot = mkdtempSync(join(tmpdir(), "preview-sibling-stylesheet-"));
  cpSync(fixture, kitRoot, { recursive: true });
  write(
    "src/components/note.ts",
    `export default {
  type: 'component',
  name: 'Note',
  children: [{ type: 'element', tag: 'aside', attributes: { class: 'note' }, children: [{ type: 'slot' }] }],
};
`,
  );
});

afterAll(() => {
  vi.restoreAllMocks();
  rmSync(kitRoot, { recursive: true, force: true });
});

describe("a stylesheet beside a template", () => {
  it("is read onto the template's nodes when the kit is loaded", async () => {
    write(
      "src/components/note.styles.css",
      ".note { padding: 1rem }\n.note:hover { outline: 1px solid }\n",
    );
    const { components } = await loadKit(loadPreviewContext(kitRoot));
    const note = components.find((entry) => entry.component.name === "Note");
    expect(note?.component.template).toMatchObject({
      children: [
        {
          attributes: {
            class: "note",
            style: { padding: "1rem", ":hover": { outline: "1px solid" } },
          },
        },
      ],
    });
    const badge = components.find((entry) => entry.component.name === "Badge");
    expect(badge?.component.template).toBeDefined();
  });

  it("fails the load with the rule it cannot attach", async () => {
    write("src/components/note.styles.css", ".nope { padding: 1rem }\n");
    await expect(loadKit(loadPreviewContext(kitRoot))).rejects.toThrow(
      /No node of the component carries a class of the rule '\.nope' \(line 1 of \S*src\/components\/note\.styles\.css\)/,
    );
  });
});
