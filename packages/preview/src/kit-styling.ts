// The kit's styling with what its build loads: the Tailwind compiler the
// kit's `tailwind.compiler` asks for.

import {
  loadTailwindCompiler,
  type TailwindCompiler,
} from "@js-template-engine/extension-tailwind";
import type { KitStyling, PreviewContext } from "./context.js";

/** What the styling of a kit is loaded from. */
type StylingSource = Pick<PreviewContext, "styling" | "kitRoot">;

/** The Tailwind compiler of each kit, loaded once. */
const tailwindCompilers = new WeakMap<
  StylingSource,
  Promise<TailwindCompiler>
>();

/**
 * The kit's styling as the kit's build has it: as the context reads it,
 * with the Tailwind compiler the kit's `tailwind.compiler` asks for loaded
 * from the kit, once per context. The html source converts through it, so
 * the markup's styles are the ones the build converts to, a style's theme
 * variables become the utilities the build writes under `convertStyles`,
 * and the sibling stylesheets are attached by the classes the build gives
 * the nodes.
 *
 * @param context - The preview context of the kit.
 * @returns The styling, with `tailwind.compiler` set where the kit asks
 *   for one.
 */
export async function loadedStylingOf(
  context: StylingSource,
): Promise<KitStyling> {
  const requested = context.styling.tailwindCompiler;
  if (requested === undefined) {
    return context.styling;
  }
  let loading = tailwindCompilers.get(context);
  if (loading === undefined) {
    loading = loadTailwindCompiler({
      base: context.kitRoot,
      theme: requested === true ? undefined : requested.theme,
      darkSelector: context.styling.tailwind?.darkSelector,
      ...(requested !== true && requested.preflightReset === true
        ? { preflightReset: true }
        : {}),
    });
    tailwindCompilers.set(context, loading);
  }
  return {
    ...context.styling,
    tailwind: { ...context.styling.tailwind, compiler: await loading },
  };
}
