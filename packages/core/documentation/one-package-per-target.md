# One package per target

Part of the [scaffold-ui-kit](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/README.md) documentation.


A kit is one package by default, with every target under a subpath
(`my-ui-kit/react`, `my-ui-kit/vue`). Its `package.json` cannot say what a
consumer of one framework needs, so it can list each framework only as an
optional peer. `packages` builds each scripted target into a package of
its own instead, beside a package that holds the stylesheets:

<!-- example: scaffold-packages-configuration -->
```ts
import { defineKit } from 'scaffold-ui-kit';

export default defineKit({
  name: 'acme',
  targets: ['react', 'vue', 'svelte'],
  styling: ['bem'],
  stylesheetPlacement: 'separate-file',
  stylingLanguage: 'scss',
  stylesheetLink: 'both',
  loadPaths: ['../styles/src'],
  packages: {
    react: { name: '@acme/react', directory: '../react' },
    vue: { name: '@acme/vue', directory: '../vue' },
    svelte: { name: '@acme/svelte', directory: '../svelte' },
    styles: { name: '@acme/styles', directory: '../styles' },
  },
  add: {
    shared: [
      { name: 'scripts', source: 'src/scripts' },
      { name: 'styles', source: '../styles/src/styles' },
    ],
  },
});
```

The package names are any names: `@acme/react`, `acme-react` and
`acme-ui-react` all work. Each directory is relative to the kit root, and no
two may overlap. The kit root, where the configuration and the templates
live, stays a package of its own (`@acme/core`, say): the framework-free
modules the components import, such as scripts and configuration. `name` is
the kit's name, which its consumers' settings file and commands take.

The build then:

- writes each target's components, barrels and linked modules into its
  package's `dist/`, and nothing into the kit root's `dist/`;
- writes every component stylesheet into the styles package: once, into
  `compiledStylesheetDirectory` beside its compiled CSS, when every target
  emits it the same, else into `dist/<target>/` there, where each target's
  `_index.scss` or `_index.css` goes too, with a `_layer-order.scss` in each directory that
  gets a sheet under a `stylingLayer` with an `order`;
- links each linked module to its compiled stylesheet by the specifier the
  styles package's `exports` publish it under
  (`import '@acme/styles/stylesheets/Button.css'`), and fails, suggesting
  the export, when none reaches it;
- writes the fields of each target package's `package.json` it owns:
  `exports` (the barrel and each component under `./<Name>`; under
  `stylesheetLink: 'both'`, `./<Name>` is the linked module and the unlinked
  barrel and components sit under `./unlinked`), `files`, `type`,
  `sideEffects`, `bin`,
  `dependencies`, `peerDependencies`, and the version, which is the kit
  root's. Every other field is the kit author's and kept, and a missing
  `package.json` is created;
- writes a manifest and the consumer command into each target package, so a
  consumer runs `npx @acme/react add button` with no target to choose. The
  command is named `<kit>-<target>` (`acme-react`), so two installed
  targets never take each other's.

A target package depends on the kit root's package at its exact version and
on every other package its components import, at the range the kit root's
`package.json` lists for it (in `dependencies`, `devDependencies` or
`peerDependencies`); an import it does not list fails the build. The
[`naming.ts`](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/README.md#spelling-classes-in-a-driver)
the build writes into a target package's `dist` when a driver there imports
it makes `use-bem` or `use-suit` a dependency of that package. A target package's peers
are its framework, at the range the generated components need (React 19,
Vue 3.5, Svelte 5, or Svelte 5.20 in runes mode), and the styles package at
the exact version, so one copy of the stylesheets is installed beside every
target. A target's own `dependencies` and `peerDependencies` take
precedence:

<!-- example: scaffold-packages-target -->
```ts
react: {
  name: '@acme/react',
  directory: '../react',
  dependencies: { '@zag-js/react': '1.44.0' },
},
```

A `workspace:` range already written for another package of the kit is
kept, for a workspace whose package manager links them that way. The styles
package's own `sideEffects` has to keep its stylesheets, or a bundler drops
the linked modules' stylesheet imports; the build fails on one that leaves
them out.

The kit root's and the styles package's `package.json` are written by hand:
their `exports` publish the shared modules and stylesheets, and the build
checks that every piece a consumer can leave in a package is reached, as it
does for a single package, and that each package's `files` publishes what
the target packages point at. A target's stylesheet index sits in the
styles package's `dist/<target>/`, which those exports don't reach unless
the author adds one: `"./react/_index.css": "./dist/react/_index.css"`, or
`"./*/_index.css": "./dist/*/_index.css"` for every target, publishes it as
`@acme/styles/react/_index.css`. A shared module's `source` and a load path
may lie in any of the packages. `packages` covers the scripted targets: it
needs `stylesheetLink` of `both` or `none`, and a kit with the `html` target
stays one package. Every target places its stylesheets `separate-file`,
since the styles package holds them: a kit built into packages takes that
placement for any target nothing places, and a target placed `in-file` or
`inline` is an error naming it.
