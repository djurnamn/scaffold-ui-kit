// A compound's root, which the utility styling leaves out
// (`stylings.utility.exclude`), its part going with it.
export default {
  type: "component",
  name: "Menu",
  parts: ["MenuItem"],
  children: [
    {
      type: "element",
      tag: "ul",
      naming: { component: "menu" },
      children: [{ type: "slot" }],
    },
  ],
};
