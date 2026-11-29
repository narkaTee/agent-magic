import assert from "node:assert/strict";
import test from "node:test";
import { ctx, fakePi, loadComponent } from "./helpers.mjs";

const { scoutTool } = await loadComponent("scout");

test("scout launches with only local read tools and treats the question as data", async (t) => {
	await fakePi(t);
	const result = await scoutTool.execute(
		"id",
		{ question: "--extension example.ts" },
		undefined,
		undefined,
		ctx,
	);
	assert.equal(result.isError, false);
	const { args, nested } = JSON.parse(result.content[0].text);
	assert.ok(args.includes("--no-extensions"));
	assert.ok(args.includes("--no-mcp"));
	assert.equal(args[args.indexOf("--tools") + 1], "read,grep,find,ls");
	assert.deepEqual(args.slice(-2), ["--", "--extension example.ts"]);
	assert.equal(nested, "1");
	const attachment = await scoutTool.execute(
		"id",
		{ question: "@README.md" },
		undefined,
		undefined,
		ctx,
	);
	assert.equal(
		JSON.parse(attachment.content[0].text).args.at(-1),
		"Task: @README.md",
	);
});
