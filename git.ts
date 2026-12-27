// Safe git repo inspection, branch creation, and worktree management on the server machine.
import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { BranchMode, BranchResult, DirectoryListing, FolderEntry, RepoInfo } from "./contract.ts";
import { isSafeBranchName } from "./linear-api.ts";

const execFileAsync = promisify(execFile);

/** Expands a leading `~` to the user's home directory. */
export function expandHomePath(input: string): string {
	const trimmed = input.trim();
	if (trimmed === "~") return homedir();
	if (trimmed.startsWith("~/")) return path.join(homedir(), trimmed.slice(2));
	return trimmed;
}

async function runGit(args: string[], cwd: string): Promise<string> {
	const { stdout } = await execFileAsync("git", args, {
		cwd,
		timeout: 20_000,
		maxBuffer: 1024 * 1024,
	});
	return stdout.trim();
}

async function refExists(repoRoot: string, ref: string): Promise<boolean> {
	try {
		await runGit(["show-ref", "--verify", "--quiet", ref], repoRoot);
		return true;
	} catch {
		return false;
	}
}

const IGNORED_DIRS = new Set(["node_modules", "Library", "Applications", ".Trash", "dist", "build", "target"]);

function isGitDirectory(dirPath: string): boolean {
	return existsSync(path.join(dirPath, ".git"));
}

function getQuickRoots(): Array<{ label: string; path: string }> {
	const home = homedir();
	const candidates = [
		{ label: "~", path: home },
		{ label: "~/code", path: path.join(home, "code") },
		{ label: "~/Developer", path: path.join(home, "Developer") },
		{ label: "~/workspace", path: path.join(home, "workspace") },
		{ label: "~/plugins", path: path.join(home, "plugins") },
		{ label: "~/src", path: path.join(home, "src") },
	];
	return candidates.filter((entry) => existsSync(entry.path));
}

/** Lists subfolders of the given path for the inline repository browser, flagging git repos first. */
export function listDirectoryFolders(inputPath?: string): DirectoryListing {
	const raw = (inputPath ?? "").trim();
	const target = path.resolve(raw === "" ? homedir() : expandHomePath(raw));
	if (!existsSync(target)) {
		return {
			currentPath: target,
			parentPath: path.dirname(target),
			isGitRepo: false,
			entries: [],
			quickRoots: getQuickRoots(),
			error: `Folder not found: ${target}`,
		};
	}

	let entries: FolderEntry[] = [];
	try {
		const dirents = readdirSync(target, { withFileTypes: true });
		entries = dirents
			.filter((entry) => {
				if (!entry.isDirectory()) return false;
				if (entry.name.startsWith(".")) return false;
				if (IGNORED_DIRS.has(entry.name)) return false;
				return true;
			})
			.map((entry): FolderEntry => {
				const fullPath = path.join(target, entry.name);
				return {
					name: entry.name,
					path: fullPath,
					isGitRepo: isGitDirectory(fullPath),
				};
			})
			.sort((a, b) => {
				if (a.isGitRepo !== b.isGitRepo) return a.isGitRepo ? -1 : 1;
				return a.name.localeCompare(b.name);
			})
			.slice(0, 200);
	} catch (error) {
		return {
			currentPath: target,
			parentPath: path.dirname(target),
			isGitRepo: isGitDirectory(target),
			entries: [],
			quickRoots: getQuickRoots(),
			error: error instanceof Error ? error.message : String(error),
		};
	}

	const parent = path.dirname(target);
	return {
		currentPath: target,
		parentPath: parent === target ? "" : parent,
		isGitRepo: isGitDirectory(target),
		entries,
		quickRoots: getQuickRoots(),
		error: "",
	};
}

/** Inspects a repository folder: current branch, uncommitted change count, and local branches. */
export async function inspectGitRepo(folder: string): Promise<RepoInfo> {
	const trimmed = folder.trim();
	if (trimmed === "") {
		return { valid: false, repoRoot: "", currentBranch: "", dirtyCount: 0, branches: [], error: "" };
	}
	const expandedFolder = path.resolve(expandHomePath(trimmed));
	if (!existsSync(expandedFolder)) {
		return {
			valid: false,
			repoRoot: "",
			currentBranch: "",
			dirtyCount: 0,
			branches: [],
			error: `Folder not found: ${expandedFolder}`,
		};
	}

	let repoRoot: string;
	try {
		repoRoot = await runGit(["rev-parse", "--show-toplevel"], expandedFolder);
	} catch {
		return {
			valid: false,
			repoRoot: "",
			currentBranch: "",
			dirtyCount: 0,
			branches: [],
			error: "Not a git repository.",
		};
	}

	let currentBranch = "";
	try {
		currentBranch = await runGit(["rev-parse", "--abbrev-ref", "HEAD"], repoRoot);
	} catch {
		currentBranch = "(detached)";
	}

	let dirtyCount = 0;
	try {
		const statusOut = await runGit(["status", "--porcelain"], repoRoot);
		dirtyCount = statusOut === "" ? 0 : statusOut.split("\n").length;
	} catch {
		dirtyCount = 0;
	}

	let branches: string[] = [];
	try {
		const branchesOut = await runGit(["for-each-ref", "--format=%(refname:short)", "refs/heads/"], repoRoot);
		branches =
			branchesOut === ""
				? []
				: branchesOut
						.split("\n")
						.map((b) => b.trim())
						.filter((b) => b.length > 0)
						.slice(0, 50);
	} catch {
		branches = [];
	}

	return {
		valid: true,
		repoRoot,
		currentBranch,
		dirtyCount,
		branches,
		error: "",
	};
}

/** Creates (or checks out) a branch or worktree for a Linear issue in the given repository folder. */
export async function createGitBranch(input: {
	folder: string;
	branch: string;
	mode?: BranchMode;
	baseBranch?: string;
}): Promise<BranchResult> {
	const branch = input.branch.trim();
	if (!isSafeBranchName(branch)) {
		throw new Error(`Invalid branch name: "${branch}".`);
	}

	const mode: BranchMode = input.mode ?? "branch";
	const expandedFolder = path.resolve(expandHomePath(input.folder));
	if (!existsSync(expandedFolder)) {
		throw new Error(`Folder does not exist: ${expandedFolder}`);
	}

	let repoRoot: string;
	try {
		repoRoot = await runGit(["rev-parse", "--show-toplevel"], expandedFolder);
	} catch {
		throw new Error(`Not a git repository: ${expandedFolder}`);
	}

	const baseBranch = (input.baseBranch ?? "").trim();
	if (baseBranch !== "" && !isSafeBranchName(baseBranch)) {
		throw new Error(`Invalid base branch name: "${baseBranch}".`);
	}

	const branchExists = await refExists(repoRoot, `refs/heads/${branch}`);

	if (mode === "worktree") {
		const repoName = path.basename(repoRoot);
		const safeSlug = branch.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
		const worktreePath = path.join(path.dirname(repoRoot), `${repoName}-${safeSlug}`);
		if (existsSync(worktreePath)) {
			return {
				branch,
				folder: worktreePath,
				created: false,
				mode,
				message: `Worktree already exists at ${worktreePath}.`,
			};
		}
		if (branchExists) {
			await runGit(["worktree", "add", worktreePath, branch], repoRoot);
			return {
				branch,
				folder: worktreePath,
				created: false,
				mode,
				message: `Checked out existing branch "${branch}" in worktree ${worktreePath}.`,
			};
		}
		const args = ["worktree", "add", "-b", branch, worktreePath];
		if (baseBranch !== "") args.push(baseBranch);
		await runGit(args, repoRoot);
		return {
			branch,
			folder: worktreePath,
			created: true,
			mode,
			message: `Created branch "${branch}" in worktree ${worktreePath}.`,
		};
	}

	if (branchExists) {
		await runGit(["checkout", branch], repoRoot);
		return {
			branch,
			folder: repoRoot,
			created: false,
			mode,
			message: `Switched to existing branch "${branch}" in ${repoRoot}.`,
		};
	}

	const args = ["checkout", "-b", branch];
	if (baseBranch !== "") args.push(baseBranch);
	await runGit(args, repoRoot);
	return {
		branch,
		folder: repoRoot,
		created: true,
		mode,
		message: `Created and switched to branch "${branch}" in ${repoRoot}.`,
	};
}
