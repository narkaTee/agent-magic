import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ctx, fakePi, loadComponent } from "./helpers.mjs";

const { default: register } = await loadComponent("index");

async function registeredTools(session = ctx) {
	const tools = new Map();
	let start;
	register({
		on(event, handler) {
			assert.equal(event, "session_start");
			start = handler;
		},
		registerCommand() {},
		registerTool(tool) {
			tools.set(tool.name, tool);
		},
	});
	await start?.({ type: "session_start" }, session);
	return tools;
}

async function agentFixture(t) {
	const root = await mkdtemp(join(tmpdir(), "agent-magic-roster-"));
	const home = process.env.HOME;
	process.env.HOME = join(root, "home");
	t.after(async () => {
		if (home === undefined) delete process.env.HOME;
		else process.env.HOME = home;
		await rm(root, { recursive: true, force: true });
	});
	const cwd = join(root, "project");
	const directory = join(cwd, ".pi", "agents");
	await mkdir(directory, { recursive: true });
	await writeFile(
		join(directory, "reviewer.md"),
		"---\nname: reviewer\ndescription: Review a bounded change.\ntools: read, grep\n---\nReport verified findings.\n",
	);
	return { ...ctx, cwd };
}

test("only Scout is registered without eligible named agents", async (t) => {
	const session = await agentFixture(t);
	const tools = await registeredTools(session);
	assert.deepEqual([...tools.keys()], ["scout"]);
});

test("a trusted project agent enables subagent and uses the shared runner", async (t) => {
	await fakePi(t);
	const session = { ...(await agentFixture(t)), isProjectTrusted: () => true };
	const tools = await registeredTools(session);
	assert.deepEqual([...tools.keys()], ["scout", "subagent"]);
	const tool = tools.get("subagent");
	assert.match(tool.description, /reviewer \(project\)/);
	const result = await tool.execute(
		"id",
		{ agent: "reviewer", task: "Check this diff" },
		undefined,
		undefined,
		session,
	);
	assert.equal(result.isError, false);
	const { args, nested } = JSON.parse(result.content[0].text);
	assert.equal(args[args.indexOf("--tools") + 1], "read,grep");
	assert.equal(nested, "1");
});
