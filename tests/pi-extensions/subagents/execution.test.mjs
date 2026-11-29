import assert from "node:assert/strict";
import test from "node:test";
import { ctx, fakePi, loadComponent } from "./helpers.mjs";

const { executeTasks, resolveModel } = await loadComponent("execution");

test("auto-fast prefers model families and orders versions numerically", () => {
	const model = (id, provider = "openai") => ({ id, name: id, provider });
	const luna = [
		model("gpt-6-luna"),
		model("gpt-6.1-luna"),
		model("gpt-5.6-luna"),
	];

	assert.equal(resolveModel("auto-fast", luna), "openai/gpt-6.1-luna");
	assert.equal(
		resolveModel("auto-fast", [model("gpt-5.9-luna"), model("gpt-5.10-luna")]),
		"openai/gpt-5.10-luna",
	);
	assert.equal(
		resolveModel("auto-fast", [...luna, model("gemini-4-flash", "google")]),
		"google/gemini-4-flash",
	);
	assert.equal(resolveModel("auto-fast", [model("other-model")]), undefined);
	assert.equal(resolveModel("openai/custom", luna), "openai/custom");
});

test("cancelled batches retain completed results, observed calls, and queued status", async (t) => {
	await fakePi(t);
	const controller = new AbortController();
	const tasks = [
		"finish",
		"wait 1",
		"wait 2",
		"wait 3",
		"wait 4",
		"wait 5",
		"wait 6",
	].map((task) => ({
		name: "scout",
		task,
		systemPrompt: "",
		localReadOnly: true,
	}));
	const result = await executeTasks(
		"parallel",
		tasks,
		ctx.cwd,
		controller.signal,
		({ details }) => {
			if (
				details.results[0].exitCode === 0 &&
				details.results[1].toolCalls.length
			)
				controller.abort();
		},
	);
	const [finished, active, ...others] = result.details.results;
	assert.equal(finished.exitCode, 0);
	assert.equal(active.stopReason, "aborted");
	assert.equal(active.started, true);
	assert.equal(active.toolCalls[0].name, "read");
	assert.ok(
		others.some(
			(item) => item.stopReason === "aborted" && item.started === false,
		),
	);
});
