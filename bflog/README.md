# bflog

A fast analyzer for Git checkouts. Repo Lens runs it for you. You can also run it by itself:

```text
bflog                      hardest functions and repeated code in this repository
bflog flog --top 50 PATH   hardest functions
bflog flay --mass 40 PATH  repeated code, smallest copy 40 tokens
bflog unused PATH          functions, classes, constants, types and files nothing uses
bflog calls PATH           Ruby calls that cannot work
bflog inputs PATH          Ruby code that trusts a value from a request
bflog purity PATH          which functions only calculate, and which reach outside
bflog deps PATH            how files depend on each other
bflog paths PATH           objects that many files reach through
bflog cohesion PATH        classes with methods that share nothing with the rest
```

Add `--json` for other tools. `unused`, `deps`, `paths` and `cohesion` take `--since main` to list only what a change adds.

## Building

It is written in [Blood](https://github.com/anomalyco/blood) 0.0.19. In this folder:

```text
blood pkg fetch
blood test
blood build --release -o bflog
```

Put the program on your PATH, or name it in the audit's JSON file as `"bflog": "/path/to/bflog"`.
