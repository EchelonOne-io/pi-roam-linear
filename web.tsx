// The Linear Issues board on the page: lists Linear projects first, then fetches active issues on demand
// when a project is selected, with a live git branch/worktree launcher drawer.
import { Button, Card, EmptyState, Heading, Input, Link, Stack, Strong, Text } from "@earendil-works/elanor-react";
import {
	BACKGROUND_CONTEXT,
	defineFacet,
	PI_WORKSPACE,
	type SessionId,
	type ThingId,
	Translations,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Command,
	command,
	ErrorLine,
	pageHold,
	type ThingViewProps,
	thingPage,
	useAction,
	useArchived,
	useCommand,
	useHeld,
	useLinks,
	useMessages,
	useRolePlaces,
	useThings,
	useWorkspace,
	plugin as webPlugin,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { SessionParts, type SideCommandsProps, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./board.module.css";
import {
	BoardKind,
	BoardView,
	type BranchMode,
	type BranchResult,
	type DirectoryListing,
	type IssueLink,
	type IssueScope,
	type IssueSession,
	type LinearCycle,
	type LinearIssue,
	type LinearProject,
	type RepoInfo,
} from "./contract.ts";
import { slugifyBranchName } from "./linear-api.ts";
import { Markdown } from "./markdown.tsx";
import { messages } from "./messages.ts";

type SortMode = "priority" | "updated" | "id";

type ActiveProject = { readonly id: string; readonly name: string; readonly url: string };

const linearIssuesWeb = webPlugin("brandon.linear-issues");
const LINEAR_TOP_RIGHT_ITEM_ID = linearIssuesWeb.id("top-right");

/** Crisp Linear mark using currentColor so it adapts to every Pi Roam theme. */
function LinearIcon({ className }: { readonly className?: string }) {
	return (
		<svg aria-hidden="true" className={className ?? styles.linearIcon} fill="currentColor" viewBox="0 0 100 100">
			<path d="M1.22541 61.5228c-.2225-.9485.90748-1.5459 1.59638-.857L39.3342 97.1782c.6889.6889.0915 1.8189-.857 1.5964C20.0515 94.4522 5.54779 79.9485 1.22541 61.5228ZM.00189135 46.8891c-.01764375.2833.08887215.5599.28957165.7606L52.3503 99.7085c.2007.2007.4773.3075.7606.2896 2.3692-.1476 4.6938-.46 6.9624-.9259.7645-.157 1.0301-1.0963.4782-1.6481L2.57595 39.4485c-.55186-.5519-1.49117-.2863-1.648174.4782-.465915 2.2686-.77832 4.5932-.92588465 6.9624ZM4.21093 29.7054c-.16649.3738-.08169.8106.20765 1.1l64.77602 64.776c.2894.2894.7262.3742 1.1.2077 1.7861-.7956 3.5171-1.6927 5.1855-2.684.5521-.328.6373-1.0867.1832-1.5407L8.43566 24.3367c-.45409-.4541-1.21271-.3689-1.54074.1832-.99132 1.6684-1.88843 3.3994-2.68399 5.1855ZM12.6587 18.074c-.3701-.3701-.393-.9637-.0443-1.3541C21.7795 6.45931 35.1114 0 49.9519 0 77.5927 0 100 22.4073 100 50.0481c0 14.8405-6.4593 28.1724-16.7199 37.3375-.3903.3487-.984.3258-1.3542-.0443L12.6587 18.074Z" />
		</svg>
	);
}

/** Side panel / tab entry inside any session's `+` menu, right beside the conversation. */
export const LinearIssuesPaneToken = linearIssuesWeb.sidePart<undefined>("issues");

/** Cmd+K command to open Linear Issues (side pane inside a session, or full board from anywhere else). */
export const OpenLinearIssues: Command = {
	id: linearIssuesWeb.id("open"),
	title: messages.message("openCommand"),
	icon: LinearIcon,
};

function LinearIssuesCommands({ open }: SideCommandsProps<undefined>) {
	useCommand(OpenLinearIssues, () => open());
	return null;
}

const BOARD_FILTER = { kind: BoardKind } as const;
const BOARD_READ = ["configured", "defaultFolder", "links", "sessions"] as const;
const DEVICE_FILTER = { kind: ThisDevice } as const;
const MAKES_SESSION = { makes: SessionWorkspace } as const;
const ANY_PLACE = {} as const;
const NO_READ = [] as const;
const WORKSPACE_INFO = ["info"] as const;

/** Always-mounted page hold: resolves the root workspace ID, then adds the top-right Linear button and page-level Cmd+K handler. */
function LinearTitleBarHold() {
	const piHold = useWorkspace(PI_WORKSPACE, WORKSPACE_INFO);
	const pi = piHold.kind === "ready" && piHold.held.data.info.present ? piHold.held.data.info.workspace : undefined;
	return pi === undefined ? null : <LinearTitleBarInPi pi={pi} />;
}

function LinearTitleBarInPi({ pi }: { readonly pi: WorkspaceId }) {
	const { t } = useMessages(messages);
	const navLinks = useLinks();
	const boards = useThings(pi, BOARD_FILTER);
	const row = boards.kind === "ready" ? boards.rows[0] : undefined;
	const boardTarget = useMemo(
		() =>
			row === undefined
				? undefined
				: ({
						kind: "thing",
						workspace: (row.from ?? pi) as WorkspaceId,
						thing: row.thing,
					} as const),
		[row, pi],
	);
	const boardHref = boardTarget === undefined ? undefined : navLinks.href(boardTarget);

	// Fallback Cmd+K handler when focus is outside a session view (inside a session, sidePart's handler wins).
	useCommand(OpenLinearIssues, boardTarget === undefined ? undefined : () => navLinks.open(boardTarget));

	return (
		<TitleBarItem id={LINEAR_TOP_RIGHT_ITEM_ID}>
			{boardHref === undefined ? (
				<button
					aria-label={t("openCommand")}
					className={styles.titleBarTrigger}
					disabled
					title={t("kindTitle")}
					type="button"
				>
					<LinearIcon />
				</button>
			) : (
				<a
					aria-label={t("openCommand")}
					className={styles.titleBarTrigger}
					href={boardHref}
					title={t("openCommand")}
				>
					<LinearIcon />
				</a>
			)}
		</TitleBarItem>
	);
}

export default defineFacet((_host, self) => {
	thingPage(self, BoardKind, {
		title: messages.message("kindTitle"),
		icon: LinearIcon,
		views: [
			{
				id: BoardView,
				title: messages.message("view"),
				area: "main",
				component: BoardScreen,
				read: ["configured", "defaultFolder", "links", "sessions"],
			},
		],
	});
	self.contribute(SessionParts, [
		sidePart({
			token: LinearIssuesPaneToken,
			title: messages.message("kindTitle"),
			icon: LinearIcon,
			component: LinearIssuesSidePane,
			commands: LinearIssuesCommands,
			keepMounted: true,
		}),
	]);
	command(self, OpenLinearIssues);
	pageHold(self, LinearTitleBarHold);
	self.contribute(Translations, messages.translations);
});

function LinearIssuesSidePane({ session }: { readonly session: SessionId }) {
	const boards = useThings(session, BOARD_FILTER);
	const { t } = useMessages(messages);
	if (boards.kind !== "ready") {
		return (
			<div className={styles.root}>
				<Text>{t("loadingProjects")}</Text>
			</div>
		);
	}
	const row = boards.rows[0];
	if (row === undefined) {
		return (
			<div className={styles.root}>
				<EmptyState.Root>
					<EmptyState.Title level={3}>{t("kindTitle")}</EmptyState.Title>
					<EmptyState.Description>
						Add a Linear Issues board in Global or this session (+ New → Linear Issues) to browse issues here.
					</EmptyState.Description>
				</EmptyState.Root>
			</div>
		);
	}
	const workspace = (row.from ?? session) as WorkspaceId;
	return <HeldBoardPane workspace={workspace} thing={row.thing} />;
}

function HeldBoardPane({ workspace, thing }: { readonly workspace: WorkspaceId; readonly thing: ThingId }) {
	const held = useHeld(BoardKind.contract, { workspace, thing }, BOARD_READ);
	const { t } = useMessages(messages);
	if (held.kind !== "ready") {
		return (
			<div className={styles.root}>
				<Text>{t("loadingProjects")}</Text>
			</div>
		);
	}
	return <BoardScreen held={held.held} workspace={workspace} />;
}

function buildIssuePrompt(issue: LinearIssue, branch: string, folder: string): string {
	const lines = [
		`Work on Linear issue ${issue.identifier}: ${issue.title}`,
		`URL: ${issue.url}`,
		`Branch: ${branch}`,
		`Folder: ${folder}`,
	];
	if (issue.description.trim().length > 0) {
		lines.push("", issue.description.trim());
	}
	return lines.join("\n");
}

function buildGitCommand(folder: string, branch: string, mode: BranchMode, baseBranch: string): string {
	const target = folder.trim() || "<repo-folder>";
	const base = baseBranch.trim();
	if (mode === "worktree") {
		const slug = branch.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
		return `git -C "${target}" worktree add -b "${branch}" "../<repo>-${slug}"${base ? ` "${base}"` : ""}`;
	}
	return `git -C "${target}" checkout -b "${branch}"${base ? ` "${base}"` : ""}`;
}

function priorityClass(priority: number): string {
	if (priority === 1) return styles.priorityUrgent ?? "";
	if (priority === 2) return styles.priorityHigh ?? "";
	if (priority === 3) return styles.priorityMedium ?? "";
	if (priority === 4) return styles.priorityLow ?? "";
	return styles.priorityNone ?? "";
}

function stateClass(stateType: string): string {
	const kind = stateType.toLowerCase();
	if (kind === "started") return styles.stateStarted ?? "";
	if (kind === "completed") return styles.stateCompleted ?? "";
	if (kind === "canceled" || kind === "cancelled") return styles.stateCanceled ?? "";
	if (kind === "backlog" || kind === "triage" || kind === "planned") return styles.stateBacklog ?? "";
	return styles.stateUnstarted ?? "";
}

function priorityRank(priority: number): number {
	return priority === 0 ? 5 : priority;
}

function shortPath(p: string): string {
	return p.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
}

function ArchivedSessionChip({
	id,
	name,
	parent,
}: {
	readonly id: WorkspaceId;
	readonly name: string;
	readonly parent: WorkspaceId | undefined;
}) {
	const navLinks = useLinks();
	const parentHeld = useWorkspace(parent, NO_READ);
	const held = parentHeld.kind === "ready" ? parentHeld.held : undefined;
	const move = held?.can.move;
	const action = useAction(held);

	if (move === undefined) {
		return (
			<span className={styles.sessionChipArchived} title="Archived or unavailable">
				Archived · {name}
			</span>
		);
	}

	return (
		<button
			type="button"
			className={styles.sessionChipArchived}
			disabled={action.pending}
			title="Archived session — click to restore & open"
			onClick={() =>
				void action.run(async (ctx) => {
					await move.archiveWorkspace({ workspace: id, archived: false }, ctx);
					navLinks.open({ kind: "workspace", workspace: id });
				})
			}
		>
			Archived · {name}
		</button>
	);
}

function formatCycleDate(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
	return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function BoardScreen({
	held,
	workspace,
}: Pick<ThingViewProps<typeof BoardKind, ["configured", "defaultFolder", "links", "sessions"]>, "held" | "workspace">) {
	const { configured, defaultFolder, links, sessions } = held.data;
	const read = held.can.read;
	const work = held.can.work;
	const configure = held.can.configure;
	const action = useAction(held);
	const navLinks = useLinks();
	const railRoot = PI_WORKSPACE;
	const rolePlaces = useRolePlaces(railRoot, MAKES_SESSION);
	const allPlaces = useRolePlaces(railRoot, ANY_PLACE);
	const archivedPlaces = useArchived(railRoot);
	const availablePlaces = useMemo(() => {
		if (rolePlaces.kind !== "ready") return [];
		return rolePlaces.rows;
	}, [rolePlaces]);
	const allSessions = useMemo(() => {
		if (allPlaces.kind !== "ready") return [];
		return allPlaces.rows.filter((p) => p.kind === SessionWorkspace.name);
	}, [allPlaces]);
	const archivedById = useMemo(() => {
		const map = new Map<string, { readonly name: string; readonly parent: WorkspaceId }>();
		if (archivedPlaces.kind === "ready") {
			for (const row of archivedPlaces.rows) {
				map.set(row.workspace, { name: row.name, parent: row.parent });
			}
		}
		return map;
	}, [archivedPlaces]);
	const [targetWorkspaceId, setTargetWorkspaceId] = useState<WorkspaceId>(PI_WORKSPACE);
	const placeHeld = useWorkspace(targetWorkspaceId, NO_READ);
	const devices = useThings(targetWorkspaceId, DEVICE_FILTER);
	const deviceId = devices.kind === "ready" ? (devices.rows[0]?.thing as MachineId | undefined) : undefined;
	const { t } = useMessages(messages);

	const [apiKeyInput, setApiKeyInput] = useState("");
	const [defaultFolderInput, setDefaultFolderInput] = useState(defaultFolder);
	const [showSettings, setShowSettings] = useState(false);

	// Top-level tab: Projects vs Cycles (Cycles tab appears automatically when cycles exist in Linear)
	const [activeTab, setActiveTab] = useState<"projects" | "cycles">("projects");
	const [cycles, setCycles] = useState<LinearCycle[]>([]);
	const [loadingCycles, setLoadingCycles] = useState(false);
	const [expandedCycleId, setExpandedCycleId] = useState<string | null>(null);
	const [cycleIssues, setCycleIssues] = useState<Record<string, LinearIssue[]>>({});
	const [loadingCycleId, setLoadingCycleId] = useState<string | null>(null);

	// Step 1: Projects
	const [projects, setProjects] = useState<LinearProject[]>([]);
	const [loadingProjects, setLoadingProjects] = useState(false);
	const [projectQuery, setProjectQuery] = useState("");
	const [activeProject, setActiveProject] = useState<ActiveProject | null>(null);

	// Step 2: Issues for selected project
	const [scope, setScope] = useState<IssueScope>("all");
	const [sortMode, setSortMode] = useState<SortMode>("priority");
	const [query, setQuery] = useState("");
	const [issues, setIssues] = useState<LinearIssue[]>([]);
	const [loadingIssues, setLoadingIssues] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);

	// Branch launcher drawer
	const [selected, setSelected] = useState<LinearIssue | null>(null);
	const [branchName, setBranchName] = useState("");
	const [folder, setFolder] = useState(defaultFolder);
	const [baseBranch, setBaseBranch] = useState("");
	const [mode, setMode] = useState<BranchMode>("branch");
	const [branchResult, setBranchResult] = useState<BranchResult | null>(null);
	const [copiedKind, setCopiedKind] = useState<"prompt" | "command" | null>(null);

	const [repoInfo, setRepoInfo] = useState<RepoInfo | null>(null);
	const [checkingRepo, setCheckingRepo] = useState(false);

	// Inline repository folder browser (issue drawer)
	const [showBrowser, setShowBrowser] = useState(false);
	const [listing, setListing] = useState<DirectoryListing | null>(null);
	const [loadingListing, setLoadingListing] = useState(false);
	const [folderFilter, setFolderFilter] = useState("");

	// Inline folder browser (settings default code folder)
	const [showSettingsBrowser, setShowSettingsBrowser] = useState(false);
	const [settingsListing, setSettingsListing] = useState<DirectoryListing | null>(null);
	const [loadingSettingsListing, setLoadingSettingsListing] = useState(false);
	const [settingsFolderFilter, setSettingsFolderFilter] = useState("");

	useEffect(() => {
		setDefaultFolderInput(defaultFolder);
		if (defaultFolder && folder.trim() === "") setFolder(defaultFolder);
	}, [defaultFolder, folder]);

	const loadCycles = useCallback(async () => {
		if (!configured || read === undefined) return;
		setLoadingCycles(true);
		try {
			const result = await read.listCycles(BACKGROUND_CONTEXT);
			setCycles([...result]);
		} catch {
			// Workspaces without cycles simply hide the tab.
			setCycles([]);
		} finally {
			setLoadingCycles(false);
		}
	}, [configured, read]);

	const toggleCycle = (cycleId: string) => {
		if (expandedCycleId === cycleId) {
			setExpandedCycleId(null);
			return;
		}
		setExpandedCycleId(cycleId);
		if (cycleIssues[cycleId] !== undefined || read === undefined) return;
		setLoadingCycleId(cycleId);
		void read
			.listIssues({ cycleId, scope: "all" }, BACKGROUND_CONTEXT)
			.then((result) => {
				setCycleIssues((prev) => ({ ...prev, [cycleId]: [...result] }));
			})
			.catch((error) => {
				setLoadError(error instanceof Error ? error.message : String(error));
			})
			.finally(() => {
				setLoadingCycleId(null);
			});
	};

	const [linkedStates, setLinkedStates] = useState<
		Readonly<Record<string, { readonly stateName: string; readonly stateType: string }>>
	>({});
	const [showCompletedLinks, setShowCompletedLinks] = useState(false);
	const visibleLinkedIdsKey = useMemo(
		() =>
			links
				.slice(0, 50)
				.map((l) => l.issueId)
				.join(","),
		[links],
	);

	const loadLinkedStates = useCallback(async () => {
		if (!configured || read === undefined || visibleLinkedIdsKey === "") return;
		const issueIds = visibleLinkedIdsKey.split(",").filter((id) => id.length > 0);
		if (issueIds.length === 0) return;
		try {
			const states = await read.listIssueStates({ issueIds }, BACKGROUND_CONTEXT);
			setLinkedStates((prev) => {
				const next: Record<string, { readonly stateName: string; readonly stateType: string }> = { ...prev };
				for (const item of states) {
					next[item.issueId] = { stateName: item.stateName, stateType: item.stateType };
				}
				return next;
			});
		} catch {
			// Best-effort badge refresh; avoid disrupting the project list if Linear is briefly unreachable.
		}
	}, [configured, read, visibleLinkedIdsKey]);

	const loadProjects = useCallback(async () => {
		if (!configured || read === undefined) return;
		setLoadingProjects(true);
		setLoadError(null);
		try {
			const result = await read.listProjects(BACKGROUND_CONTEXT);
			setProjects([...result]);
		} catch (error) {
			setLoadError(error instanceof Error ? error.message : String(error));
		} finally {
			setLoadingProjects(false);
		}
	}, [configured, read]);

	const loadProjectIssues = useCallback(
		async (projectId: string, nextScope: IssueScope) => {
			if (!configured || read === undefined) return;
			setLoadingIssues(true);
			setLoadError(null);
			try {
				const result = await read.listIssues({ projectId, scope: nextScope }, BACKGROUND_CONTEXT);
				setIssues([...result]);
			} catch (error) {
				setLoadError(error instanceof Error ? error.message : String(error));
			} finally {
				setLoadingIssues(false);
			}
		},
		[configured, read],
	);

	useEffect(() => {
		if (configured) {
			void loadProjects();
			void loadCycles();
		}
	}, [configured, loadProjects, loadCycles]);

	useEffect(() => {
		if (configured && visibleLinkedIdsKey !== "") {
			void loadLinkedStates();
		}
	}, [configured, visibleLinkedIdsKey, loadLinkedStates]);

	useEffect(() => {
		if (configured && activeProject !== null) {
			void loadProjectIssues(activeProject.id, scope);
		}
	}, [configured, activeProject, scope, loadProjectIssues]);

	// Debounced live git repository inspection when the launcher drawer is open.
	useEffect(() => {
		if (selected === null || read === undefined) return;
		const target = folder.trim();
		if (target === "") {
			setRepoInfo(null);
			setCheckingRepo(false);
			return;
		}
		let cancelled = false;
		setCheckingRepo(true);
		const timer = setTimeout(() => {
			void read
				.getRepoInfo({ folder: target }, BACKGROUND_CONTEXT)
				.then((info) => {
					if (!cancelled) {
						setRepoInfo(info);
						setCheckingRepo(false);
					}
				})
				.catch(() => {
					if (!cancelled) {
						setRepoInfo(null);
						setCheckingRepo(false);
					}
				});
		}, 350);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [selected, folder, read]);

	const visibleProjects = useMemo(() => {
		const q = projectQuery.trim().toLowerCase();
		if (q === "") return projects;
		return projects.filter(
			(project) =>
				project.name.toLowerCase().includes(q) ||
				project.description.toLowerCase().includes(q) ||
				project.teamKeys.some((key) => key.toLowerCase().includes(q)),
		);
	}, [projects, projectQuery]);

	const visibleIssues = useMemo(() => {
		const q = query.trim().toLowerCase();
		const filtered = issues.filter((issue) => {
			if (q === "") return true;
			return (
				issue.identifier.toLowerCase().includes(q) ||
				issue.title.toLowerCase().includes(q) ||
				issue.teamName.toLowerCase().includes(q) ||
				issue.labels.some((label) => label.toLowerCase().includes(q))
			);
		});
		if (sortMode === "priority") {
			return [...filtered].sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority));
		}
		if (sortMode === "id") {
			return [...filtered].sort((a, b) => a.identifier.localeCompare(b.identifier, undefined, { numeric: true }));
		}
		return filtered;
	}, [issues, query, sortMode]);

	const openProject = (project: ActiveProject) => {
		setActiveProject(project);
		setIssues([]);
		setQuery("");
		setSelected(null);
		setBranchResult(null);
		setLoadError(null);
	};

	const backToProjects = () => {
		setActiveProject(null);
		setIssues([]);
		setSelected(null);
		setBranchResult(null);
		setLoadError(null);
	};

	const linksByIssueId = useMemo(() => {
		const map = new Map<string, IssueLink>();
		for (const link of links) map.set(link.issueId, link);
		return map;
	}, [links]);

	const sessionsByIssueId = useMemo(() => {
		const map = new Map<string, IssueSession[]>();
		for (const s of sessions) {
			const existing = map.get(s.issueId);
			if (existing === undefined) map.set(s.issueId, [s]);
			else existing.push(s);
		}
		return map;
	}, [sessions]);

	const getSessionsForIssue = useCallback(
		(
			issueId: string,
			identifier: string,
		): Array<{ id: string; name: string; archived: boolean; parent: WorkspaceId | undefined }> => {
			const seen = new Set<string>();
			const liveById = new Map(allSessions.map((ws) => [ws.workspace as string, ws.name]));
			const result: Array<{ id: string; name: string; archived: boolean; parent: WorkspaceId | undefined }> = [];
			const liveReady = allPlaces.kind === "ready";
			const archivedReady = archivedPlaces.kind === "ready";
			for (const s of sessionsByIssueId.get(issueId) ?? []) {
				if (!seen.has(s.sessionId)) {
					seen.add(s.sessionId);
					const liveName = liveById.get(s.sessionId);
					if (liveName !== undefined) {
						result.push({ id: s.sessionId, name: liveName, archived: false, parent: undefined });
					} else {
						const archivedInfo = archivedById.get(s.sessionId);
						if (archivedInfo !== undefined) {
							result.push({
								id: s.sessionId,
								name: archivedInfo.name,
								archived: true,
								parent: archivedInfo.parent,
							});
						} else if (liveReady && archivedReady) {
						} else {
							result.push({
								id: s.sessionId,
								name: s.name,
								archived: false,
								parent: undefined,
							});
						}
					}
				}
			}
			const needle = identifier.trim().toLowerCase();
			if (needle.length >= 3) {
				for (const ws of allSessions) {
					if (!seen.has(ws.workspace) && ws.name.toLowerCase().includes(needle)) {
						seen.add(ws.workspace);
						result.push({ id: ws.workspace, name: ws.name, archived: false, parent: undefined });
					}
				}
			}
			return result;
		},
		[sessionsByIssueId, allSessions, allPlaces.kind, archivedPlaces.kind, archivedById],
	);

	// Persist any auto-discovered session by ID once so renaming it later never breaks the link.
	const persistedPairs = useRef<Set<string>>(new Set());
	useEffect(() => {
		if (work === undefined || allSessions.length === 0 || links.length === 0) return;
		for (const link of links) {
			const needle = link.identifier.trim().toLowerCase();
			if (needle.length < 3) continue;
			const savedIds = new Set((sessionsByIssueId.get(link.issueId) ?? []).map((s) => s.sessionId));
			for (const ws of allSessions) {
				if (savedIds.has(ws.workspace)) continue;
				if (!ws.name.toLowerCase().includes(needle)) continue;
				const pairKey = `${link.issueId}:${ws.workspace}`;
				if (persistedPairs.current.has(pairKey)) continue;
				persistedPairs.current.add(pairKey);
				void work
					.linkSession(
						{
							issueId: link.issueId,
							sessionId: ws.workspace,
							name: ws.name,
							workspace: targetWorkspaceId || "global",
						},
						BACKGROUND_CONTEXT,
					)
					.catch(() => {
						persistedPairs.current.delete(pairKey);
					});
			}
		}
	}, [work, allSessions, links, sessionsByIssueId, targetWorkspaceId]);

	const matchWorkspace = useCallback(
		(folderPath: string, projectName: string): WorkspaceId => {
			if (availablePlaces.length === 0) return workspace;
			const baseName = folderPath.trim().replace(/\/+$/, "").split("/").pop()?.toLowerCase() ?? "";
			const projLower = projectName.trim().toLowerCase();
			const byFolder =
				baseName !== ""
					? availablePlaces.find((p) => {
							const pName = p.name.trim().toLowerCase();
							return pName === baseName || baseName.startsWith(`${pName}-`) || pName.includes(baseName);
						})
					: undefined;
			if (byFolder !== undefined) return byFolder.workspace;
			const byProject =
				projLower !== "" ? availablePlaces.find((p) => p.name.trim().toLowerCase() === projLower) : undefined;
			if (byProject !== undefined) return byProject.workspace;
			return workspace;
		},
		[availablePlaces, workspace],
	);

	const selectIssue = (issue: LinearIssue) => {
		const existing = linksByIssueId.get(issue.id);
		const nextFolder = existing?.folder ?? (defaultFolder || folder);
		setSelected(issue);
		setBranchName(existing?.branch ?? slugifyBranchName(issue.identifier, issue.title));
		setFolder(nextFolder);
		setMode(existing?.mode ?? "branch");
		setBaseBranch("");
		setBranchResult(null);
		setCopiedKind(null);
		setTargetWorkspaceId(matchWorkspace(nextFolder, issue.projectName || activeProject?.name || ""));
	};

	const handleUnlink = (issueId: string) => {
		if (work === undefined) return;
		void action.run(async (ctx) => {
			await work.unlinkIssue({ issueId }, ctx);
			setBranchResult(null);
		});
	};

	const handleSaveKey = () => {
		if (configure === undefined || apiKeyInput.trim() === "") return;
		void action.run(async (ctx) => {
			await configure.setApiKey({ apiKey: apiKeyInput.trim() }, ctx);
			setApiKeyInput("");
			setShowSettings(false);
		});
	};

	const handleClearKey = () => {
		if (configure === undefined) return;
		void action.run(async (ctx) => {
			await configure.clearApiKey(ctx);
			setProjects([]);
			setActiveProject(null);
			setIssues([]);
			setSelected(null);
			setBranchResult(null);
		});
	};

	const handleSaveDefaultFolder = () => {
		if (configure === undefined) return;
		void action.run(async (ctx) => {
			await configure.setDefaultFolder({ folder: defaultFolderInput.trim() }, ctx);
			setFolder(defaultFolderInput.trim());
		});
	};

	const handleSaveFolder = () => {
		if (configure === undefined) return;
		void action.run(async (ctx) => {
			await configure.setDefaultFolder({ folder: folder.trim() }, ctx);
		});
	};

	const openWorkSession = async (
		issue: { readonly issueId: string; readonly identifier: string; readonly title: string },
		targetFolder: string,
		ctx: Parameters<Parameters<typeof action.run>[0]>[0],
	) => {
		const make = placeHeld.kind === "ready" ? placeHeld.held.can.make : undefined;
		if (make === undefined || deviceId === undefined) return false;
		const sessionName = `${issue.identifier}: ${issue.title}`.slice(0, 80);
		const { workspace: newSession } = await make.makeWorkspace(
			{
				kind: SessionWorkspace.name,
				name: sessionName,
				input: {
					location: {
						kind: "folder",
						location: { machine: deviceId, folder: targetFolder },
					},
				},
			},
			ctx,
		);
		if (work !== undefined) {
			await work.linkSession(
				{
					issueId: issue.issueId,
					sessionId: newSession,
					name: sessionName,
					workspace: targetWorkspaceId || "global",
				},
				ctx,
			);
		}
		navLinks.open({ kind: "workspace", workspace: newSession });
		return true;
	};

	const handleCreateBranch = () => {
		if (work === undefined || selected === null) return;
		setBranchResult(null);
		void action.run(async (ctx) => {
			const res = await work.createBranch(
				{
					folder: folder.trim(),
					branch: branchName.trim(),
					mode,
					...(baseBranch.trim() === "" ? {} : { baseBranch: baseBranch.trim() }),
					issue: {
						issueId: selected.id,
						identifier: selected.identifier,
						title: selected.title,
						url: selected.url,
						projectName: selected.projectName || activeProject?.name || "",
					},
				},
				ctx,
			);
			setBranchResult(res);
			if (read !== undefined) {
				const refreshed = await read.getRepoInfo({ folder: folder.trim() }, ctx);
				setRepoInfo(refreshed);
			}
			try {
				await navigator.clipboard?.writeText(buildIssuePrompt(selected, res.branch, res.folder));
			} catch {
				// Clipboard optional.
			}
			await openWorkSession(
				{ issueId: selected.id, identifier: selected.identifier, title: selected.title },
				res.folder,
				ctx,
			);
		});
	};

	const handleStartSessionOnly = (
		issue: { readonly issueId: string; readonly identifier: string; readonly title: string },
		targetFolder: string,
	) => {
		void action.run(async (ctx) => {
			await openWorkSession(issue, targetFolder, ctx);
		});
	};

	const loadFolders = useCallback(
		async (targetPath?: string) => {
			if (read === undefined) return;
			setLoadingListing(true);
			try {
				const result = await read.listFolders(
					targetPath === undefined || targetPath.trim() === "" ? {} : { path: targetPath.trim() },
					BACKGROUND_CONTEXT,
				);
				setListing(result);
				setFolderFilter("");
			} catch (error) {
				setLoadError(error instanceof Error ? error.message : String(error));
			} finally {
				setLoadingListing(false);
			}
		},
		[read],
	);

	const openOrToggleBrowser = () => {
		if (showBrowser) {
			setShowBrowser(false);
			return;
		}
		setShowBrowser(true);
		void loadFolders(folder.trim() || defaultFolder.trim());
	};

	const pickRepoFolder = (selectedPath: string) => {
		setFolder(selectedPath);
		setShowBrowser(false);
		if (selected !== null) {
			setTargetWorkspaceId(matchWorkspace(selectedPath, selected.projectName || activeProject?.name || ""));
		}
	};

	const visibleEntries = useMemo(() => {
		if (listing === null) return [];
		const q = folderFilter.trim().toLowerCase();
		if (q === "") return listing.entries;
		return listing.entries.filter((entry) => entry.name.toLowerCase().includes(q));
	}, [listing, folderFilter]);

	const loadSettingsFolders = useCallback(
		async (targetPath?: string) => {
			if (read === undefined) return;
			setLoadingSettingsListing(true);
			try {
				const result = await read.listFolders(
					targetPath === undefined || targetPath.trim() === "" ? {} : { path: targetPath.trim() },
					BACKGROUND_CONTEXT,
				);
				setSettingsListing(result);
				setSettingsFolderFilter("");
			} catch (error) {
				setLoadError(error instanceof Error ? error.message : String(error));
			} finally {
				setLoadingSettingsListing(false);
			}
		},
		[read],
	);

	const openOrToggleSettingsBrowser = () => {
		if (showSettingsBrowser) {
			setShowSettingsBrowser(false);
			return;
		}
		setShowSettingsBrowser(true);
		void loadSettingsFolders(defaultFolderInput.trim() || defaultFolder.trim());
	};

	const visibleSettingsEntries = useMemo(() => {
		if (settingsListing === null) return [];
		const q = settingsFolderFilter.trim().toLowerCase();
		if (q === "") return settingsListing.entries;
		return settingsListing.entries.filter((entry) => entry.name.toLowerCase().includes(q));
	}, [settingsListing, settingsFolderFilter]);

	const copyText = async (text: string, kind: "prompt" | "command") => {
		try {
			await navigator.clipboard.writeText(text);
			setCopiedKind(kind);
			setTimeout(() => setCopiedKind(null), 1800);
		} catch {
			setCopiedKind(null);
		}
	};

	if (!configured) {
		return (
			<div className={styles.setupCard}>
				<Heading level={2}>{t("setupTitle")}</Heading>
				<Text>{t("setupBody")}</Text>
				{configure !== undefined && (
					<Stack gap="small">
						<Input
							type="password"
							value={apiKeyInput}
							placeholder={t("apiKeyPlaceholder")}
							onChange={(event) => setApiKeyInput(event.target.value)}
						/>
						<Button pending={action.pending} disabled={apiKeyInput.trim() === ""} onClick={handleSaveKey}>
							{t("saveKey")}
						</Button>
					</Stack>
				)}
				<ErrorLine text={action.error} />
			</div>
		);
	}

	const settingsCard = showSettings && configure !== undefined && (
		<Card>
			<Stack gap="medium">
				<Strong>{t("settings")}</Strong>
				<div className={styles.field}>
					<span className={styles.fieldLabel}>{t("defaultFolderLabel")}</span>
					<div className={styles.inlineInputRow}>
						<Input
							value={defaultFolderInput}
							placeholder={t("repoFolderPlaceholder")}
							onChange={(event) => setDefaultFolderInput(event.target.value)}
						/>
						{read !== undefined && (
							<Button hierarchy="secondary" onClick={openOrToggleSettingsBrowser}>
								{showSettingsBrowser ? t("closeBrowser") : t("browse")}
							</Button>
						)}
						<Button hierarchy="secondary" pending={action.pending} onClick={handleSaveDefaultFolder}>
							{t("saveFolder")}
						</Button>
					</div>
					{showSettingsBrowser && (
						<div className={styles.browser}>
							{settingsListing !== null && settingsListing.quickRoots.length > 0 && (
								<div className={styles.pills}>
									{settingsListing.quickRoots.map((root) => (
										<button
											key={root.path}
											type="button"
											className={`${styles.pill} ${settingsListing.currentPath === root.path ? styles.pillActive : ""}`}
											onClick={() => void loadSettingsFolders(root.path)}
										>
											{root.label}
										</button>
									))}
								</div>
							)}
							<div className={styles.browserBar}>
								<Button
									hierarchy="tertiary"
									density="compact"
									disabled={!settingsListing?.parentPath || loadingSettingsListing}
									onClick={() => {
										if (settingsListing?.parentPath) void loadSettingsFolders(settingsListing.parentPath);
									}}
								>
									{t("parentFolder")}
								</Button>
								<span className={styles.browserPath} title={settingsListing?.currentPath ?? ""}>
									{settingsListing?.currentPath ?? "…"}
								</span>
								{settingsListing !== null && (
									<Button
										hierarchy="primary"
										density="compact"
										onClick={() => {
											setDefaultFolderInput(settingsListing.currentPath);
											setShowSettingsBrowser(false);
										}}
									>
										{t("useFolder")}
									</Button>
								)}
							</div>
							<Input
								value={settingsFolderFilter}
								placeholder={t("filterFoldersPlaceholder")}
								onChange={(event) => setSettingsFolderFilter(event.target.value)}
							/>
							{settingsListing?.error ? (
								<span className={styles.repoStatusError}>{settingsListing.error}</span>
							) : visibleSettingsEntries.length === 0 ? (
								<span className={styles.metaText}>{loadingSettingsListing ? "…" : t("noSubfolders")}</span>
							) : (
								<div className={styles.browserList}>
									{visibleSettingsEntries.map((entry) => (
										<div key={entry.path} className={styles.browserRow}>
											<button
												type="button"
												className={styles.browserNameBtn}
												onClick={() => void loadSettingsFolders(entry.path)}
											>
												<span className={styles.browserName}>
													{entry.isGitRepo ? "📦" : "📁"} {entry.name}
												</span>
												{entry.isGitRepo && <span className={styles.gitBadge}>{t("gitBadge")}</span>}
											</button>
											<Button
												hierarchy="secondary"
												density="compact"
												onClick={() => {
													setDefaultFolderInput(entry.path);
													setShowSettingsBrowser(false);
												}}
											>
												{t("selectFolder")}
											</Button>
										</div>
									))}
								</div>
							)}
						</div>
					)}
					<span className={styles.metaText}>{t("defaultFolderHint")}</span>
				</div>
				<div className={styles.field}>
					<span className={styles.fieldLabel}>{t("apiKeyLabel")}</span>
					<Input
						type="password"
						value={apiKeyInput}
						placeholder={t("apiKeyPlaceholder")}
						onChange={(event) => setApiKeyInput(event.target.value)}
					/>
					<div className={styles.actionsRow}>
						<Button pending={action.pending} disabled={apiKeyInput.trim() === ""} onClick={handleSaveKey}>
							{t("saveKey")}
						</Button>
						<Button hierarchy="secondary" pending={action.pending} onClick={handleClearKey}>
							{t("clearKey")}
						</Button>
					</div>
				</div>
			</Stack>
		</Card>
	);

	// Step 1: Projects / Cycles view
	if (activeProject === null) {
		const isCycles = activeTab === "cycles" && cycles.length > 0;
		return (
			<div className={styles.root}>
				<div className={styles.header}>
					<div className={styles.headerLeft}>
						<Heading level={2}>{t("kindTitle")}</Heading>
						<span className={styles.countBadge}>{isCycles ? cycles.length : visibleProjects.length}</span>
					</div>
					<div className={styles.headerActions}>
						<Button
							hierarchy="secondary"
							pending={loadingProjects || loadingCycles}
							onClick={() => {
								void loadProjects();
								void loadCycles();
								void loadLinkedStates();
							}}
						>
							{t("refresh")}
						</Button>
						{configure !== undefined && (
							<Button hierarchy="tertiary" onClick={() => setShowSettings((open) => !open)}>
								{t("settings")}
							</Button>
						)}
					</div>
				</div>

				{settingsCard}

				{cycles.length > 0 && (
					<div className={styles.tabs}>
						<button
							type="button"
							className={`${styles.tab} ${!isCycles ? styles.tabActive : ""}`}
							onClick={() => setActiveTab("projects")}
						>
							{t("tabProjects")} ({projects.length})
						</button>
						<button
							type="button"
							className={`${styles.tab} ${isCycles ? styles.tabActive : ""}`}
							onClick={() => setActiveTab("cycles")}
						>
							{t("tabCycles")} ({cycles.length})
						</button>
					</div>
				)}

				{isCycles ? (
					<div className={styles.cycleList}>
						<ErrorLine text={loadError ?? action.error} />
						{cycles.map((cycle) => {
							const expanded = expandedCycleId === cycle.id;
							const items = cycleIssues[cycle.id] ?? [];
							const isLoading = loadingCycleId === cycle.id;
							const badgeLabel = cycle.isActive
								? t("cycleActive")
								: cycle.isFuture
									? t("cycleUpcoming")
									: t("cyclePast");
							const badgeStyle = cycle.isActive
								? styles.stateStarted
								: cycle.isFuture
									? styles.stateUnstarted
									: styles.stateBacklog;
							return (
								<div key={cycle.id} className={styles.cycleCard} data-linear-cycle={cycle.name}>
									<button type="button" className={styles.cycleHeader} onClick={() => toggleCycle(cycle.id)}>
										<div className={styles.cycleHeaderTop}>
											<div className={styles.cycleHeaderLeft}>
												<span className={styles.groupChevron}>{expanded ? "▾" : "▸"}</span>
												<span className={styles.projectCardName}>{cycle.name}</span>
												<span className={`${styles.statePill} ${badgeStyle}`}>{badgeLabel}</span>
												{cycle.teamKey && <span className={styles.metaText}>{cycle.teamKey}</span>}
											</div>
											<span className={styles.metaText}>
												{formatCycleDate(cycle.startsAt)} – {formatCycleDate(cycle.endsAt)} ·{" "}
												{cycle.progress}%
											</span>
										</div>
										<div className={styles.progressTrack}>
											<div className={styles.progressFill} style={{ width: `${cycle.progress}%` }} />
										</div>
									</button>
									{expanded && (
										<div className={styles.cycleBody}>
											{isLoading ? (
												<div className={styles.row}>
													<span className={styles.metaText}>{t("loadingIssues")}</span>
												</div>
											) : items.length === 0 ? (
												<div className={styles.row}>
													<span className={styles.metaText}>{t("emptyTitle")}</span>
												</div>
											) : (
												items.map((issue) => {
													const linked = linksByIssueId.get(issue.id);
													return (
														<div
															key={issue.id}
															className={styles.row}
															data-linear-issue={issue.identifier}
														>
															<button
																type="button"
																className={styles.rowMain}
																onClick={() => {
																	setActiveProject({
																		id: issue.projectName || "__none__",
																		name: issue.projectName || cycle.name,
																		url: "",
																	});
																	selectIssue(issue);
																}}
															>
																<div className={styles.rowTop}>
																	<span
																		className={`${styles.priorityDot} ${priorityClass(issue.priority)}`}
																		title={issue.priorityLabel}
																	/>
																	<span className={styles.identifier}>{issue.identifier}</span>
																	<span className={styles.issueTitle}>{issue.title}</span>
																</div>
																<div className={styles.rowMeta}>
																	<span
																		className={`${styles.statePill} ${stateClass(issue.stateType)}`}
																	>
																		{issue.stateName}
																	</span>
																	{linked !== undefined && (
																		<span className={styles.linkedBadge}>⎇ {linked.branch}</span>
																	)}
																	{(sessionsByIssueId.get(issue.id)?.length ?? 0) > 0 && (
																		<span className={styles.labelChip}>
																			{sessionsByIssueId.get(issue.id)?.length}{" "}
																			{sessionsByIssueId.get(issue.id)?.length === 1
																				? "session"
																				: "sessions"}
																		</span>
																	)}
																	{issue.projectName && (
																		<span className={styles.metaText}>{issue.projectName}</span>
																	)}
																</div>
															</button>
															<Button
																hierarchy="secondary"
																density="compact"
																onClick={() => {
																	setActiveProject({
																		id: issue.projectName || "__none__",
																		name: issue.projectName || cycle.name,
																		url: "",
																	});
																	selectIssue(issue);
																}}
															>
																{t("startWork")}
															</Button>
														</div>
													);
												})
											)}
										</div>
									)}
								</div>
							);
						})}
					</div>
				) : (
					<>
						<div className={styles.searchRow}>
							<div className={styles.searchInput}>
								<Input
									value={projectQuery}
									placeholder={t("searchProjectsPlaceholder")}
									onChange={(event) => setProjectQuery(event.target.value)}
								/>
							</div>
						</div>

						<ErrorLine text={loadError ?? action.error} />

						{links.length > 0 && (() => {
							const isFinished = (issueId: string) => {
								const kind = linkedStates[issueId]?.stateType.toLowerCase();
								return kind === "completed" || kind === "canceled" || kind === "cancelled";
							};
							const activeLinks = links.filter((link) => !isFinished(link.issueId));
							const completedLinks = links.filter((link) => isFinished(link.issueId));

							const renderLinkedCard = (link: IssueLink) => {
								const issueSessions = getSessionsForIssue(link.issueId, link.identifier);
								const issueState = linkedStates[link.issueId];
								return (
									<div key={link.issueId} className={styles.linkedRow} data-linked-issue={link.identifier}>
										<div className={styles.linkedCardHeader}>
											<span className={styles.identifier}>{link.identifier}</span>
											<span className={styles.issueTitle}>{link.title}</span>
											{issueState !== undefined && (
												<span
													className={`${styles.statePill} ${styles.linkedStatePill} ${stateClass(issueState.stateType)}`}
												>
													{issueState.stateName}
												</span>
											)}
										</div>
										<div className={styles.linkedCardBody}>
											<div className={styles.linkedFieldRow}>
												<span className={styles.linkedFieldLabel}>Branch</span>
												<span className={styles.linkedBadge} title={link.branch}>
													⎇ {link.branch}
												</span>
											</div>
											{link.projectName && (
												<div className={styles.linkedFieldRow}>
													<span className={styles.linkedFieldLabel}>Project</span>
													<span className={styles.metaText}>{link.projectName}</span>
												</div>
											)}
											<div className={styles.linkedFieldRow}>
												<span className={styles.linkedFieldLabel}>Repo</span>
												<span className={styles.branchCode}>{shortPath(link.folder)}</span>
											</div>
											{issueSessions.length > 0 && (
												<div className={styles.linkedFieldRow}>
													<span className={styles.linkedFieldLabel}>Sessions</span>
													<div className={styles.pills}>
														{issueSessions.map((s) =>
															s.archived ? (
																<ArchivedSessionChip
																	key={s.id}
																	id={s.id as WorkspaceId}
																	name={s.name}
																	parent={s.parent}
																/>
															) : (
																<button
																	key={s.id}
																	type="button"
																	className={styles.sessionChip}
																	onClick={() =>
																		navLinks.open({
																			kind: "workspace",
																			workspace: s.id as WorkspaceId,
																		})
																	}
																>
																	💬 {s.name}
																</button>
															),
														)}
													</div>
												</div>
											)}
										</div>
										<div className={styles.linkedRowActions}>
											<Button
												hierarchy="secondary"
												density="compact"
												onClick={() => handleStartSessionOnly(link, link.folder)}
											>
												{t("startWorkSession")}
											</Button>
											{link.url && (
												<Link href={link.url} target="_blank" rel="noreferrer">
													Linear ↗
												</Link>
											)}
											{work !== undefined && (
												<Button
													hierarchy="tertiary"
													density="compact"
													onClick={() => handleUnlink(link.issueId)}
												>
													{t("unlink")}
												</Button>
											)}
										</div>
									</div>
								);
							};

							return (
								<div className={styles.list}>
									{activeLinks.slice(0, 8).map(renderLinkedCard)}
									{completedLinks.length > 0 && (
										<div className={styles.completedLinksSection}>
											<div className={styles.completedLinksBar}>
												<button
													type="button"
													className={styles.completedLinksToggle}
													onClick={() => setShowCompletedLinks((open) => !open)}
												>
													<span>{showCompletedLinks ? "▾" : "▸"}</span>
													<span>Completed ({completedLinks.length})</span>
												</button>
												{showCompletedLinks && work !== undefined && (
													<Button
														hierarchy="tertiary"
														density="compact"
														onClick={() => {
															void action.run(async (ctx) => {
																for (const link of completedLinks) {
																	await work.unlinkIssue({ issueId: link.issueId }, ctx);
																}
															});
														}}
													>
														Clear completed
													</Button>
												)}
											</div>
											{showCompletedLinks && (
												<div className={styles.completedLinksList}>{completedLinks.map(renderLinkedCard)}</div>
											)}
										</div>
									)}
								</div>
							);
						})()}

						{loadingProjects && projects.length === 0 ? (
							<Text>{t("loadingProjects")}</Text>
						) : visibleProjects.length === 0 && projectQuery.trim() !== "" ? (
							<EmptyState.Root>
								<EmptyState.Title level={3}>{t("emptyProjectsTitle")}</EmptyState.Title>
								<EmptyState.Description>{t("emptyProjectsBody")}</EmptyState.Description>
							</EmptyState.Root>
						) : (
							<div className={styles.projectGrid}>
								{visibleProjects.map((project) => (
									<button
										key={project.id}
										type="button"
										className={styles.projectCard}
										data-linear-project={project.name}
										onClick={() => openProject({ id: project.id, name: project.name, url: project.url })}
									>
										<div className={styles.projectCardTop}>
											<span className={styles.projectCardName}>{project.name}</span>
											<span className={`${styles.statePill} ${stateClass(project.state)}`}>
												{project.state}
											</span>
										</div>
										<span className={styles.projectCardDesc}>{project.description || " "}</span>
										<div className={styles.progressTrack}>
											<div className={styles.progressFill} style={{ width: `${project.progress}%` }} />
										</div>
										<div className={styles.projectCardMeta}>
											<span>
												{[project.teamKeys.join(", "), project.leadName].filter(Boolean).join(" · ") || " "}
											</span>
											<span>{project.progress}%</span>
										</div>
									</button>
								))}

								{projectQuery.trim() === "" && (
									<button
										type="button"
										className={styles.projectCard}
										data-linear-project={t("noProjectIssues")}
										onClick={() => openProject({ id: "__none__", name: t("noProjectIssues"), url: "" })}
									>
										<div className={styles.projectCardTop}>
											<span className={styles.projectCardName}>{t("noProjectIssues")}</span>
										</div>
										<span className={styles.projectCardDesc}>{t("noProjectBody")}</span>
									</button>
								)}
							</div>
						)}
					</>
				)}
			</div>
		);
	}

	// Step 2: Issues for selected project
	return (
		<div className={styles.root}>
			<div className={styles.header}>
				<div className={styles.headerLeft}>
					<Button hierarchy="tertiary" density="compact" onClick={backToProjects}>
						{t("backToProjects")}
					</Button>
					<Heading level={2}>{activeProject.name}</Heading>
					<span className={styles.countBadge}>{visibleIssues.length}</span>
				</div>
				<div className={styles.headerActions}>
					{activeProject.url && (
						<Link href={activeProject.url} target="_blank" rel="noreferrer">
							{t("openInLinear")}
						</Link>
					)}
					<Button
						hierarchy="secondary"
						pending={loadingIssues}
						onClick={() => void loadProjectIssues(activeProject.id, scope)}
					>
						{t("refresh")}
					</Button>
					{configure !== undefined && (
						<Button hierarchy="tertiary" onClick={() => setShowSettings((open) => !open)}>
							{t("settings")}
						</Button>
					)}
				</div>
			</div>

			{settingsCard}

			<div className={styles.toolbar}>
				<div className={styles.searchRow}>
					<div className={styles.searchInput}>
						<Input
							value={query}
							placeholder={t("searchPlaceholder")}
							onChange={(event) => setQuery(event.target.value)}
						/>
					</div>
					<Button
						hierarchy={scope === "all" ? "primary" : "secondary"}
						density="compact"
						onClick={() => setScope("all")}
					>
						{t("scopeAll")}
					</Button>
					<Button
						hierarchy={scope === "assigned" ? "primary" : "secondary"}
						density="compact"
						onClick={() => setScope("assigned")}
					>
						{t("scopeAssigned")}
					</Button>
				</div>

				<div className={styles.filterRow}>
					<div className={styles.pills}>
						<button
							type="button"
							className={`${styles.pill} ${sortMode === "priority" ? styles.pillActive : ""}`}
							onClick={() => setSortMode("priority")}
						>
							{t("sortPriority")}
						</button>
						<button
							type="button"
							className={`${styles.pill} ${sortMode === "updated" ? styles.pillActive : ""}`}
							onClick={() => setSortMode("updated")}
						>
							{t("sortUpdated")}
						</button>
						<button
							type="button"
							className={`${styles.pill} ${sortMode === "id" ? styles.pillActive : ""}`}
							onClick={() => setSortMode("id")}
						>
							{t("sortId")}
						</button>
					</div>
				</div>
			</div>

			<ErrorLine text={loadError ?? action.error} />

			{selected !== null && (
				<div className={styles.drawer}>
					<div className={styles.drawerHeader}>
						<Stack gap="xxSmall">
							<div className={styles.drawerTitleRow}>
								<span className={`${styles.priorityDot} ${priorityClass(selected.priority)}`} />
								<span className={styles.identifier}>{selected.identifier}</span>
								<span className={`${styles.statePill} ${stateClass(selected.stateType)}`}>
									{selected.stateName}
								</span>
								{selected.teamKey && <span className={styles.metaText}>{selected.teamKey}</span>}
								{selected.assigneeName && <span className={styles.metaText}>· {selected.assigneeName}</span>}
							</div>
							<Heading level={3}>{selected.title}</Heading>
						</Stack>
						<div className={styles.actionsRow}>
							<Link href={selected.url} target="_blank" rel="noreferrer">
								{t("openInLinear")}
							</Link>
							<Button hierarchy="tertiary" density="compact" onClick={() => setSelected(null)}>
								{t("cancel")}
							</Button>
						</div>
					</div>

					{linksByIssueId.get(selected.id) !== undefined && (
						<div className={styles.linkedCard}>
							<span>
								{t("linkedTo")}{" "}
								<span className={styles.branchCode}>⎇ {linksByIssueId.get(selected.id)?.branch}</span> ·{" "}
								<span className={styles.metaText}>{linksByIssueId.get(selected.id)?.folder}</span>
							</span>
							<div className={styles.actionsRow}>
								<Button
									hierarchy="secondary"
									density="compact"
									onClick={() => {
										const linked = linksByIssueId.get(selected.id);
										if (linked !== undefined) {
											handleStartSessionOnly(
												{ issueId: selected.id, identifier: selected.identifier, title: selected.title },
												linked.folder,
											);
										}
									}}
								>
									{t("startWorkSession")}
								</Button>
								{work !== undefined && (
									<Button hierarchy="tertiary" density="compact" onClick={() => handleUnlink(selected.id)}>
										{t("unlink")}
									</Button>
								)}
							</div>
						</div>
					)}

					{getSessionsForIssue(selected.id, selected.identifier).length > 0 && (
						<div className={styles.field}>
							<span className={styles.fieldLabel}>{t("sessionsLabel")}</span>
							<div className={styles.pills}>
								{getSessionsForIssue(selected.id, selected.identifier).map((s) =>
									s.archived ? (
										<ArchivedSessionChip
											key={s.id}
											id={s.id as WorkspaceId}
											name={s.name}
											parent={s.parent}
										/>
									) : (
										<button
											key={s.id}
											type="button"
											className={styles.sessionChip}
											onClick={() => navLinks.open({ kind: "workspace", workspace: s.id as WorkspaceId })}
										>
											💬 {s.name}
										</button>
									),
								)}
							</div>
						</div>
					)}

					{selected.description.trim().length > 0 && <Markdown text={selected.description.trim()} />}

					<div className={styles.formGrid}>
						<div className={styles.field}>
							<span className={styles.fieldLabel}>{t("branchName")}</span>
							<Input value={branchName} onChange={(event) => setBranchName(event.target.value)} />
						</div>
						<div className={styles.field}>
							<span className={styles.fieldLabel}>{t("baseBranch")}</span>
							<Input
								value={baseBranch}
								placeholder={t("baseBranchPlaceholder")}
								onChange={(event) => setBaseBranch(event.target.value)}
							/>
						</div>
						<div className={styles.fieldWide}>
							<span className={styles.fieldLabel}>{t("repoFolder")}</span>
							<div className={styles.inlineInputRow}>
								<Input
									value={folder}
									placeholder={t("repoFolderPlaceholder")}
									onChange={(event) => setFolder(event.target.value)}
								/>
								{read !== undefined && (
									<Button hierarchy="secondary" onClick={openOrToggleBrowser}>
										{showBrowser ? t("closeBrowser") : t("browse")}
									</Button>
								)}
								{configure !== undefined && (
									<Button hierarchy="secondary" pending={action.pending} onClick={handleSaveFolder}>
										{t("saveFolder")}
									</Button>
								)}
							</div>
							{showBrowser && (
								<div className={styles.browser}>
									{listing !== null && (listing.quickRoots.length > 0 || defaultFolder.trim() !== "") && (
										<div className={styles.pills}>
											{defaultFolder.trim() !== "" && (
												<button
													type="button"
													className={`${styles.pill} ${listing.currentPath === defaultFolder.trim() ? styles.pillActive : ""}`}
													onClick={() => void loadFolders(defaultFolder.trim())}
												>
													{defaultFolder.trim()}
												</button>
											)}
											{listing.quickRoots
												.filter(
													(root) =>
														root.label !== defaultFolder.trim() && root.path !== defaultFolder.trim(),
												)
												.map((root) => (
													<button
														key={root.path}
														type="button"
														className={`${styles.pill} ${listing.currentPath === root.path ? styles.pillActive : ""}`}
														onClick={() => void loadFolders(root.path)}
													>
														{root.label}
													</button>
												))}
										</div>
									)}
									<div className={styles.browserBar}>
										<Button
											hierarchy="tertiary"
											density="compact"
											disabled={!listing?.parentPath || loadingListing}
											onClick={() => {
												if (listing?.parentPath) void loadFolders(listing.parentPath);
											}}
										>
											{t("parentFolder")}
										</Button>
										<span className={styles.browserPath} title={listing?.currentPath ?? ""}>
											{listing?.currentPath ?? "…"}
										</span>
										{listing?.isGitRepo && (
											<Button
												hierarchy="primary"
												density="compact"
												onClick={() => pickRepoFolder(listing.currentPath)}
											>
												{t("useThisFolder")}
											</Button>
										)}
									</div>
									<Input
										value={folderFilter}
										placeholder={t("filterFoldersPlaceholder")}
										onChange={(event) => setFolderFilter(event.target.value)}
									/>
									{listing?.error ? (
										<span className={styles.repoStatusError}>{listing.error}</span>
									) : visibleEntries.length === 0 ? (
										<span className={styles.metaText}>{loadingListing ? "…" : t("noSubfolders")}</span>
									) : (
										<div className={styles.browserList}>
											{visibleEntries.map((entry) => (
												<div key={entry.path} className={styles.browserRow}>
													<button
														type="button"
														className={styles.browserNameBtn}
														onClick={() => void loadFolders(entry.path)}
													>
														<span className={styles.browserName}>
															{entry.isGitRepo ? "📦" : "📁"} {entry.name}
														</span>
														{entry.isGitRepo && <span className={styles.gitBadge}>{t("gitBadge")}</span>}
													</button>
													{entry.isGitRepo && (
														<Button
															hierarchy="secondary"
															density="compact"
															onClick={() => pickRepoFolder(entry.path)}
														>
															{t("selectFolder")}
														</Button>
													)}
												</div>
											))}
										</div>
									)}
								</div>
							)}
						</div>
					</div>

					{folder.trim() !== "" && (checkingRepo || repoInfo !== null) && (
						<div className={styles.repoStatus}>
							{checkingRepo ? (
								<span className={styles.metaText}>{t("checkingRepo")}</span>
							) : repoInfo?.valid ? (
								<>
									<span className={styles.branchCode}>{repoInfo.currentBranch}</span>
									{repoInfo.dirtyCount === 0 ? (
										<span className={styles.repoStatusOk}>{t("cleanRepo")}</span>
									) : (
										<span className={styles.repoStatusWarn}>
											{repoInfo.dirtyCount} uncommitted {repoInfo.dirtyCount === 1 ? "change" : "changes"}
											{mode === "branch" ? ` — ${t("dirtyHint")}` : ""}
										</span>
									)}
								</>
							) : repoInfo?.error ? (
								<span className={styles.repoStatusError}>{repoInfo.error}</span>
							) : null}
						</div>
					)}

					<div className={styles.pills}>
						<button
							type="button"
							className={`${styles.pill} ${mode === "branch" ? styles.pillActive : ""}`}
							onClick={() => setMode("branch")}
						>
							{t("modeBranch")}
						</button>
						<button
							type="button"
							className={`${styles.pill} ${mode === "worktree" ? styles.pillActive : ""}`}
							onClick={() => setMode("worktree")}
						>
							{t("modeWorktree")}
						</button>
					</div>

					<div className={styles.field}>
						<span className={styles.fieldLabel}>{t("targetWorkspaceLabel")}</span>
						<div className={styles.pills}>
							{availablePlaces.length === 0 ? (
								<button
									type="button"
									className={`${styles.pill} ${styles.pillActive}`}
									onClick={() => setTargetWorkspaceId(railRoot)}
								>
									{t("globalWorkspace")}
								</button>
							) : (
								availablePlaces.map((p) => (
									<button
										key={p.workspace}
										type="button"
										className={`${styles.pill} ${targetWorkspaceId === p.workspace ? styles.pillActive : ""}`}
										onClick={() => setTargetWorkspaceId(p.workspace)}
									>
										{p.workspace === railRoot ? t("globalWorkspace") : p.name}
									</button>
								))
							)}
						</div>
					</div>

					<div className={styles.actionsRow}>
						{work !== undefined && (
							<Button
								hierarchy="primary"
								pending={action.pending}
								disabled={folder.trim() === "" || branchName.trim() === ""}
								onClick={handleCreateBranch}
							>
								{mode === "worktree" ? t("createWorktree") : t("createBranch")}
							</Button>
						)}
						<Button
							hierarchy="secondary"
							onClick={() =>
								void copyText(
									buildIssuePrompt(
										selected,
										branchResult?.branch ?? branchName,
										branchResult?.folder ?? folder,
									),
									"prompt",
								)
							}
						>
							{copiedKind === "prompt" ? t("copied") : t("copyPrompt")}
						</Button>
						<Button
							hierarchy="tertiary"
							onClick={() => void copyText(buildGitCommand(folder, branchName, mode, baseBranch), "command")}
						>
							{copiedKind === "command" ? t("copied") : t("copyCommand")}
						</Button>
					</div>

					{branchResult !== null && (
						<div className={styles.resultBanner} data-branch-result={branchResult.branch}>
							{branchResult.message}
						</div>
					)}
				</div>
			)}

			{loadingIssues && issues.length === 0 ? (
				<Text>{t("loadingIssues")}</Text>
			) : visibleIssues.length === 0 ? (
				<EmptyState.Root>
					<EmptyState.Title level={3}>{t("emptyTitle")}</EmptyState.Title>
					<EmptyState.Description>{t("emptyBody")}</EmptyState.Description>
				</EmptyState.Root>
			) : (
				<div className={styles.list}>
					{visibleIssues.map((issue) => {
						const isSelected = selected?.id === issue.id;
						const linked = linksByIssueId.get(issue.id);
						return (
							<div
								key={issue.id}
								data-linear-issue={issue.identifier}
								className={`${styles.row} ${isSelected ? styles.rowSelected : ""}`}
							>
								<button type="button" className={styles.rowMain} onClick={() => selectIssue(issue)}>
									<div className={styles.rowTop}>
										<span
											className={`${styles.priorityDot} ${priorityClass(issue.priority)}`}
											title={issue.priorityLabel}
										/>
										<span className={styles.identifier}>{issue.identifier}</span>
										<span className={styles.issueTitle}>{issue.title}</span>
									</div>
									<div className={styles.rowMeta}>
										<span className={`${styles.statePill} ${stateClass(issue.stateType)}`}>
											{issue.stateName}
										</span>
										{linked !== undefined && <span className={styles.linkedBadge}>⎇ {linked.branch}</span>}
										{(sessionsByIssueId.get(issue.id)?.length ?? 0) > 0 && (
											<span className={styles.labelChip}>
												{sessionsByIssueId.get(issue.id)?.length}{" "}
												{sessionsByIssueId.get(issue.id)?.length === 1 ? "session" : "sessions"}
											</span>
										)}
										{issue.labels.slice(0, 3).map((label) => (
											<span key={label} className={styles.labelChip}>
												{label}
											</span>
										))}
										<span className={styles.metaText}>
											{[issue.teamKey, issue.assigneeName].filter(Boolean).join(" · ")}
										</span>
									</div>
								</button>
								<Button
									hierarchy={isSelected ? "primary" : "secondary"}
									density="compact"
									onClick={() => selectIssue(issue)}
								>
									{t("startWork")}
								</Button>
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
}
