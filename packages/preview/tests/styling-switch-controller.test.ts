// @vitest-environment happy-dom
// The styling switch at the catalog and the controller, for a kit delivered
// in several stylings: the catalog names the stylings, which of them leave
// each component out and how each imports it; the controller offers them as
// an option of the kit's group, kept in the address and in storage like any
// other, and choosing one loads every story pane's page again for that
// styling, prints the code with its imports, asks for its html and
// regenerates a scratch story in it; a story the styling leaves out says so
// in its panes, its code and its html. A kit with one styling has no such
// option, no styling in its state and nothing new on the wire.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import hostManifest from "./fixtures/host/manifest.json";
import { options as previewOptions } from "./fixtures/host/preview-configuration";
import {
  catalogFromManifest,
  createPreviewController,
  importsInStyling,
  storyFrameKey,
  type CatalogManifest,
  type HtmlSourceRequest,
  type PreviewController,
  type RegenerationPayload,
} from "../src/controller";
import type { ManifestComponent } from "../src/emit/manifest";
import { KIT_OPTION_GROUP, STYLING_OPTION_ID } from "../src/options";
import { PREVIEW_MESSAGE } from "../src/protocol";
import {
  installPreviewEnvironment,
  postFromFrame,
  type PreviewEnvironment,
} from "./support/preview-environment";

const BADGE = "components-badge";
const MENU = "components-menu";
const LEFT_OUT =
  "the 'utility' styling leaves out Menu, as stylings.utility.exclude says";

function component(name: string): ManifestComponent {
  return {
    id: `components-${name.toLowerCase()}`,
    name,
    title: `Components/${name}`,
    category: "Components",
    propTypes: [],
    defaultProps: { children: name },
    previewDefaults: { children: name },
    scenarios: [],
    slots: { default: true, named: [] },
    source: "kit",
    targets: ["react", "vue"],
  };
}

const modules = (styling: string) => ({
  react: `acme/${styling}/react`,
  vue: `acme/${styling}/vue`,
});

/** The manifest of a kit delivered in two stylings, the second leaving Menu out. */
const manifest: CatalogManifest = {
  kitName: "acme",
  targets: ["react", "vue", "html"],
  sources: [
    { id: "kit", label: "Components", order: 0, moduleBase: "acme/semantic" },
  ],
  components: [component("Badge"), component("Menu")],
  imports: {
    Badge: { exportName: "Badge", modules: modules("semantic") },
    Menu: { exportName: "Menu", modules: modules("semantic") },
  },
  stylings: {
    names: ["semantic", "utility"],
    default: "semantic",
    shown: "semantic",
    excluded: { utility: { Menu: LEFT_OUT } },
    themes: {
      semantic: [
        { id: "plain", label: "Plain" },
        { id: "loud", label: "Loud" },
      ],
      utility: [{ id: "compact", label: "Compact" }],
    },
    modules: {
      utility: { Badge: modules("utility"), Menu: modules("utility") },
    },
  },
};
const catalog = catalogFromManifest(manifest);

let environment: PreviewEnvironment;
let controller: PreviewController | undefined;
let htmlRequests: HtmlSourceRequest[];
let regenerations: RegenerationPayload[];

beforeEach(() => {
  environment = installPreviewEnvironment();
  document.body.innerHTML = "";
  htmlRequests = [];
  regenerations = [];
});

afterEach(async () => {
  controller?.dispose();
  controller = undefined;
  await environment.restore();
});

function create(
  options: Partial<Parameters<typeof createPreviewController>[0]> = {},
): PreviewController {
  controller = createPreviewController({
    catalog,
    options: [],
    htmlSource: async (request) => {
      htmlRequests.push(request);
      return { markup: `<p>${request.styling ?? "shown"}</p>` };
    },
    regeneration: async (payload) => {
      regenerations.push(payload);
    },
    ...options,
  });
  return controller;
}

/** Mount a pane of the selection and return its iframe. */
function mount(target: "react" | "vue" | "html"): HTMLIFrameElement {
  const element = document.body.appendChild(document.createElement("div"));
  controller!.frames.mount(element, target);
  return element.querySelector("iframe")!;
}

/** The messages of one type posted to a target's pane since the last clear. */
function posted(target: string, type: string): Record<string, unknown>[] {
  return environment.log
    .filter((entry) => entry.target === target)
    .map((entry) => entry.message as Record<string, unknown>)
    .filter((message) => message.type === type);
}

/** Let the debounced html request and regeneration run, and their answers land. */
async function settle(): Promise<void> {
  await vi.runAllTimersAsync();
  await Promise.resolve();
  await Promise.resolve();
}

describe("the catalog of a kit delivered in several stylings", () => {
  it("names the stylings, the default and the one the preview opens on", () => {
    expect(catalog.stylings).toMatchObject({
      names: ["semantic", "utility"],
      default: "semantic",
      shown: "semantic",
    });
    expect(catalog.stylings?.themes.utility).toEqual([
      { id: "compact", label: "Compact" },
    ]);
  });

  it("says which stylings leave a component out, in the words of the build", () => {
    const [badge, menu] = catalog.components;
    expect(badge.unavailableIn).toBeUndefined();
    expect(menu.unavailableIn).toEqual({ utility: LEFT_OUT });
    // The story stays listed: it is another styling's to show.
    expect(JSON.stringify(catalog.navigation)).toContain(MENU);
  });

  it("holds how each styling imports a component", () => {
    expect(catalog.imports.Badge.modules).toEqual(modules("semantic"));
    expect(catalog.imports.Badge.stylingModules).toEqual({
      utility: modules("utility"),
    });
    expect(importsInStyling(catalog, "utility").Badge.modules).toEqual(
      modules("utility"),
    );
    expect(importsInStyling(catalog, "semantic")).toBe(catalog.imports);
    expect(importsInStyling(catalog, undefined)).toBe(catalog.imports);
  });

  it("has none of it for a kit with one styling", () => {
    const single = catalogFromManifest(hostManifest as CatalogManifest);
    expect(single.stylings).toBeUndefined();
    expect(
      single.components.some((each) => each.unavailableIn !== undefined),
    ).toBe(false);
    expect(
      Object.values(single.imports).some(
        (each) => each.stylingModules !== undefined,
      ),
    ).toBe(false);
    expect(importsInStyling(single, "utility")).toBe(single.imports);
  });
});

describe("the styling option", () => {
  it("is a choice among the kit's stylings in the kit's group, ahead of the kit's own options", () => {
    const { options, getState } = create({ options: previewOptions });
    expect(options[0]).toEqual({
      id: STYLING_OPTION_ID,
      label: "styling",
      title: "The styling the kit's components are shown in.",
      values: [
        { value: "semantic", label: "semantic" },
        { value: "utility", label: "utility" },
      ],
      default: "semantic",
      group: KIT_OPTION_GROUP,
      scope: "global",
      origin: "kit",
    });
    expect(options.slice(1).map((option) => option.id)).toEqual(
      previewOptions.map((option) => option.id),
    );
    expect(getState().styling).toBe("semantic");
    expect(getState().options.styling).toBe("semantic");
    expect(getState().unavailable).toBeUndefined();
  });

  it("opens on the styling the preview was started with", () => {
    const opened = catalogFromManifest({
      ...manifest,
      stylings: { ...manifest.stylings!, shown: "utility" },
    });
    const { options, getState } = create({ catalog: opened });
    expect(options[0].default).toBe("utility");
    expect(getState().styling).toBe("utility");
  });

  it("is kept in the address while it is not the styling the preview opens on, and read back from it", () => {
    const first = create();
    first.actions.selectStyling("utility");
    expect(window.location.search).toContain("option.styling=utility");
    first.actions.setOption(STYLING_OPTION_ID, "semantic");
    expect(window.location.search).not.toContain("styling");
    first.dispose();

    window.history.replaceState(
      null,
      "",
      `/?component=${BADGE}&option.styling=utility`,
    );
    expect(create().getState().styling).toBe("utility");
    controller!.dispose();
    // A link from before the kit had the styling, or with none, opens as it did.
    window.history.replaceState(
      null,
      "",
      `/?component=${BADGE}&option.styling=flat`,
    );
    expect(create().getState().styling).toBe("semantic");
  });

  it("is remembered with the other global options when the kit asks for storage", () => {
    create({ persistence: "url-and-local-storage" }).actions.selectStyling(
      "utility",
    );
    controller!.dispose();
    window.history.replaceState(null, "", "/");
    expect(
      create({ persistence: "url-and-local-storage" }).getState().styling,
    ).toBe("utility");
  });

  it("ignores a styling the kit lacks, and one already shown", () => {
    const { actions, getState, subscribe } = create();
    const states = vi.fn();
    subscribe(states);
    actions.selectStyling("flat");
    actions.selectStyling("semantic");
    actions.setOption(STYLING_OPTION_ID, true);
    expect(states).not.toHaveBeenCalled();
    expect(getState().styling).toBe("semantic");
  });

  it("is never set by a scenario, which sets the context a component shows in", () => {
    const withScenario = catalogFromManifest({
      ...manifest,
      components: [
        {
          ...component("Badge"),
          scenarios: [
            {
              id: "styled",
              label: "Styled",
              props: {},
              options: { styling: "utility" },
            },
          ],
        },
      ],
    });
    const { actions, getState } = create({ catalog: withScenario });
    actions.pickScenario("styled");
    expect(getState().styling).toBe("semantic");
  });
});

describe("choosing a styling", () => {
  it("loads every story pane's page again for it, the html pane's and a detached one's too, and leaves a view's alone", async () => {
    const { actions, frames, getState } = create();
    const react = mount("react");
    const html = mount("html");
    const detached = document.body.appendChild(document.createElement("div"));
    frames.mountStory(detached, "vue", { component: BADGE });
    const view = document.body.appendChild(document.createElement("div"));
    frames.mountView(view, "gallery");
    await settle();
    expect(react.getAttribute("src")).toBe("/preview/react/preview.html?r=0");
    const viewSource = view.querySelector("iframe")!.getAttribute("src");
    postFromFrame(environment, react, { type: PREVIEW_MESSAGE.ready });
    postFromFrame(environment, react, { type: PREVIEW_MESSAGE.shown });
    expect(getState().frames.react).toBe("ready");

    actions.selectStyling("utility");
    expect(react.getAttribute("src")).toBe(
      "/preview/react/preview.html?r=1&styling=utility",
    );
    expect(html.getAttribute("src")).toBe(
      "/preview/html/preview.html?r=1&styling=utility",
    );
    expect(detached.querySelector("iframe")!.getAttribute("src")).toBe(
      "/preview/vue/preview.html?r=1&styling=utility",
    );
    expect(view.querySelector("iframe")!.getAttribute("src")).toBe(viewSource);
    // Hidden and loading until each answers again.
    expect(react.style.visibility).toBe("hidden");
    expect(getState().frames).toMatchObject({
      react: "loading",
      html: "loading",
    });
    expect(
      getState().storyFrames[storyFrameKey("vue", { component: BADGE })],
    ).toBe("loading");
    expect(getState().styling).toBe("utility");
    expect(getState().options.styling).toBe("utility");

    // Back on the styling the preview opens on, an address names none.
    actions.selectStyling("semantic");
    expect(react.getAttribute("src")).toBe("/preview/react/preview.html?r=2");
    // A pane mounted while another styling shows loads that styling.
    actions.selectStyling("utility");
    expect(mount("vue").getAttribute("src")).toBe(
      "/preview/vue/preview.html?r=3&styling=utility",
    );
    expect(frames.standaloneUrl("react")).toContain("styling=utility");
  });

  it("prints the code with the styling's imports and asks for its html", async () => {
    const { actions, getState } = create();
    await settle();
    expect(getState().code?.targets.react).toContain(
      "from 'acme/semantic/react'",
    );
    expect(htmlRequests.at(-1)).not.toHaveProperty("styling");
    expect(getState().code?.html).toMatchObject({ source: "<p>shown</p>" });

    actions.selectStyling("utility");
    expect(getState().code?.targets.react).toContain(
      "from 'acme/utility/react'",
    );
    expect(getState().code?.targets.vue).toContain("from 'acme/utility/vue'");
    expect(getState().code?.html.status).toBe("loading");
    await settle();
    expect(htmlRequests.at(-1)?.styling).toBe("utility");
    expect(getState().code?.html).toMatchObject({ source: "<p>utility</p>" });

    actions.selectStyling("semantic");
    await settle();
    expect(htmlRequests.at(-1)).not.toHaveProperty("styling");
    expect(getState().code?.targets.react).toContain(
      "from 'acme/semantic/react'",
    );
  });

  it("reads the html the static build printed for the styling", async () => {
    const loader = vi.fn(async (_id: string, styling?: string) => ({
      "": { markup: `<p>${styling ?? "shown"}</p>` },
    }));
    const { actions, getState } = create({
      htmlSource: undefined,
      regeneration: undefined,
      scenarioHtmlSources: loader,
    });
    await settle();
    expect(loader.mock.calls.at(-1)).toEqual([BADGE]);
    actions.selectStyling("utility");
    await settle();
    expect(loader.mock.calls.at(-1)).toEqual([BADGE, "utility"]);
    expect(getState().code?.html).toMatchObject({ source: "<p>utility</p>" });
  });

  it("regenerates a scratch story on screen in the styling, and each later one too", async () => {
    const { actions, editor, getState } = create();
    const react = mount("react");
    editor.open();
    editor.insert(
      { parent: [], slot: "default" },
      { kind: "text", value: "more" },
    );
    await settle();
    expect(regenerations).toHaveLength(1);
    expect(regenerations[0]).not.toHaveProperty("styling");

    actions.selectStyling("utility");
    expect(getState().regeneration.status).toBe("pending");
    await settle();
    expect(regenerations).toHaveLength(2);
    expect(regenerations[1]).toMatchObject({
      rootComponent: "Badge",
      styling: "utility",
    });
    expect(getState().regeneration.status).toBe("idle");
    expect(react.getAttribute("src")).toContain("styling=utility");

    editor.insert(
      { parent: [], slot: "default" },
      { kind: "text", value: "again" },
    );
    await settle();
    expect(regenerations[2].styling).toBe("utility");
  });
});

describe("a story the styling shown leaves out", () => {
  it("says why in the state, the code and the html, and renders again in a styling that has it", async () => {
    const { actions, getState } = create();
    actions.selectComponent(MENU);
    await settle();
    expect(getState().unavailable).toBeUndefined();
    const asked = htmlRequests.length;

    actions.selectStyling("utility");
    await settle();
    expect(getState().unavailable).toBe(LEFT_OUT);
    expect(getState().code).toEqual({
      targets: {},
      html: { status: "unavailable", reason: LEFT_OUT },
    });
    // Nothing is asked of the server for a component it does not have there.
    expect(htmlRequests).toHaveLength(asked);
    // The story stays selected and addressed.
    expect(getState().selection).toEqual({ kind: "component", id: MENU });
    expect(window.location.search).toContain(`component=${MENU}`);

    actions.selectComponent(BADGE);
    expect(getState().unavailable).toBeUndefined();
    expect(getState().code?.targets.react).toContain(
      "from 'acme/utility/react'",
    );
    actions.selectComponent(MENU);
    expect(getState().unavailable).toBe(LEFT_OUT);
    actions.selectStyling("semantic");
    await settle();
    expect(getState().unavailable).toBeUndefined();
    expect(getState().code?.targets.react).toContain(
      "from 'acme/semantic/react'",
    );
    expect(getState().code?.html.status).toBe("ready");
  });

  it("tells each pane after the story it is to mount, and the html pane through its markup", async () => {
    const { actions } = create();
    const react = mount("react");
    const html = mount("html");
    await settle();
    postFromFrame(environment, react, { type: PREVIEW_MESSAGE.ready });
    postFromFrame(environment, html, { type: PREVIEW_MESSAGE.ready });
    // A story the styling has: the pane is told it renders.
    expect(posted("react", PREVIEW_MESSAGE.unavailable)).toEqual([
      { type: PREVIEW_MESSAGE.unavailable },
    ]);
    environment.clearMessages();

    actions.selectStyling("utility");
    actions.selectComponent(MENU);
    const types = environment.log
      .filter((entry) => entry.target === "react")
      .map((entry) => (entry.message as { type: string }).type);
    expect(types.indexOf(PREVIEW_MESSAGE.unavailable)).toBeGreaterThan(
      types.indexOf(PREVIEW_MESSAGE.setStory),
    );
    expect(posted("react", PREVIEW_MESSAGE.unavailable)).toEqual([
      { type: PREVIEW_MESSAGE.unavailable, reason: LEFT_OUT },
    ]);
    expect(posted("html", PREVIEW_MESSAGE.unavailable)).toEqual([]);
    await settle();

    // Each pane, loaded again for the styling, is told as it answers.
    environment.clearMessages();
    postFromFrame(environment, react, { type: PREVIEW_MESSAGE.ready });
    postFromFrame(environment, html, { type: PREVIEW_MESSAGE.ready });
    expect(posted("react", PREVIEW_MESSAGE.unavailable)).toEqual([
      { type: PREVIEW_MESSAGE.unavailable, reason: LEFT_OUT },
    ]);
    expect(posted("html", PREVIEW_MESSAGE.markup)).toEqual([
      { type: PREVIEW_MESSAGE.markup, reason: LEFT_OUT },
    ]);
  });

  it("tells a detached pane of the story too, and has no scratch story to write around it", async () => {
    const { actions, editor, frames, getState } = create();
    actions.selectStyling("utility");
    const element = document.body.appendChild(document.createElement("div"));
    frames.mountStory(element, "react", { component: MENU });
    await settle();
    environment.clearMessages();
    postFromFrame(environment, element.querySelector("iframe")!, {
      type: PREVIEW_MESSAGE.ready,
    });
    expect(
      environment.log
        .map((entry) => entry.message as Record<string, unknown>)
        .filter((message) => message.type === PREVIEW_MESSAGE.unavailable),
    ).toEqual([{ type: PREVIEW_MESSAGE.unavailable, reason: LEFT_OUT }]);

    actions.selectComponent(MENU);
    editor.open();
    editor.insert(
      { parent: [], slot: "default" },
      { kind: "text", value: "more" },
    );
    await settle();
    expect(regenerations).toEqual([]);
    expect(getState().regeneration).toEqual({
      status: "error",
      message: LEFT_OUT,
    });
  });
});

describe("what else follows the styling", () => {
  it("gives the kit's code block the reason a story has no code in the styling", async () => {
    const { actions, frames } = create();
    const element = document.body.appendChild(document.createElement("div"));
    frames.mountCode(element, "react");
    const block = element.querySelector("iframe")!;
    actions.selectComponent(MENU);
    actions.selectStyling("utility");
    await settle();
    environment.clearMessages();
    postFromFrame(environment, block, { type: PREVIEW_MESSAGE.ready });
    const code = environment.log
      .map((entry) => entry.message as Record<string, unknown>)
      .filter((message) => message.type === PREVIEW_MESSAGE.code);
    expect(code).toHaveLength(1);
    expect(code[0].reason).toBe(LEFT_OUT);
    expect(code[0].source).toBeUndefined();
  });

  it("tells a view's pane the option values on a switch, the styling among them, without loading it again", async () => {
    const { actions, frames } = create();
    const element = document.body.appendChild(document.createElement("div"));
    frames.mountView(element, "gallery");
    const view = element.querySelector("iframe")!;
    const source = view.getAttribute("src");
    await settle();
    environment.clearMessages();
    actions.selectStyling("utility");
    const globals = environment.log
      .filter((entry) => entry.target === "view")
      .map((entry) => entry.message as { type: string; options?: unknown })
      .filter((message) => message.type === PREVIEW_MESSAGE.globals);
    expect(globals).toEqual([
      { type: PREVIEW_MESSAGE.globals, options: { styling: "utility" } },
    ]);
    expect(view.getAttribute("src")).toBe(source);
  });

  it("keeps a theme option on a theme of the styling shown: its first when it lacks the one selected", () => {
    const theme = {
      id: "theme",
      label: "theme",
      values: [
        { value: "plain", label: "Plain" },
        { value: "loud", label: "Loud" },
      ],
      default: "plain",
      group: "kit",
      scope: "global" as const,
      apply: { type: "stylesheet" as const },
    };
    const { actions, getState, options } = create({ options: [theme] });
    // The control offers every styling's themes, each by its label.
    expect(options.find((option) => option.id === "theme")?.values).toEqual([
      { value: "plain", label: "Plain" },
      { value: "loud", label: "Loud" },
      { value: "compact", label: "Compact" },
    ]);
    actions.setOption("theme", "loud");
    actions.selectStyling("utility");
    expect(getState().options.theme).toBe("compact");
    // One the styling lacks is not taken.
    actions.setOption("theme", "loud");
    expect(getState().options.theme).toBe("compact");
    actions.selectStyling("semantic");
    expect(getState().options.theme).toBe("plain");
    actions.setOption("theme", "loud");
    expect(getState().options.theme).toBe("loud");
    controller!.dispose();
    // An address naming a theme the styling lacks opens on its first.
    window.history.replaceState(
      null,
      "",
      `/?component=${BADGE}&option.styling=utility&option.theme=loud`,
    );
    expect(create({ options: [theme] }).getState().options.theme).toBe(
      "compact",
    );
  });

  it("shows every story of a styling that could not be generated as unavailable, with the line that says why", () => {
    const line =
      "the 'utility' styling could not be generated: theme 'plain' stylesheet not found: /kit/themes/utility.css";
    const failed = catalogFromManifest({
      ...manifest,
      stylings: { ...manifest.stylings!, failed: { utility: line } },
    });
    expect(failed.stylings?.failed).toEqual({ utility: line });
    expect(failed.components.map((each) => each.unavailableIn)).toEqual([
      { utility: line },
      { utility: line },
    ]);
    const { actions, getState } = create({ catalog: failed });
    expect(getState().unavailable).toBeUndefined();
    actions.selectStyling("utility");
    expect(getState().unavailable).toBe(line);
    expect(getState().code?.html).toEqual({
      status: "unavailable",
      reason: line,
    });
  });
});

describe("a kit with one styling", () => {
  const single = catalogFromManifest(hostManifest as CatalogManifest);

  it("has no styling option, no styling in its state and no action to take", () => {
    const { actions, options, getState, subscribe } = create({
      catalog: single,
      options: previewOptions,
    });
    expect(options.map((option) => option.id)).toEqual(
      previewOptions.map((option) => option.id),
    );
    expect(getState()).not.toHaveProperty("styling");
    expect(getState()).not.toHaveProperty("unavailable");
    const states = vi.fn();
    subscribe(states);
    actions.selectStyling("utility");
    expect(states).not.toHaveBeenCalled();
    expect(window.location.search).toBe("");
  });

  it("keeps a kit option of its own named 'styling' as the kit's", () => {
    const own = {
      id: STYLING_OPTION_ID,
      label: "styling",
      default: false,
      scope: "global" as const,
      apply: { type: "class" as const, className: "styled" },
    };
    const { actions, options, getState } = create({
      catalog: single,
      options: [own],
    });
    expect(options).toEqual([
      {
        id: STYLING_OPTION_ID,
        label: "styling",
        default: false,
        scope: "global",
        origin: "kit",
      },
    ]);
    actions.setOption(STYLING_OPTION_ID, true);
    expect(getState().options.styling).toBe(true);
    expect(getState()).not.toHaveProperty("styling");
  });

  it("sends its panes nothing about availability, names no styling in an address and asks for html as before", async () => {
    const { actions } = create({ catalog: single, options: previewOptions });
    const react = mount("react");
    await settle();
    postFromFrame(environment, react, { type: PREVIEW_MESSAGE.ready });
    actions.selectComponent("components-layout-card");
    await settle();
    expect(react.getAttribute("src")).toBe("/preview/react/preview.html?r=0");
    expect(
      environment.log.some(
        (entry) =>
          (entry.message as { type: string }).type ===
          PREVIEW_MESSAGE.unavailable,
      ),
    ).toBe(false);
    expect(htmlRequests.length).toBeGreaterThan(0);
    expect(htmlRequests.every((request) => !("styling" in request))).toBe(true);
  });
});
