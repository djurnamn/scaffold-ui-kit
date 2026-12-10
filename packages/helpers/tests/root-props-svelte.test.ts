// @vitest-environment happy-dom
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { flushSync, mount, unmount } from "svelte";
import { compile } from "svelte/compiler";
import { afterEach, describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const compiled = join(here, ".compiled");
const rootProps = join(here, "../src/runtime/root-props.ts");

/** Compiles Svelte components to client code beside the tests, so their
 *  svelte imports resolve from this package, and imports the last one. */
async function importComponents(components: Record<string, string>) {
  mkdirSync(compiled, { recursive: true });
  let path = "";
  for (const [name, source] of Object.entries(components)) {
    const { js } = compile(source, { filename: name, generate: "client" });
    path = join(compiled, name.replace(/\.svelte$/, ".svelte.js"));
    writeFileSync(
      path,
      js.code.replace(/"\.\/(\w+)\.svelte"/g, '"./$1.svelte.js"'),
    );
  }
  return (await import(/* @vite-ignore */ `${path}?t=${Date.now()}`)).default;
}

// A behavior applying its styles as Zag's Svelte binding does from 1.47.0: an
// attachment setting one property at a time, which Svelte runs after it sets
// the attributes.
const box = (script: string, machineProps: string) => `
<script>
  import { createAttachmentKey } from "svelte/attachments";
  import { mergeRootProps } from ${JSON.stringify(rootProps)};
  let { size, ...rest } = $props();
  const key = createAttachmentKey();
  const behavior = (value) => ({
    id: "box",
    [key]: (node) => {
      node.style.setProperty("--size", String(value));
      node.style.setProperty("color", "green");
    },
  });
  ${script}
</script>
<div {...mergeRootProps(${machineProps}, rest)}></div>
`;

const parent = `
<script>
  import Box from "./Box.svelte";
  let size = $state(1);
  let style = $state("color: red; --gap: 1");
  export function setStyle(value) { style = value; }
  export function setSize(value) { size = value; }
</script>
<Box {size} {style} />
`;

let instance: Record<string, unknown> | undefined;
afterEach(() => {
  if (instance) unmount(instance);
  instance = undefined;
  document.body.innerHTML = "";
});

describe("mergeRootProps in Svelte, with a style attachment", () => {
  for (const [form, script, machineProps] of [
    ["read in the spread", "", "behavior(size)"],
    [
      "held in a $derived",
      "const machine = $derived(behavior(size));",
      "machine",
    ],
  ] as const) {
    it(`keeps the machine's styles when the consumer's style changes, props ${form}`, async () => {
      const source = box(script, machineProps);
      const Parent = await importComponents({
        "Box.svelte": source,
        "Parent.svelte": parent,
      });
      instance = mount(Parent, { target: document.body });
      flushSync();
      const element = document.getElementById("box")!;
      const style = () => element.style;

      expect(style().getPropertyValue("--size")).toBe("1");
      expect(style().getPropertyValue("--gap")).toBe("1");
      // The behavior wins a property both set, as it does for the style key.
      expect(style().getPropertyValue("color")).toBe("green");

      (instance as { setStyle(value: string): void }).setStyle(
        "color: blue; --gap: 2",
      );
      flushSync();
      expect(style().getPropertyValue("--size")).toBe("1");
      expect(style().getPropertyValue("--gap")).toBe("2");
      expect(style().getPropertyValue("color")).toBe("green");

      (instance as { setSize(value: number): void }).setSize(2);
      flushSync();
      expect(style().getPropertyValue("--size")).toBe("2");
    });
  }
});
