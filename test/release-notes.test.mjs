import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { extractReleaseNotes } from "../scripts/release-notes.mjs";

const VALID_SAMPLE = `# Changelog

## [0.6.0] - 2026-12-20

### Highlights

This release adds interactive keyboard shortcuts for Mission Control and improves sidebar readability across narrow terminal widths so operators can track plans effortlessly.

### What's New

- **Keyboard Navigation:** Press 1-5 inside Mission Control to switch directly between Plan, Brain, Specialists, Telemetry, and History views.
- **Narrow Sidebar Layout:** Automatically condenses metadata rows below 30 columns to prevent truncation of cycle counters.
- **Release Check Script:** Validates that every tagged release includes clear, structured human-readable release notes.

### Upgrade & Install

Update with \`git pull && npm ci --ignore-scripts && npm run build\`, then run \`/reload\` in OpenCode.

---

## [0.5.0] - 2026-12-16

### Highlights

Older release summary that stays separate from 0.6.0 extraction.
`;

test("extractReleaseNotes extracts a detailed release section cleanly without bleeding into older versions", () => {
	const result = extractReleaseNotes(VALID_SAMPLE, "0.6.0");
	assert.equal(result.version, "0.6.0");
	assert.equal(result.date, "2026-12-20");
	assert.match(result.markdown, /### Highlights/);
	assert.match(result.markdown, /Keyboard Navigation/);
	assert.match(result.markdown, /### Upgrade & Install/);
	assert.doesNotMatch(result.markdown, /0\.5\.0/);
});

test("extractReleaseNotes rejects missing versions, placeholders, brief highlights, thin details, and missing upgrade notes", () => {
	assert.throws(
		() => extractReleaseNotes(VALID_SAMPLE, "9.9.9"),
		/missing a release heading/,
	);

	assert.throws(
		() =>
			extractReleaseNotes(
				`## [0.6.1] - 2026-12-21\n\n### Highlights\n\nTODO fill in release highlights before publishing.\n\n### What's New\n\n- Added a feature that is long enough to pass bullet length.\n- Added another feature that is long enough to pass bullet length.\n- Added a third feature that is long enough to pass bullet length.\n\n### Upgrade & Install\n\nUpdate with npm ci and npm run build then reload OpenCode.\n`,
				"0.6.1",
			),
		/placeholder text/,
	);

	assert.throws(
		() =>
			extractReleaseNotes(
				`## [0.6.2] - 2026-12-21\n\n### Highlights\n\nShort note.\n\n### Fixed\n\n- Fixed one small bug.\n\n### Upgrade & Install\n\nUpdate.\n`,
				"0.6.2",
			),
		/Highlights[\s\S]*at least 3 descriptive bullet points[\s\S]*Upgrade & Install/,
	);
});

test("repository CHANGELOG.md passes strict release-notes validation for current package.json version", async () => {
	const pkg = JSON.parse(await readFile("package.json", "utf8"));
	const changelog = await readFile("CHANGELOG.md", "utf8");
	const result = extractReleaseNotes(changelog, pkg.version);
	assert.equal(result.version, pkg.version);
	assert.ok(result.body.length > 500);
});
