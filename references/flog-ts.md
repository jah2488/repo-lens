# Flog TS scoring, version 1

Flog TS is an explainable TypeScript/JavaScript adaptation inspired by [Seattle.rb Flog](https://github.com/seattlerb/flog/blob/master/lib/flog.rb). It reuses TypeScript's syntax tree. Scores have their own units and must not be compared numerically with Ruby Flog.

The score is `sqrt(assignments² + branches² + calls²)`. Each contribution is `base weight × (1 + 0.1 × control depth + 0.2 × call depth)`. Component totals sum contributions before computing the magnitude. Only presentation rounds numbers.

- Assignments: initialized variable bindings, assignment/update expressions, loop bindings, parameter defaults and constructor parameter properties. Each destructured target counts separately. A plain parameter or uninitialized local contributes zero.
- Branches: if/ternary, loops, switch cases/default, catch, logical operators, nullish fallback, optional-chain guards, and await/yield suspension. Weight 1. Controlled children gain one level of control depth. Else-if remains nested. Parameter/destructuring fallback contributes one branch.
- Calls: ordinary calls, construction, tagged templates and runtime operators have weight 1. Call receiver/argument expressions gain one level of call depth. Numeric literals other than 0 and -1 weigh 0.25, following Flog's numeric-literal heuristic. Property reads, strings, object/array creation and return statements have no intrinsic cost.

Assignments and conditions count their operator once in their own category. A compound assignment or update also counts its operation. Loop children, control bodies and short-circuit right operands gain control depth; binding defaults, suspension and optional-chain guards do not independently add depth. Await/yield record a suspension point, not an extra independent execution path. A switch discriminator is visited once; each case/default adds a branch. JSX markup itself has no cost, but embedded expressions do. Type annotations, interfaces, type aliases, assertions and generic arguments add no cost; executable operands of assertions still count.

Each function is independent: nested function bodies/defaults never inflate their enclosing function. Default parameter expressions belong to the function being called. Non-function module/class initialization is outside this per-function metric. Property access can hide getters and operators can invoke coercion; the metric does not resolve those runtime effects. It is a syntactic heuristic, not a proof of testability, defect likelihood or semantic complexity.

Catch binding defaults and computed keys execute at the catch body's control depth. Plain catch bindings add no assignment; a default adds its binding assignment and fallback branch, plus the initializer's operations. Nested functions in defaults retain independent scores.

Weights are a transparent initial policy. No universal good/bad threshold is claimed. Compare functions within this scoring version, inspect contributions, and combine the result with churn, coverage and source review. Recalibrating weights requires a new version.

Reach for the CLI when reviewing a file or feeding another report. From the project directory:

```sh
node scripts/flog-ts.mts src/example.ts
node scripts/flog-ts.mts --json src/example.ts
```

The CLI accepts explicit files, reports parse/read errors with a nonzero exit, and never edits source. JSON includes the scoring version, component totals, source ranges and every contribution. Check a score by summing contribution points per category and taking the magnitude; source columns are one-based, end positions exclusive, and physical lines follow newline characters.
