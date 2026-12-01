import { createRenderer } from '@scaffold-ui-kit/testing/render';

export const renderer = createRenderer({
  react: async (name) =>
    (await import(`../dist/semantic/react/${name}.tsx`))[name],
  vue: async (name) =>
    (await import(`../dist/semantic/vue/${name}.vue`)).default,
  svelte: async (name) =>
    (await import(`../dist/semantic/svelte/${name}.svelte`)).default,
});
