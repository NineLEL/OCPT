import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const PLACEHOLDER_RE = /\b(?:TODO|TBD|FIXME|WIP|coming soon|placeholder)\b/i;
const DETAIL_HEADINGS = new Set([
	"what's new",
	"added",
	"improved",
	"changed",
	"fixed",
	"removed",
	"security",
	"breaking changes",
]);
const UPGRADE_HEADINGS = new Set([
	"upgrade & install",
	"upgrade and install",
	"upgrade",
	"install & upgrade",
	"compatibility & upgrade",
	"compatibility",
]);

function escapeRegExp(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function splitSubsections(sectionBody) {
	const subsections = new Map();
	const lines = sectionBody.split(/\r?\n/);
	let current = null;
	let buffer = [];

	const flush = () => {
		if (current !== null) {
			subsections.set(current, buffer.join("\n").trim());
		}
	};

	for (const line of lines) {
		const match = line.match(/^###\s+(.+?)\s*$/);
		if (match) {
			flush();
			current = match[1].toLowerCase();
			buffer = [];
		} else if (current !== null) {
			buffer.push(line);
		}
	}
	flush();
	return subsections;
}

export function extractReleaseNotes(changelogText, rawVersion) {
	const version = String(rawVersion ?? "")
		.replace(/^v/, "")
		.trim();
	if (!SEMVER_RE.test(version)) {
		throw new Error(`Invalid semantic version: "${rawVersion}"`);
	}

	const headingRe = new RegExp(
		`^##\\s+\\[${escapeRegExp(version)}\\]\\s+-\\s+(\\d{4}-\\d{2}-\\d{2})\\s*$`,
		"m",
	);
	const match = headingRe.exec(changelogText);
	if (!match) {
		throw new Error(
			`CHANGELOG.md is missing a release heading for version ${version}. Expected: "## [${version}] - YYYY-MM-DD"`,
		);
	}

	const date = match[1];
	const afterHeading = changelogText.slice(match.index + match[0].length);
	const nextRelease = afterHeading.search(/^##\s+\[/m);
	const rawBody =
		nextRelease === -1 ? afterHeading : afterHeading.slice(0, nextRelease);
	const body = rawBody.replace(/\n---\s*$/, "").trim();

	const errors = [];
	if (!body) {
		errors.push(`Release section for ${version} is empty.`);
	}

	const placeholderMatch = PLACEHOLDER_RE.exec(body);
	if (placeholderMatch) {
		errors.push(
			`Release section for ${version} contains placeholder text ("${placeholderMatch[0]}"). Replace placeholders with clear user-facing notes.`,
		);
	}

	const subsections = splitSubsections(body);

	const highlights = subsections.get("highlights");
	if (!highlights) {
		errors.push(
			`Release section for ${version} must include a "### Highlights" subsection explaining what changed in plain language.`,
		);
	} else if (highlights.replace(/\s+/g, " ").length < 60) {
		errors.push(
			`"### Highlights" for ${version} is too brief (${highlights.length} chars; require at least 60 chars).`,
		);
	}

	let detailSectionCount = 0;
	let detailedBullets = 0;
	let detailChars = 0;

	for (const [heading, content] of subsections.entries()) {
		if (!DETAIL_HEADINGS.has(heading)) continue;
		detailSectionCount++;
		detailChars += content.replace(/\s+/g, " ").length;
		for (const line of content.split(/\r?\n/)) {
			const bullet = line.match(/^\s*[-*]\s+(.+)$/);
			if (bullet && bullet[1].trim().length >= 20) {
				detailedBullets++;
			}
		}
	}

	if (detailSectionCount === 0) {
		errors.push(
			`Release section for ${version} must include at least one detail subsection (e.g., "### What's New", "### Improved", "### Fixed", or "### Breaking Changes").`,
		);
	} else {
		if (detailedBullets < 3) {
			errors.push(
				`Release section for ${version} needs at least 3 descriptive bullet points (>=20 chars each) across change sections (found ${detailedBullets}).`,
			);
		}
		if (detailChars < 200) {
			errors.push(
				`Release details for ${version} are too short (${detailChars} chars; require at least 200 chars) to be a clear, detailed release changelog.`,
			);
		}
	}

	let upgradeContent = "";
	for (const [heading, content] of subsections.entries()) {
		if (UPGRADE_HEADINGS.has(heading)) {
			upgradeContent = content;
			break;
		}
	}
	if (!upgradeContent || upgradeContent.replace(/\s+/g, " ").length < 40) {
		errors.push(
			`Release section for ${version} must include an "### Upgrade & Install" subsection with clear install/update guidance (>=40 chars).`,
		);
	}

	if (errors.length > 0) {
		throw new Error(
			`Changelog validation failed for v${version}:\n${errors.map((e) => `  - ${e}`).join("\n")}`,
		);
	}

	const heading = `## [${version}] - ${date}`;
	const markdown = `${body}\n`;
	return { version, date, heading, body, markdown };
}

function parseArgs(argv) {
	const opts = {
		changelog: "CHANGELOG.md",
		packageFile: "package.json",
		version: "",
		tag: "",
		out: "",
	};
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--changelog") opts.changelog = argv[++i] ?? opts.changelog;
		else if (arg === "--package")
			opts.packageFile = argv[++i] ?? opts.packageFile;
		else if (arg === "--version") opts.version = argv[++i] ?? "";
		else if (arg === "--tag") opts.tag = argv[++i] ?? "";
		else if (arg === "--out") opts.out = argv[++i] ?? "";
		else if (arg === "--check") continue;
		else throw new Error(`Unknown option: ${arg}`);
	}
	return opts;
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	const pkg = JSON.parse(await readFile(resolve(opts.packageFile), "utf8"));
	const pkgVersion = String(pkg.version ?? "").trim();
	const version = (opts.version || pkgVersion).replace(/^v/, "");

	if (!version) {
		throw new Error("Could not determine package version.");
	}
	if (opts.version && version !== pkgVersion) {
		throw new Error(
			`Requested version (${version}) does not match ${opts.packageFile} (${pkgVersion}).`,
		);
	}
	if (opts.tag) {
		const expectedTag = `v${version}`;
		if (opts.tag !== expectedTag) {
			throw new Error(
				`Git tag (${opts.tag}) does not match package.json version (${expectedTag}).`,
			);
		}
	}

	const changelogText = await readFile(resolve(opts.changelog), "utf8");
	const result = extractReleaseNotes(changelogText, version);

	if (opts.out) {
		await writeFile(resolve(opts.out), result.markdown, "utf8");
	}
	console.log(
		`OK: Verified detailed changelog for v${result.version} (${result.date}, ${result.body.length} chars).`,
	);
}

const isEntrypoint =
	process.argv[1] &&
	resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
	main().catch((err) => {
		console.error(err instanceof Error ? err.message : String(err));
		process.exitCode = 1;
	});
}
