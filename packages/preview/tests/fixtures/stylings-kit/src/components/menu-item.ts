// The part of Menu, left out of the utility styling with its root.
export default {
  type: "component",
  name: "MenuItem",
  children: [
    {
      type: "element",
      tag: "li",
      naming: { component: "menu", part: "item" },
      children: [{ type: "slot" }],
    },
  ],
};
