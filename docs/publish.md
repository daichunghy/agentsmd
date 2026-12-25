# How to publish

Releases publish from GitHub Actions with npm
[trusted publishing](https://docs.npmjs.com/trusted-publishers), so there is no
token to store.

## Once

On npmjs.com open the `@daichunghy/agentsmd` package, then
**Settings → Trusted publisher → GitHub Actions**:

| Field | Value |
| --- | --- |
| Organization or user | `daichunghy` |
| Repository | `agentsmd` |
| Workflow filename | `publish.yml` |
| Allowed actions | `npm publish` |

## Each release

1. Set the version in `package.json` and `src/version.ts`, update the
   changelog, run `npm run verify`.
2. Merge to `main`.
3. Publish a GitHub release with a new tag `vX.Y.Z`. The tag starts the
   publish workflow.
