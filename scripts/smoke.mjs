import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { Store } from "../dist/store.js";
import { create } from "../dist/state.js";
import { options } from "../dist/config.js";
const dir = await mkdtemp(join(tmpdir(), "ocpt-smoke-"));
const env = {
	...process.env,
	HOME: dir,
	USERPROFILE: dir,
	APPDATA: dir,
	LOCALAPPDATA: dir,
	XDG_CONFIG_HOME: join(dir, "config"),
	XDG_DATA_HOME: join(dir, "data"),
	XDG_CACHE_HOME: join(dir, "cache"),
	XDG_STATE_HOME: join(dir, "state"),
};
for (const key of Object.keys(env))
	if (key.startsWith("OPENCODE_")) delete env[key];
function host(...args) {
	const output = execFileSync("opencode", ["--standalone", "api", ...args], {
		cwd: dir,
		env,
		encoding: "utf8",
		timeout: 90000,
	});
	return output.trim() ? JSON.parse(output) : null;
}
try {
	const pkg = process.env.OCPT_DEV_SMOKE ? process.cwd() : join(dir, "package");
	if (!process.env.OCPT_DEV_SMOKE) {
		await mkdir(pkg);
		const archive = Object.values(
			JSON.parse(
				execFileSync(
					process.execPath,
					[
						process.env.npm_execpath,
						"pack",
						"--pack-destination",
						dir,
						"--ignore-scripts",
						"--json",
					],
					{ encoding: "utf8" },
				),
			),
		)[0].filename;
		execFileSync("tar", ["-xzf", archive], { cwd: dir });
		execFileSync(
			process.execPath,
			[
				process.env.npm_execpath,
				"install",
				"--omit=dev",
				"--prefer-offline",
				"--ignore-scripts",
				"--no-audit",
				"--no-fund",
			],
			{ cwd: pkg, timeout: 180000 },
		);
	}
	await writeFile(
		join(dir, "opencode.jsonc"),
		JSON.stringify({ plugins: [pkg.replaceAll("\\", "/")] }),
	);
	const session = host("session.create", "-d", "{}");
	const id = session.id ?? session.data?.id;
	assert.ok(id);
	console.log("PASS standalone session created");
	const store = new Store(dir, "", join(dir, ".ocpt"));
	await store.write((tasks) =>
		tasks.push(
			create(id, { objective: "Check plugin restart" }, options.parse({})),
		),
	);
	const invoke = (text) =>
		host(
			"session.command",
			"--param",
			`sessionID=${id}`,
			"-d",
			JSON.stringify({ name: "ocpt", text }),
		);
	invoke("disable AgentScope");
	assert.equal((await store.load()).tasks[0].status, "WAITING");
	console.log(
		"PASS registered command recovered interrupted task on standalone host",
	);
	const scope = "Check checkout totals. ".repeat(60);
	invoke(`amend ${scope}`);
	const amended = (await store.load()).tasks[0];
	assert.equal(amended.spec?.text, scope.trim());
	assert.equal(amended.plan.length, 3);
	assert.equal(amended.status, "WAITING");
	console.log(
		"PASS long objective amended and planned without starting a model turn",
	);
	invoke("stop");
	assert.equal((await store.load()).tasks[0].status, "CANCELLED");
	console.log(
		"PASS a fresh server process cancelled the same task without model generation",
	);
} finally {
	await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
