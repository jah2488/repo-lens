# Upkeep evidence

## Architecture

Use the four sections to follow links and inspect source. Repository counts include files outside the audit. Only audited source paths open. A skipped file has no measurement for that command. The numbers do not predict bugs.

## Files nothing imports

Dead code lists scanned source files for which the import skeleton found no resolved static runtime import from another inventory file. A test or support file can supply the import. Declaration files supply no runtime imports. Explicit type-only imports and self-imports do not count. A value import used only as a type still counts because the scanner does not analyze binding use. Each candidate links to its file and shows commits in the churn window and line coverage from a completed coverage run, when available.

The collector excludes entry points named by the root package manifest's main, module and bin fields, string leaves in nested exports, and literal inventory paths appearing as whitespace-delimited tokens in script commands. The entries setting adds root-relative globs for framework or build entry points. The page counts distinct excluded entry points among scanned source files. A missing or unreadable manifest contributes no entries and appears in Evidence.

A whole quoted string in another inventory file also identifies an entry point when its value equals the full source path relative to the repository root. This includes build scripts that read a file by path. Import and export specifiers and literals in declaration files cannot establish an entry point. The page shows how many entries have this reason. Multiple references to one file count once in the total.

Unsupported source languages and JS/TS syntax errors appear as unscanned. An entirely unscanned scope has no reading. The skeleton skips dynamic import(), JavaScript require() and path aliases. It recognizes literal Ruby require_relative calls. Importing through a re-export barrel counts as an import of the barrel only. Frameworks and build tools can load files directly. Files referenced only from HTML or configuration can appear as candidates.

Unused code groups bflog findings by “Nothing uses it”, “Only tests use it” and “Check by hand”. Expand a file to jump to a declaration. Other unused-exports checks appear alongside them. Verify callers and entry points before recommending removal.

## Documentation claims

The docs setting selects working-tree documents relative to the project root, including documents outside the audited inventory. Evidence counts recognized claims and lists each unresolved claim with its document and physical line. Source buttons open documents in the inventory.

- **Paths.** A single-backticked token outside a fence qualifies when it contains a slash or ends in a file extension. Spaces, URLs, absolute paths, globs containing an asterisk, opening brace or question mark, and placeholders containing angle brackets or a dollar sign are excluded. Tokens beginning with an at sign or containing a colon before the first slash are skipped. After removing a leading ./ and a trailing line annotation or slash, the token must equal a Git-tracked path or a directory containing one. Paths are relative to the repository root.
  A bare untracked filename ending in .json, .html, .css, .js, .log or .lock is excluded. The checker also excludes a dotted numeric address, localhost, extensionless tokens containing an opening square bracket or a double quote, and extensionless word/word tokens such as branch names unless the tracked paths contain the name or its directory contents.
- **Package scripts.** Inline code and fenced command lines can name npm run NAME, pnpm NAME, yarn NAME, and their explicit run forms. The checker looks up the literal name in the root manifest. Bare pnpm and yarn install, add, ci, init, exec, dlx, publish, link and why commands are skipped. Explicit npm run test counts when the manifest defines test. A missing or unreadable manifest contributes no script claims.
- **Make targets.** A literal make NAME command in the same positions resolves against explicit targets declared in the root Makefile. An absent Makefile contributes no target claims. Variable expansion, included makefiles and implicit rules are outside the check.

Prose, paths in fenced examples, and other command forms receive no verdict. Evidence counts single-backticked path-like tokens excluded by these rules or by docsIgnore. A document with no checked claims has an unmeasured ledger reading. With no checked claims across documents, the documentation gate skips. An audit with no matching document has no documentation reading. The path check uses the Git index, so a working-tree file waiting to be added can have an unresolved reference.

Set the optional `docsIgnore` array in the audit config to skip claim text matching a glob. For example, `"docsIgnore": ["generated/**", "npm run example-*"]` excludes generated path mentions and those example package commands.
