# Dependencies

The Dependencies page reads the root npm manifest and Bundler lockfile. Include the manifests, lockfiles and root tsconfig in the audit's `support` globs so edits change the source digest and receive their own audit record. The root declarations define the comparison scope even in a workspace.

npm versions come from the v2/v3 package-lock packages map. Its transitive count is the number of installed package paths outside the direct root entries. Yarn and pnpm lockfiles supply no resolutions here. Bundler contributes direct names and requirements from DEPENDENCIES and distinct transitive gem names from the locked specs. Multiple locked platform versions leave the direct version unmeasured. Gemfile.lock omits Gemfile groups, so direct gems use the runtime group.

Each npm count is a count of distinct source-role or test-role JS/TS files with a static runtime import or re-export. Support files can supply examples of undeclared imports. The parser skips dynamic imports, require and type-only imports. Unused-looking declarations can be CLIs, plugins or types packages. Follow an example import or check the scripts before changing the manifest. Root tsconfig paths suppress matching aliases. Without a tsconfig, unresolved `@/`, `~/` and `#` aliases have their own list.

## Optional security scans

Use installed local tools and a disposable copy with a fresh SARIF destination for each run. The example scopes describe the exact inputs for a small repository. Replace them with the inventory paths your scanner actually processes. A clean scan can establish zero diagnostics only for its declared scope. Include the lockfile in `support` for OSV findings. Use a locally provisioned OSV vulnerability database and local Semgrep rules in the isolated copy. Keep network access disabled.

```json
{
  "commands": [
    {
      "id": "osv-lock", "argv": ["osv-scanner", "scan", "source", "--offline", "--format", "sarif", "--output", "reports/osv.sarif", "--lockfile", "package-lock.json"],
      "artifacts": ["reports/osv.sarif"], "note": "OSV-Scanner v2, local vulnerability database, root lockfile."
    },
    {
      "id": "gitleaks-source", "argv": ["gitleaks", "dir", "--redact=100", "--report-format", "sarif", "--report-path", "reports/gitleaks.sarif", "src"],
      "artifacts": ["reports/gitleaks.sarif"], "note": "Scan the current source directory with local rules."
    },
    {
      "id": "semgrep-source", "argv": ["semgrep", "scan", "--metrics=off", "--disable-version-check", "--config", "rules/semgrep.yml", "--sarif", "--output", "reports/semgrep.sarif", "src/index.ts"],
      "artifacts": ["reports/semgrep.sarif"], "note": "Local rules for the named TypeScript file."
    }
  ],
  "staticAnalysis": [
    {"run":"osv-lock","format":"sarif","artifact":"reports/osv.sarif","scope":["package-lock.json"]},
    {"run":"gitleaks-source","format":"sarif","artifact":"reports/gitleaks.sarif","scope":["src/index.ts"]},
    {"run":"semgrep-source","format":"sarif","artifact":"reports/semgrep.sarif","scope":["src/index.ts"]}
  ]
}
```

Check tool versions and SARIF output in the isolated copy. The adapter needs explicit inventory paths and valid line numbers. If a tool emits URI base IDs, indexed artifacts or scanner-relative paths, have its configured wrapper resolve them to inventory paths before capture. Preserve the scanner exit code. Repo Lens reports the recorded status and imported findings. A failed command or failed import cannot establish a clean scan. Inspect redaction before retaining a secret scanner's logs and artifacts.

Registry lookups for package existence or last publication date are outside this measurement. Such a lookup would send package names to a third party and would require explicit opt-in.

Declaration files contribute no runtime imports. A value import whose bindings are used only as types still counts because the scanner does not analyze binding use.
