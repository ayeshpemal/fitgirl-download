# Repository Agent Instructions

## Versioning & Releases

This project uses **Semantic Versioning (`MAJOR.MINOR.PATCH`)** in `package.json` (`"version"`), paired with an automated GitHub Actions release pipeline (`.github/workflows/release.yml`).

### How Releases Work
- Every push to `master` builds both **Windows** (`.exe` portable) and **Linux** (`.AppImage` and `.deb`).
- The workflow reads `"version"` from `package.json` and checks whether the Git tag `v<version>` already exists on `origin`.
- **If `v<version>` is new**, it automatically creates a GitHub Release with both Windows and Linux binaries attached.
- **If `v<version>` already exists**, it skips creating a release (build verification still runs).

### Rules for Agents Modifying the Codebase
1. **Always consider whether your change requires a version bump** in `package.json`:
   - **Bump `PATCH`** (`0.1.0` -> `0.1.1`) for bug fixes, UI polish, performance tweaks, or minor behavioral fixes.
   - **Bump `MINOR`** (`0.1.1` -> `0.2.0`) for new user-facing features or new settings/capabilities that remain backward-compatible.
   - **Bump `MAJOR`** (`0.2.0` -> `1.0.0`) for breaking changes (such as incompatible `queue.json` or settings schemas) or major release milestones.
   - **Do NOT bump** for documentation-only (`README.md`, `AGENTS.md`), CI/workflow-only, or purely internal non-functional edits unless the user asks for a release.
2. **Keep version references in sync**:
   - Prefer `npm version <patch|minor|major> --no-git-tag-version` (or update both `package.json` and `package-lock.json` consistently).
   - If the `MAJOR.MINOR` version changes, update the sidebar label in `src/renderer/index.html` (`.brand-version`) to match.
3. **Mention the version status** in your final summary when you bump (or intentionally leave unchanged) `package.json` `"version"`.

