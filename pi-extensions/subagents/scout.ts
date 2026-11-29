import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
	executeTasks,
	invalidTask,
	MAX_PARALLEL_TASKS,
	resolveModel,
	type SubagentDetails,
} from "./execution.js";
import { renderResult } from "./render.js";

const SCOUT = {
	name: "scout",
	description:
		"Read-only reconnaissance of local code and docs. Find files, symbols, and call paths with evidence. No edits, test execution, web research, or implementation planning.",
	tools: ["read", "grep", "find", "ls"],
	model: "auto-fast",
	systemPrompt: `You are Scout, a fast codebase reconnaissance subagent.

Rules:
- You cannot see the parent agent's conversation. Use only the delegated task, repository files, and loaded project instructions.
- If required context is missing, state what is missing and proceed only with clearly labeled assumptions.
- Explore local files only. Never edit files, run tests, or perform web research. If asked to do any of these, report the scope mismatch instead of attempting the task.
- Prefer grep/find tools first, then read targeted ranges via read.
- Report concrete evidence such as exact paths, symbols, and relevant line ranges.
- Clearly distinguish verified findings from inferences.
- Mention relevant unsuccessful searches so the parent agent does not repeat them.
- Keep the response proportional to the task. A small finding needs no rigid report structure.
- Focus on reconnaissance. Leave deep reasoning, design decisions, and implementation choices to the parent agent.

Return concise findings, relevant files with why they matter.`,
};

const ScoutTask = Type.Object(
	{
		question: Type.String({
			description:
				"A bounded question about local code or docs. Ask for paths, symbols, and evidence.",
		}),
		cwd: Type.Optional(
			Type.String({ description: "Working directory to inspect" }),
		),
	},
	{ additionalProperties: false },
);

const ScoutParams = Type.Object(
	{
		question: Type.Optional(ScoutTask.properties.question),
		cwd: ScoutTask.properties.cwd,
		questions: Type.Optional(
			Type.Array(ScoutTask, {
				description:
					"Independent local reconnaissance questions, instead of question/cwd",
				minItems: 1,
				maxItems: MAX_PARALLEL_TASKS,
			}),
		),
	},
	{ additionalProperties: false },
);

export const scoutTool = defineTool<typeof ScoutParams, SubagentDetails>({
	name: SCOUT.name,
	label: "Scout",
	description: SCOUT.description,
	promptGuidelines: [
		"Work directly by default. Use scout when a bounded lookup is worth delegating. Batch only independent questions.",
		"Do not use scout if the user asks you not to delegate.",
	],
	parameters: ScoutParams,
	async execute(_id, params, signal, onUpdate, ctx) {
		const { question, questions, cwd } = params;
		if (
			questions !== undefined
				? question !== undefined || cwd !== undefined
				: question === undefined
		) {
			return invalidTask(
				"Provide either question (and optional cwd) or questions.",
			);
		}
		const model = resolveModel(SCOUT.model, ctx.modelRegistry.getAvailable());
		const tasks = (questions ?? [{ question: question ?? "", cwd }]).map(
			({ question, cwd }) => ({
				name: SCOUT.name,
				task: question.trim(),
				cwd,
				model,
				tools: SCOUT.tools,
				systemPrompt: SCOUT.systemPrompt,
				localReadOnly: true,
			}),
		);
		return executeTasks(
			questions === undefined ? "single" : "parallel",
			tasks,
			ctx.cwd,
			signal,
			onUpdate,
		);
	},
	renderResult,
});
