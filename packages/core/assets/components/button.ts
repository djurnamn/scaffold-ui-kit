import { defineTemplate } from "@js-template-engine/types";

// `passthrough` makes the button the component's root surface, so a consumer's
// other attributes and event listeners, such as `disabled` or a click handler,
// land on it. The button's rules are a style object on the node. Each value of
// the `variant` prop is an arm under `variants`, which adds a modifier class
// while the prop has that value, with the arm's style as the rule of that
// class. The `naming` key names the button as the component itself, which a
// naming convention such as BEM writes as a class, and the Tailwind override
// block takes effect when the kit configures that styling extension; both are
// ignored otherwise. The literal classes, the node's and each arm's, are what
// a kit without BEM renders; under BEM the names are written as the same
// classes, and the duplicates are dropped.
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
      attributes: {
        class: ["button"],
        type: "button",
        style: {
          cursor: "pointer",
          border: "none",
          borderRadius: "4px",
          padding: "0.5rem 1rem",
        },
      },
      naming: {},
      variants: [
        {
          prop: "variant",
          values: {
            primary: {
              class: ["button--primary"],
              style: { backgroundColor: "#4f46e5", color: "#ffffff" },
            },
            secondary: {
              class: ["button--secondary"],
              style: { backgroundColor: "#e5e7eb", color: "#111827" },
            },
          },
        },
      ],
      extensions: {
        tailwind: { classes: ["rounded", "px-4", "py-2"] },
      },
      children: [{ type: "text", expression: "label" }],
    },
  ],
});
