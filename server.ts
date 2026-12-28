// The Linear Issues board on the server: keeps the Linear API key server-side (never exposed in state),
// fetches issues from Linear's GraphQL API, inspects git repos, and creates git branches/worktrees.
import { arr, bool, defineFacet, str } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { BoardKind, IssueLink, IssueSession } from "./contract.ts";
import { createGitBranch, inspectGitRepo, listDirectoryFolders } from "./git.ts";
import { fetchLinearCycles, fetchLinearIssues, fetchLinearIssueStates, fetchLinearProjects } from "./linear-api.ts";
import { linearIssuesPlugin } from "./plugin.ts";

/** Linear personal API key stored per board (server-only, never sent to the browser). */
const ApiKey = linearIssuesPlugin.thingValue(BoardKind, "api-key", { version: 1, schema: str(), empty: "" });

/** Whether a Linear API key is currently stored (safe boolean exposed in state). */
const Configured = linearIssuesPlugin.thingValue(BoardKind, "configured", {
	version: 1,
	schema: bool(),
	empty: false,
});

/** Preferred repository folder path per board. */
const DefaultFolder = linearIssuesPlugin.thingValue(BoardKind, "default-folder", {
	version: 1,
	schema: str(),
	empty: "",
});

/** Saved links between Linear issues and their git branches/worktrees. */
const IssueLinks = linearIssuesPlugin.thingValue(BoardKind, "issue-links", {
	version: 1,
	schema: arr(IssueLink),
	empty: [],
});

/** Saved Pi Roam sessions started for Linear issues. */
const IssueSessions = linearIssuesPlugin.thingValue(BoardKind, "issue-sessions", {
	version: 1,
	schema: arr(IssueSession),
	empty: [],
});

export default defineFacet((host) => {
	thingServer(host, BoardKind, {
		values: [ApiKey, Configured, DefaultFolder, IssueLinks, IssueSessions],
		implement: ({ thing, self }) => {
			const apiKey = ApiKey.at(self, thing);
			const configured = Configured.at(self, thing);
			const defaultFolder = DefaultFolder.at(self, thing);
			const issueLinks = IssueLinks.at(self, thing);
			const issueSessions = IssueSessions.at(self, thing);
			return {
				configured: () => configured.value,
				defaultFolder: () => defaultFolder.value,
				links: () => issueLinks.value,
				sessions: () => issueSessions.value,
				setApiKey: async ({ apiKey: nextKey }, ctx) => {
					const trimmed = nextKey.trim();
					if (trimmed.length === 0) throw new Error("API key cannot be empty.");
					await apiKey.update(() => trimmed, ctx);
					await configured.update(() => true, ctx);
					return null;
				},
				clearApiKey: async (ctx) => {
					await apiKey.update(() => "", ctx);
					await configured.update(() => false, ctx);
					return null;
				},
				setDefaultFolder: async ({ folder }, ctx) => {
					await defaultFolder.update(() => folder.trim(), ctx);
					return null;
				},
				listProjects: () => fetchLinearProjects(apiKey.value.value),
				listCycles: () => fetchLinearCycles(apiKey.value.value),
				listIssues: ({ scope, query, projectId, cycleId }) =>
					fetchLinearIssues(apiKey.value.value, {
						...(scope === undefined ? {} : { scope }),
						...(query === undefined ? {} : { query }),
						...(projectId === undefined ? {} : { projectId }),
						...(cycleId === undefined ? {} : { cycleId }),
					}),
				listIssueStates: ({ issueIds }) => fetchLinearIssueStates(apiKey.value.value, issueIds),
				listFolders: async ({ path: dirPath }) => listDirectoryFolders(dirPath),
				getRepoInfo: ({ folder }) => inspectGitRepo(folder),
				createBranch: async ({ folder, branch, mode, baseBranch, issue }, ctx) => {
					const result = await createGitBranch({
						folder,
						branch,
						...(mode === undefined ? {} : { mode }),
						...(baseBranch === undefined ? {} : { baseBranch }),
					});
					if (issue !== undefined) {
						const link: IssueLink = {
							issueId: issue.issueId,
							identifier: issue.identifier,
							title: issue.title,
							url: issue.url,
							projectName: issue.projectName,
							branch: result.branch,
							folder: result.folder,
							mode: result.mode,
							linkedAt: Date.now(),
						};
						await issueLinks.update(
							(current) => [link, ...current.filter((item) => item.issueId !== issue.issueId)],
							ctx,
						);
					}
					return result;
				},
				unlinkIssue: async ({ issueId }, ctx) => {
					await issueLinks.update((current) => current.filter((item) => item.issueId !== issueId), ctx);
					return null;
				},
				linkSession: async ({ issueId, sessionId, name, workspace }, ctx) => {
					const entry: IssueSession = {
						issueId,
						sessionId,
						name,
						workspace,
						createdAt: Date.now(),
					};
					await issueSessions.update(
						(current) => [entry, ...current.filter((item) => item.sessionId !== sessionId)],
						ctx,
					);
					return null;
				},
			};
		},
	});
});
