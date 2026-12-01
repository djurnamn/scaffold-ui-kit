import { defineTemplate } from "@js-template-engine/types";

// `passthrough` makes the button the component's root surface, so a consumer's
// other attributes and event listeners, such as `disabled` or a click handler,
// land on it. The `naming` key names the button as the component itself, which
// SUIT CSS writes as the class `Button`, with the node's style object as its
// rule. Each value of the `variant` prop is an arm under `variants`, which adds
// its modifier, `Button--primary` or `Button--secondary`, while the prop has
// that value, with the arm's style as the rule of that class.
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
              style: { backgroundColor: "#4f46e5", color: "#ffffff" },
            },
            secondary: {
              style: { backgroundColor: "#e5e7eb", color: "#111827" },
            },
          },
        },
      ],
      children: [{ type: "text", expression: "label" }],
    },
  ],
});
