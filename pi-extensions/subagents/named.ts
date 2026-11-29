import { defineTool } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { type AgentConfig, formatAgentList } from "./agents.js";
import {
	type DelegatedTask,
	executeTasks,
	invalidTask,
	MAX_PARALLEL_TASKS,
	resolveModel,
	type SubagentDetails,
} from "./execution.js";
import { renderResult } from "./render.js";

const TaskItem = Type.Object({
	agent: Type.String({ description: "Name of the subagent to invoke" }),
	task: Type.String({ description: "Task to delegate to the subagent" }),
	cwd: Type.Optional(
		Type.String({ description: "Working directory for this subagent process" }),
	),
});

const ToolParams = Type.Object({
	agent: Type.Optional(
		Type.String({
			description:
				"Required for a single task. Name of a configured agent other than Scout.",
		}),
	),
	task: Type.Optional(
		Type.String({ description: "Task to delegate to the subagent" }),
	),
	cwd: Type.Optional(
		Type.String({ description: "Working directory for the subagent process" }),
	),
	tasks: Type.Optional(
		Type.Array(TaskItem, {
			description: "Parallel tasks to run as {agent, task, cwd?} items",
			minItems: 1,
			maxItems: MAX_PARALLEL_TASKS,
		}),
	),
});

export function formatDetailedAgentList(agents: AgentConfig[]): string {
	return agents
		.map((agent) => {
			const details = [
				`source: ${agent.source}`,
				agent.model ? `model: ${agent.model}` : undefined,
				agent.tools?.length
					? `tools: ${agent.tools.join(", ")}`
					: "tools: default",
			]
				.filter(Boolean)
				.join(", ");
			return `${agent.name} (${details})\n  ${agent.description}`;
		})
		.join("\n\n");
}

export function namedTool(agents: AgentConfig[]) {
	const available = formatAgentList(agents);
	const byName = new Map(agents.map((agent) => [agent.name, agent]));
	return defineTool<typeof ToolParams, SubagentDetails>({
		name: "subagent",
		label: "Subagent",
		description: `Delegate bounded work to a named agent. Available agents:\n${available}`,
		promptGuidelines: [
			"Use subagent for implementation only when the user explicitly asks to delegate it. Specify file ownership and verification.",
			"Give subagent a self-contained task with evidence requirements. Do not use subagent if the user asks you not to delegate.",
		],
		parameters: ToolParams,
		async execute(_id, params, signal, onUpdate, ctx) {
			const { agent, task, cwd, tasks } = params;
			if (
				tasks !== undefined &&
				(agent !== undefined || task !== undefined || cwd !== undefined)
			) {
				return invalidTask(
					"Provide either agent/task (and optional cwd) or tasks.",
				);
			}
			const models = ctx.modelRegistry.getAvailable();
			const resolved: DelegatedTask[] = [];
			for (const item of tasks ?? [{ agent, task, cwd }]) {
				const name = item.agent?.trim();
				if (!name)
					return invalidTask(
						"A configured agent name is required. There is no ad hoc worker.",
					);
				if (name === "scout")
					return invalidTask(
						"Scout is a separate read-only tool. Use scout for local reconnaissance, not implementation.",
					);
				const config = byName.get(name);
				if (!config)
					return invalidTask(
						`Unknown subagent: ${name}\n\nAvailable agents:\n${available}`,
					);
				resolved.push({
					name,
					source: config.source,
					task: item.task?.trim() ?? "",
					cwd: item.cwd,
					model: resolveModel(config.model, models),
					tools: config.tools,
					systemPrompt: config.systemPrompt,
				});
			}
			return executeTasks(
				tasks === undefined ? "single" : "parallel",
				resolved,
				ctx.cwd,
				signal,
				onUpdate,
			);
		},
		renderCall(args, theme) {
			if (args.tasks && args.tasks.length > 0) {
				let text =
					theme.fg("toolTitle", theme.bold("subagent ")) +
					theme.fg("accent", `parallel (${args.tasks.length} tasks)`);
				for (const task of args.tasks.slice(0, 3)) {
					const preview =
						task.task.length > 40 ? `${task.task.slice(0, 40)}...` : task.task;
					text += `\n  ${theme.fg("accent", task.agent)}${theme.fg("dim", ` ${preview}`)}`;
				}
				if (args.tasks.length > 3)
					text += `\n  ${theme.fg("muted", `... +${args.tasks.length - 3} more`)}`;
				return new Text(text, 0, 0);
			}
			const text =
				theme.fg("toolTitle", theme.bold("subagent ")) +
				theme.fg("accent", args.agent || "missing agent") +
				"\n" +
				theme.fg("dim", args.task || "...");
			return new Text(text, 0, 0);
		},
		renderResult,
	});
}
