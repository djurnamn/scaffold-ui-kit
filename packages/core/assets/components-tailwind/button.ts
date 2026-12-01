import { defineTemplate } from "@js-template-engine/types";

// `passthrough` makes the button the component's root surface, so a consumer's
// other attributes and event listeners, such as `disabled` or a click handler,
// land on it. Its look is Tailwind utilities and there is no style block:
// Tailwind's build generates the CSS from the classes. The utilities every
// button has sit on the node, and each value of the `variant` prop is an arm
// under `variants` whose utilities apply while the prop has that value. The
// `naming` key names the button as the component itself, which takes effect
// when the kit also configures a naming convention such as BEM, adding each
// arm's modifier class, and is ignored otherwise.
export default defineTemplate({
  type: "component",
  name: "Button",
  description: "A button with a text label, in a primary or secondary style.",
  props: {
    label: {
      type: "string",
      default: "Button",
      description: "The button text.",
    },
    variant: {
      type: "'primary' | 'secondary'",
      default: "primary",
      description: "The visual style.",
    },
  },
  children: [
    {
      type: "element",
      tag: "button",
      passthrough: true,
      attributes: { type: "button" },
      naming: {},
      variants: [
        {
          prop: "variant",
          values: {
            primary: {
              extensions: {
                tailwind: { classes: ["bg-indigo-600", "text-white"] },
              },
            },
            secondary: {
              extensions: {
                tailwind: { classes: ["bg-gray-200", "text-gray-900"] },
              },
            },
          },
        },
      ],
      extensions: {
        tailwind: {
          classes: ["cursor-pointer", "rounded", "px-4", "py-2"],
        },
      },
      children: [{ type: "text", expression: "label" }],
    },
  ],
});
