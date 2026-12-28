# Contributing

Set up your machine with [`ONBOARDING.md`](ONBOARDING.md) first. Be respectful, precise and
constructive.

## Reporting problems

**Security issues:** do not open a public issue. Contact the maintainer privately with a
description, steps to reproduce, and the likely impact. Expect a reply within 48 hours.

**Bugs:** include the exact steps, what you expected, what happened, your operating system and app
version, anything in the log console, and the smallest file that shows the problem. Never attach
sensitive flight data.

**Features:** describe the task you are trying to do and why it is hard today, before any solution.

## Making a change

`main` is the only long-lived branch.

1. Branch from `main`, for example `fix/resample-zero-length`.
2. Make the change and add tests for it.
3. Run `npm run check:all`. If you touched the interface, also run `npm run check:e2e`.
4. Update the documents below.
5. Open a pull request to `main`. It is squash-merged once checks pass, and the branch is deleted.

### Commits

Use `<type>(<scope>): <subject>`, for example `fix(parser): merge GGA and RMC for one fix`. Types are
`fix`, `feat`, `refactor`, `perf`, `test`, `docs` and `chore`. Use the body to explain why.

### Code

- Strict TypeScript. Avoid `any`; use `unknown` and narrow it.
- React component files export only components. Do not import `React`.
- Comments explain why, not what.
- Use the logger, not `console.log`.
- Prefer native platform APIs to new packages. Commit lockfile changes.
- Follow the [invariants](.agents/ARCHITECTURE.md#10-invariants). Breaking one is a bug.
- Measure before optimising, with `npm run bench` before and after.

### Which document to update

| Document | Update when |
|---|---|
| `CHANGELOG.md` | Users would notice the change |
| `FEATURE_INVENTORY.md` and `public/user-guide.html` | A control changes. Always both. |
| `README.md` | A format or major capability changes |
| `ROADMAP.md` | An item ships (delete it) or new work is found (add it once) |
| `docs/DECISIONS.md` | A design decision is made or reversed |
| `.agents/ARCHITECTURE.md` | Structure or an invariant changes |

## Versions and releases

The `version` in `package.json` is the only place a version is written. The one exception is the
README's two platform badges, which are pinned to a release tag.

- **Patch** goes up by itself on every commit, through `githooks/pre-commit`.
- **Minor or major** is changed by hand when you want a release: edit `package.json`, reset the patch
  to `0`, and point the README badges at the new tag. `test/release-integrity.ts` fails if they differ.
- **CI adds the tag.** When that commit reaches `main` and passes, `ci.yml` creates the `v<version>`
  tag. A patch-only commit is never tagged.
- **You start the release.** Tagging does not start it: GitHub ignores tags pushed by its own CI. Once
  the tag exists, open **Actions → Release → Run workflow** and choose the `v<version>` **tag**, not
  `main`. Or run:

  ```bash
  gh workflow run release.yml --ref v<version>
  ```

If the hook cannot run, use `node scripts/bump-patch-version.mjs`.

After a release:

1. Check that the Linux and Windows builds finished. macOS is left out unless you tick *Also
   build macOS* or run *Release (macOS)*, because its runners cost ten times as much.
2. Verify `SHA256SUMS.txt`, the SBOMs and the provenance attestations.
3. Review the notes before announcing.

To rebuild one platform for an existing version, push `linux-v<version>`, `win-v<version>` or
`mac-v<version>`. **Never move or delete a published tag.** Fix a bad release with a new version.

## License

Contributions are licensed under the project's [license](LICENSE), AGPL-3.0-only.
