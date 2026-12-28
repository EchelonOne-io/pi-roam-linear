// The Linear Issues board kind (`brandon.linear-issues.board`): connects to Linear via a server-side API key,
// lists issues, inspects git repos, and creates a git branch or worktree for a selected issue.
// Data only: every facet imports it.
import {
	arr,
	bool,
	editor,
	int,
	lit,
	method,
	nul,
	obj,
	opt,
	participant,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { linearIssuesPlugin } from "./plugin.ts";

/** A board's main view (`brandon.linear-issues.board`). */
export const BoardView = linearIssuesPlugin.view("board");

/** A Linear project returned to the page. */
export const LinearProject = obj({
	id: str(),
	name: str(),
	description: str(),
	state: str(),
	progress: int(),
	url: str(),
	leadName: str(),
	teamKeys: arr(str()),
});
export type LinearProject = Static<typeof LinearProject>;

/** A Linear cycle returned to the page. */
export const LinearCycle = obj({
	id: str(),
	name: str(),
	number: int(),
	startsAt: str(),
	endsAt: str(),
	progress: int(),
	teamKey: str(),
	teamName: str(),
	isActive: bool(),
	isFuture: bool(),
	isPast: bool(),
});
export type LinearCycle = Static<typeof LinearCycle>;

/** A Linear issue returned to the page. */
export const LinearIssue = obj({
	id: str(),
	identifier: str(),
	title: str(),
	description: str(),
	url: str(),
	stateName: str(),
	stateType: str(),
	priority: int(),
	priorityLabel: str(),
	teamKey: str(),
	teamName: str(),
	projectName: str(),
	assigneeName: str(),
	labels: arr(str()),
});
export type LinearIssue = Static<typeof LinearIssue>;

/** Lightweight live Linear state summary for a linked issue. */
export const IssueStateSummary = obj({
	issueId: str(),
	stateName: str(),
	stateType: str(),
});
export type IssueStateSummary = Static<typeof IssueStateSummary>;

/** Issue filter scope. */
export const IssueScope = union([lit("assigned"), lit("all")]);
export type IssueScope = Static<typeof IssueScope>;

/** Branch creation mode: switch in-place or add a sibling git worktree. */
export const BranchMode = union([lit("branch"), lit("worktree")]);
export type BranchMode = Static<typeof BranchMode>;

/** Result of creating or checking out a git branch for an issue. */
export const BranchResult = obj({
	branch: str(),
	folder: str(),
	created: bool(),
	mode: BranchMode,
	message: str(),
});
export type BranchResult = Static<typeof BranchResult>;

/** A folder entry shown in the inline repository browser. */
export const FolderEntry = obj({
	name: str(),
	path: str(),
	isGitRepo: bool(),
});
export type FolderEntry = Static<typeof FolderEntry>;

/** A quick-jump root directory for the repository browser. */
export const QuickRoot = obj({
	label: str(),
	path: str(),
});

/** Directory listing returned by the inline repository browser. */
export const DirectoryListing = obj({
	currentPath: str(),
	parentPath: str(),
	isGitRepo: bool(),
	entries: arr(FolderEntry),
	quickRoots: arr(QuickRoot),
	error: str(),
});
export type DirectoryListing = Static<typeof DirectoryListing>;

/** Current git repository state for a folder. */
export const RepoInfo = obj({
	valid: bool(),
	repoRoot: str(),
	currentBranch: str(),
	dirtyCount: int(),
	branches: arr(str()),
	error: str(),
});
export type RepoInfo = Static<typeof RepoInfo>;

/** A Pi Roam session linked to a Linear issue. */
export const IssueSession = obj({
	issueId: str(),
	sessionId: str(),
	name: str(),
	workspace: str(),
	createdAt: int(),
});
export type IssueSession = Static<typeof IssueSession>;

/** Persistent link between a Linear issue and its git branch/worktree. */
export const IssueLink = obj({
	issueId: str(),
	identifier: str(),
	title: str(),
	url: str(),
	projectName: str(),
	branch: str(),
	folder: str(),
	mode: BranchMode,
	linkedAt: int(),
});
export type IssueLink = Static<typeof IssueLink>;

/** Issue metadata passed when creating a branch so the plugin links them together. */
export const IssueLinkInput = obj({
	issueId: str({ min: 1, max: 200 }),
	identifier: str({ min: 1, max: 100 }),
	title: str({ max: 500 }),
	url: str({ max: 2000 }),
	projectName: str({ max: 200 }),
});

/** The Linear Issues board kind. */
export const BoardKind = linearIssuesPlugin.thing("board", {
	version: 1,
	make: { atLeast: editor },
	state: {
		configured: bool(),
		defaultFolder: str(),
		links: arr(IssueLink),
		sessions: arr(IssueSession),
	},
	methods: {
		/** Saves a Linear personal API key on the server (never exposed to the page). */
		setApiKey: method(obj({ apiKey: str({ min: 1, max: 500 }) }), nul()),
		/** Clears the saved Linear API key. */
		clearApiKey: method(undefined, nul()),
		/** Saves the default repository folder path used when starting work on an issue. */
		setDefaultFolder: method(obj({ folder: str({ max: 2000 }) }), nul()),
		/** Lists Linear projects so issues are fetched on demand per selected project. */
		listProjects: method(undefined, arr(LinearProject)),
		/** Lists Linear cycles so workspaces using cycles can browse and expand them. */
		listCycles: method(undefined, arr(LinearCycle)),
		/** Fetches active Linear issues using the saved API key. */
		listIssues: method(
			obj({
				scope: opt(IssueScope),
				query: opt(str({ max: 200 })),
				projectId: opt(str({ max: 200 })),
				cycleId: opt(str({ max: 200 })),
			}),
			arr(LinearIssue),
		),
		/** Fetches live Linear workflow state for a batch of issue IDs (used on linked branch cards). */
		listIssueStates: method(obj({ issueIds: arr(str({ min: 1, max: 200 })) }), arr(IssueStateSummary)),
		/** Lists subfolders of a directory so people can browse and pick a git repository. */
		listFolders: method(obj({ path: opt(str({ max: 2000 })) }), DirectoryListing),
		/** Inspects a repository folder (current branch, uncommitted changes, local branches). */
		getRepoInfo: method(obj({ folder: str({ max: 2000 }) }), RepoInfo),
		/** Creates (or checks out) a git branch or worktree and optionally links it to a Linear issue. */
		createBranch: method(
			obj({
				folder: str({ min: 1, max: 2000 }),
				branch: str({ min: 1, max: 200 }),
				mode: opt(BranchMode),
				baseBranch: opt(str({ max: 200 })),
				issue: opt(IssueLinkInput),
			}),
			BranchResult,
		),
		/** Removes a saved link between a Linear issue and a branch. */
		unlinkIssue: method(obj({ issueId: str({ min: 1, max: 200 }) }), nul()),
		/** Records a Pi Roam session started for a Linear issue so people can jump back to it. */
		linkSession: method(
			obj({
				issueId: str({ min: 1, max: 200 }),
				sessionId: str({ min: 1, max: 200 }),
				name: str({ max: 200 }),
				workspace: str({ max: 200 }),
			}),
			nul(),
		),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
				"configured",
				"defaultFolder",
				"links",
				"sessions",
				"listProjects",
				"listCycles",
				"listIssues",
				"listIssueStates",
				"listFolders",
				"getRepoInfo",
			],
			atLeast: viewer,
		},
		work: {
			label: messages.message("tickWork"),
			gives: ["read", "createBranch", "unlinkIssue", "linkSession"],
			atLeast: participant,
		},
		configure: {
			label: messages.message("tickConfigure"),
			gives: ["work", "setApiKey", "clearApiKey", "setDefaultFolder"],
			atLeast: editor,
		},
	},
});
