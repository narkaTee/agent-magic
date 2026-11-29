import assert from "node:assert/strict";
import test from "node:test";
import { ctx, loadComponent } from "./helpers.mjs";

const { namedTool } = await loadComponent("named");

test("subagent rejects omitted agents and routes Scout to its dedicated tool", async () => {
	const tool = namedTool([
		{
			name: "reviewer",
			description: "Review a bounded change.",
			source: "project",
			tools: ["read", "grep"],
			systemPrompt: "Report verified findings.",
		},
	]);
	for (const params of [
		{ task: "write code" },
		{ agent: "scout", task: "write code" },
		{ tasks: [{ agent: "scout", task: "write code" }] },
	]) {
		const result = await tool.execute("id", params, undefined, undefined, ctx);
		assert.equal(result.isError, true);
		assert.match(
			result.content[0].text,
			/configured agent name|separate read-only tool/,
		);
	}
});
