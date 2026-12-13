# Releasing

`@usesimpler/psst` is published to npm by the [Release workflow](.github/workflows/release.yml) whenever a `v*` tag is pushed. It authenticates with [npm trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC), so no npm token is stored in GitHub, and every version carries a [provenance attestation](https://docs.npmjs.com/generating-provenance-statements).

## Cutting a release

From an up-to-date `main` with green CI:

```sh
npm version patch   # or minor / major / prerelease --preid beta
git push --follow-tags
```

`npm version` bumps `package.json` and the lockfile, commits the change, and creates the matching `vX.Y.Z` tag. Pushing the tag starts the workflow. The workflow:

1. checks that the tag matches the `package.json` version,
2. runs typecheck, tests and build (via `prepublishOnly`),
3. publishes to npm. A prerelease version such as `0.2.0-beta.1` goes to the `next` dist-tag, and everything else goes to `latest`.
4. creates a GitHub release with generated notes.

To see what would ship without publishing, run `npm pack --dry-run`.

## One-time setup

Trusted publishing can only be configured for a package that already exists on npm, so the first version is published by hand.

1. **Make sure the `usesimpler` npm org exists** and that your npm account can publish to it.
2. **Publish the first version locally:**
   ```sh
   npm login
   npm run build   # dist/cli.js must exist before publish, or npm drops the `psst` bin
   npm publish --provenance=false
   ```
   Provenance can only be generated in CI, so it's turned off for this one manual publish. `prepublishOnly` still runs the checks.
3. **Configure the trusted publisher** on npmjs.com under *@usesimpler/psst → Settings → Trusted publishing → GitHub Actions*:
   - Organization or user: `usesimpler`
   - Repository: `psst`
   - Workflow filename: `release.yml`
   - Environment: `npm`
4. **Lock down tokens.** On the same settings page, set *Publishing access* to "Require two-factor authentication and disallow tokens". Trusted publishing still works with this setting.
5. **Create the `npm` environment** in GitHub under *Settings → Environments*. You can add required reviewers or restrict it to `v*` tags if you want a manual gate before each publish.

After that, every release goes through `npm version` and `git push --follow-tags`.
