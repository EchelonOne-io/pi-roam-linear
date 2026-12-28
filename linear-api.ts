// Pure helpers for Linear's GraphQL API and safe git branch names.
import type { IssueScope, IssueStateSummary, LinearCycle, LinearIssue, LinearProject } from "./contract.ts";

const LINEAR_API_URL = "https://api.linear.app/graphql";

/** Builds a clean, git-safe branch name from a Linear issue identifier and title. */
export function slugifyBranchName(identifier: string, title: string): string {
	const idPart = identifier
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, "-")
		.replace(/^-+|-+$/g, "");
	const titlePart = title
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 48)
		.replace(/-+$/g, "");
	if (idPart === "" && titlePart === "") return "issue-branch";
	if (titlePart === "") return idPart;
	if (idPart === "") return titlePart;
	return `${idPart}-${titlePart}`;
}

/** Rejects branch names that could be interpreted as git flags or invalid refs. */
export function isSafeBranchName(name: string): boolean {
	const trimmed = name.trim();
	if (trimmed.length === 0 || trimmed.length > 200) return false;
	if (trimmed.startsWith("-") || trimmed.endsWith(".") || trimmed.endsWith("/")) return false;
	if (trimmed.includes("..") || trimmed.includes("//") || trimmed.includes("@{")) return false;
	return /^[A-Za-z0-9._/-]+$/.test(trimmed);
}

type RawLinearIssue = {
	id: string;
	identifier: string;
	title: string;
	description?: string | null;
	url: string;
	priority?: number | null;
	priorityLabel?: string | null;
	state?: { name?: string | null; type?: string | null } | null;
	team?: { key?: string | null; name?: string | null } | null;
	project?: { name?: string | null } | null;
	assignee?: { name?: string | null } | null;
	labels?: { nodes?: Array<{ name?: string | null }> | null } | null;
};

const PAGE_SIZE = 100;
const MAX_ISSUES = 500;

const LIST_ISSUES_QUERY = `
query ListLinearIssues($first: Int!, $after: String, $filter: IssueFilter) {
  issues(first: $first, after: $after, filter: $filter, orderBy: updatedAt) {
    nodes {
      id
      identifier
      title
      description
      url
      priority
      priorityLabel
      state { name type }
      team { key name }
      project { name }
      assignee { name }
      labels { nodes { name } }
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}
`;

type RawLinearProject = {
	id: string;
	name: string;
	description?: string | null;
	state?: string | null;
	progress?: number | null;
	url?: string | null;
	lead?: { name?: string | null } | null;
	teams?: { nodes?: Array<{ key?: string | null }> | null } | null;
};

const LIST_PROJECTS_QUERY = `
query ListLinearProjects($first: Int!, $after: String) {
  projects(first: $first, after: $after, orderBy: updatedAt) {
    nodes {
      id
      name
      description
      state
      progress
      url
      lead { name }
      teams { nodes { key } }
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}
`;

/** Fetches Linear projects, paginating through all pages up to MAX_ISSUES. */
export async function fetchLinearProjects(apiKey: string): Promise<LinearProject[]> {
	const trimmedKey = apiKey.trim();
	if (trimmedKey === "") throw new Error("Linear API key is not configured.");

	const nodes: RawLinearProject[] = [];
	let after: string | undefined;

	while (nodes.length < MAX_ISSUES) {
		const response = await fetch(LINEAR_API_URL, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: trimmedKey,
			},
			body: JSON.stringify({
				query: LIST_PROJECTS_QUERY,
				variables: { first: PAGE_SIZE, ...(after === undefined ? {} : { after }) },
			}),
		});

		if (!response.ok) {
			throw new Error(`Linear API returned HTTP ${response.status}.`);
		}

		const payload = (await response.json()) as {
			data?: {
				projects?: {
					nodes?: RawLinearProject[];
					pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
				};
			};
			errors?: Array<{ message?: string }>;
		};
		if (payload.errors && payload.errors.length > 0) {
			throw new Error(payload.errors[0]?.message ?? "Linear API error.");
		}

		const page = payload.data?.projects;
		const pageNodes = page?.nodes ?? [];
		nodes.push(...pageNodes);

		const hasNextPage = page?.pageInfo?.hasNextPage === true;
		const nextCursor = page?.pageInfo?.endCursor ?? undefined;
		if (!hasNextPage || nextCursor === undefined || pageNodes.length === 0) break;
		after = nextCursor;
	}

	return nodes.map(
		(node): LinearProject => ({
			id: node.id,
			name: node.name,
			description: (node.description ?? "").slice(0, 300),
			state: node.state ?? "planned",
			progress: Math.round((node.progress ?? 0) * 100),
			url: node.url ?? "",
			leadName: node.lead?.name ?? "",
			teamKeys: (node.teams?.nodes ?? []).map((team) => team.key ?? "").filter((key) => key.length > 0),
		}),
	);
}

type RawLinearCycle = {
	id: string;
	name?: string | null;
	number: number;
	startsAt: string;
	endsAt: string;
	progress?: number | null;
	isActive?: boolean | null;
	isFuture?: boolean | null;
	isPast?: boolean | null;
	team?: { key?: string | null; name?: string | null } | null;
};

const LIST_CYCLES_QUERY = `
query ListLinearCycles($first: Int!) {
  cycles(first: $first, orderBy: createdAt) {
    nodes {
      id
      name
      number
      startsAt
      endsAt
      progress
      isActive
      isFuture
      isPast
      team { key name }
    }
  }
}
`;

/** Fetches active, upcoming, and recent Linear cycles (active first). */
export async function fetchLinearCycles(apiKey: string): Promise<LinearCycle[]> {
	const trimmedKey = apiKey.trim();
	if (trimmedKey === "") throw new Error("Linear API key is not configured.");

	const response = await fetch(LINEAR_API_URL, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Authorization: trimmedKey,
		},
		body: JSON.stringify({
			query: LIST_CYCLES_QUERY,
			variables: { first: 50 },
		}),
	});

	if (!response.ok) {
		throw new Error(`Linear API returned HTTP ${response.status}.`);
	}

	const payload = (await response.json()) as {
		data?: { cycles?: { nodes?: RawLinearCycle[] } };
		errors?: Array<{ message?: string }>;
	};
	if (payload.errors && payload.errors.length > 0) {
		throw new Error(payload.errors[0]?.message ?? "Linear API error.");
	}

	const nodes = payload.data?.cycles?.nodes ?? [];
	const cycles = nodes.map(
		(node): LinearCycle => ({
			id: node.id,
			name: (node.name ?? "").trim() || `Cycle ${node.number}`,
			number: node.number,
			startsAt: node.startsAt,
			endsAt: node.endsAt,
			progress: Math.round((node.progress ?? 0) * 100),
			teamKey: node.team?.key ?? "",
			teamName: node.team?.name ?? "",
			isActive: node.isActive === true,
			isFuture: node.isFuture === true,
			isPast: node.isPast === true,
		}),
	);

	return cycles.sort((a, b) => {
		const rank = (c: LinearCycle) => (c.isActive ? 0 : c.isFuture ? 1 : 2);
		const diff = rank(a) - rank(b);
		if (diff !== 0) return diff;
		return b.startsAt.localeCompare(a.startsAt);
	});
}

/** Fetches active issues from Linear's GraphQL API, paginating through all pages up to MAX_ISSUES. */
export async function fetchLinearIssues(
	apiKey: string,
	options: { scope?: IssueScope; query?: string; projectId?: string; cycleId?: string } = {},
): Promise<LinearIssue[]> {
	const trimmedKey = apiKey.trim();
	if (trimmedKey === "") throw new Error("Linear API key is not configured.");

	const filter: Record<string, unknown> = {
		state: { type: { nin: ["completed", "canceled"] } },
	};
	if ((options.scope ?? "assigned") === "assigned") {
		filter.assignee = { isMe: { eq: true } };
	}
	if (options.projectId === "__none__") {
		filter.project = { null: true };
	} else if (options.projectId !== undefined && options.projectId.trim() !== "") {
		filter.project = { id: { eq: options.projectId.trim() } };
	}
	if (options.cycleId !== undefined && options.cycleId.trim() !== "") {
		filter.cycle = { id: { eq: options.cycleId.trim() } };
	}

	const nodes: RawLinearIssue[] = [];
	let after: string | undefined;

	while (nodes.length < MAX_ISSUES) {
		const response = await fetch(LINEAR_API_URL, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: trimmedKey,
			},
			body: JSON.stringify({
				query: LIST_ISSUES_QUERY,
				variables: { first: PAGE_SIZE, ...(after === undefined ? {} : { after }), filter },
			}),
		});

		if (!response.ok) {
			throw new Error(`Linear API returned HTTP ${response.status}.`);
		}

		const payload = (await response.json()) as {
			data?: {
				issues?: {
					nodes?: RawLinearIssue[];
					pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
				};
			};
			errors?: Array<{ message?: string }>;
		};
		if (payload.errors && payload.errors.length > 0) {
			throw new Error(payload.errors[0]?.message ?? "Linear API error.");
		}

		const page = payload.data?.issues;
		const pageNodes = page?.nodes ?? [];
		nodes.push(...pageNodes);

		const hasNextPage = page?.pageInfo?.hasNextPage === true;
		const nextCursor = page?.pageInfo?.endCursor ?? undefined;
		if (!hasNextPage || nextCursor === undefined || pageNodes.length === 0) break;
		after = nextCursor;
	}

	const normalizedQuery = (options.query ?? "").trim().toLowerCase();

	return nodes
		.map(
			(node): LinearIssue => ({
				id: node.id,
				identifier: node.identifier,
				title: node.title,
				description: (node.description ?? "").slice(0, 12_000),
				url: node.url,
				stateName: node.state?.name ?? "Unknown",
				stateType: node.state?.type ?? "unstarted",
				priority: node.priority ?? 0,
				priorityLabel: node.priorityLabel ?? "No priority",
				teamKey: node.team?.key ?? "",
				teamName: node.team?.name ?? "",
				projectName: node.project?.name ?? "",
				assigneeName: node.assignee?.name ?? "",
				labels: (node.labels?.nodes ?? []).map((label) => label.name ?? "").filter((name) => name.length > 0),
			}),
		)
		.filter((issue) => {
			if (normalizedQuery === "") return true;
			return (
				issue.identifier.toLowerCase().includes(normalizedQuery) ||
				issue.title.toLowerCase().includes(normalizedQuery) ||
				issue.teamName.toLowerCase().includes(normalizedQuery) ||
				issue.projectName.toLowerCase().includes(normalizedQuery)
			);
		});
}

const LIST_ISSUE_STATES_QUERY = `
query ListLinearIssueStates($ids: [ID!]!) {
  issues(first: 100, filter: { id: { in: $ids } }) {
    nodes {
      id
      state { name type }
    }
  }
}
`;

/** Fetches the current Linear workflow state for a list of issue IDs in a single request. */
export async function fetchLinearIssueStates(
	apiKey: string,
	issueIds: readonly string[],
): Promise<IssueStateSummary[]> {
	const trimmedKey = apiKey.trim();
	if (trimmedKey === "") throw new Error("Linear API key is not configured.");
	const uniqueIds = Array.from(new Set(issueIds.map((id) => id.trim()).filter((id) => id.length > 0))).slice(0, 100);
	if (uniqueIds.length === 0) return [];

	const response = await fetch(LINEAR_API_URL, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Authorization: trimmedKey,
		},
		body: JSON.stringify({
			query: LIST_ISSUE_STATES_QUERY,
			variables: { ids: uniqueIds },
		}),
	});

	if (!response.ok) {
		throw new Error(`Linear API returned HTTP ${response.status}.`);
	}

	const payload = (await response.json()) as {
		data?: {
			issues?: {
				nodes?: Array<{
					id: string;
					state?: { name?: string | null; type?: string | null } | null;
				}>;
			};
		};
		errors?: Array<{ message?: string }>;
	};
	if (payload.errors && payload.errors.length > 0) {
		throw new Error(payload.errors[0]?.message ?? "Linear API error.");
	}

	return (payload.data?.issues?.nodes ?? []).map((node) => ({
		issueId: node.id,
		stateName: node.state?.name ?? "Unknown",
		stateType: node.state?.type ?? "unstarted",
	}));
}
