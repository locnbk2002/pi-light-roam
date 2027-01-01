// What the page asks the server about pull requests, and what it gets. Data only: every facet imports it. A GitLab merge
// request is a pull request here; the page says it in the host's own words.

import {
	arr,
	bool,
	EpochMs,
	int,
	lit,
	MessageSchema,
	method,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { pullRequestsPlugin } from "./plugin.ts";

/** A host's name, with its port if it has one. It can't start as an option of a program does. */
export const HostName = str({ max: 255, pattern: "^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::[0-9]{1,5})?$" });

/** A repository's whole path on its host, such as `owner/name` or `group/below/name`; no part of it is `.` or `..`. */
export const RepoName = str({
	max: 500,
	pattern: "^(?!.*(?:^|/)\\.{1,2}(?:/|$))[A-Za-z0-9_.][A-Za-z0-9_.-]*(?:/[A-Za-z0-9_.][A-Za-z0-9_.-]*)+$",
});

/** A commit's full hash, SHA-1 or SHA-256. */
export const Hash = str({ pattern: "^(?:[0-9a-f]{40}|[0-9a-f]{64})$" });

/** A branch's short name as Git allows it. */
export const BranchName = str({ min: 1, max: 255, pattern: "^(?![-/])(?!.*\\.\\.)[^\\0-\\x20~^:?*\\[\\\\\\x7f]+$" });

/** An account's name on a host. */
export const Login = str({ min: 1, max: 255, pattern: "^[A-Za-z0-9_.][A-Za-z0-9_.-]*$" });

/** Which software a host runs. */
export const Provider = oneOf("github", "gitlab");
export type Provider = Static<typeof Provider>;

/** One pull request, by where it is. */
export const Ref = obj({ host: HostName, repo: RepoName, number: int({ min: 1 }) });
export type Ref = Static<typeof Ref>;

/** A pull request in a list. `source` names the repository too when it is another one. */
export const Summary = obj({
	provider: Provider,
	ref: Ref,
	title: str(),
	url: str(),
	state: oneOf("open", "merged", "closed"),
	draft: bool(),
	author: str(),
	source: str(),
	target: str(),
	updatedAt: EpochMs,
});
export type Summary = Static<typeof Summary>;

/** The most characters of one comment or description; `cut` says that there is more. */
export const BODY_MAX = 20_000;

/** One comment. */
export const Note = obj({ id: str(), author: str(), body: str(), cut: bool(), at: EpochMs, url: str() });
export type Note = Static<typeof Note>;

/** A conversation about the changes, its first comment first. */
export const Thread = obj({
	id: str(),
	path: opt(str()),
	line: opt(int({ min: 0 })),
	resolved: bool(),
	/** Whether the account may resolve it, or open it again. */
	resolvable: bool(),
	notes: arr(Note),
});
export type Thread = Static<typeof Thread>;

/** What a host numbers: a run or one of its jobs. */
export const HostId = str({ pattern: "^[0-9]{1,20}$" });

const CheckState = oneOf("passed", "failed", "running", "waiting", "skipped");

/** A check, status or job at the newest commit. `id` is another one when it runs again. */
export const Check = obj({
	id: str(),
	name: str(),
	state: CheckState,
	url: str(),
	/** The job whose log can be read, and its repository. */
	job: opt(obj({ repo: RepoName, id: HostId })),
});
export type Check = Static<typeof Check>;

/** A GitHub workflow run or a GitLab pipeline. */
export const Run = obj({
	id: HostId,
	name: str(),
	branch: str(),
	/** What started it, in the host's word. */
	event: str(),
	state: CheckState,
	at: EpochMs,
	url: str(),
	/** Whether what failed in it can run again, and whether it can be stopped. */
	again: bool(),
	stop: bool(),
});
export type Run = Static<typeof Run>;

export const Job = obj({
	id: HostId,
	name: str(),
	state: CheckState,
	url: str(),
	/** Whether there is a log to read yet. */
	log: bool(),
	again: bool(),
	stop: bool(),
});
export type Job = Static<typeof Job>;

/** What a person does to a run or a job. */
export const RunAction = obj({ kind: oneOf("retryRun", "cancelRun", "retryJob", "cancelJob"), id: HostId });
export type RunAction = Static<typeof RunAction>;

/** A changed file. */
export const File = obj({
	path: str(),
	/** Its name before, when that was another one. */
	from: opt(str()),
	state: oneOf("added", "removed", "renamed", "modified"),
	added: int({ min: 0 }),
	removed: int({ min: 0 }),
	/** The changes as Git writes them, from the first `@@`; empty for a binary or too large file. */
	patch: str(),
});
export type File = Static<typeof File>;

/** The changes of a pull request at `head`. `version`: GitLab's number of them, as the target moves under one commit too. */
const Version = union([HostId, lit("")]);
export const Files = obj({ head: union([Hash, lit("")]), version: Version, files: arr(File), cut: bool() });
export type Files = Static<typeof Files>;

export const MergeMethod = oneOf("merge", "squash", "rebase");
export type MergeMethod = Static<typeof MergeMethod>;

/** A pull request whole, as the account sees it. */
export const Details = obj({
	summary: Summary,
	/** The newest commit: what an approval or a merge is about. Empty for one without commits. */
	head: union([Hash, lit("")]),
	body: str(),
	bodyCut: bool(),
	merge: obj({
		state: oneOf("ready", "blocked", "behind", "conflict", "checking", "draft", "closed"),
		/** The host's own word for it. */
		why: str(),
		/** The ways the account may merge it, the usual one first; none: it may not. */
		methods: arr(MergeMethod),
	}),
	review: obj({
		state: oneOf("approved", "changes", "needed", "none"),
		approvers: arr(str()),
		/** Whether the account may approve it now. */
		offered: bool(),
		/** Whether it may ask for changes. */
		changes: bool(),
	}),
	checks: arr(Check),
	threads: arr(Thread),
	notes: arr(Note),
	/** There are more checks or comments than these. */
	cut: bool(),
});
export type Details = Static<typeof Details>;

/** An account a program on the machine is signed in with. */
export const Account = obj({ provider: Provider, host: HostName, login: str() });
export type Account = Static<typeof Account>;

/** Where a new pull request for the branch may go. */
export const Target = obj({ host: HostName, provider: Provider, repo: RepoName, base: str() });
export type Target = Static<typeof Target>;

/** What is known about a session's branch. */
export const Found = union([
	obj({ kind: lit("noRepository") }),
	obj({ kind: lit("detached") }),
	/** No remote is on a host that `gh` or `glab` is signed in to. `hosts` are those the remotes name. */
	obj({ kind: lit("noHost"), hosts: arr(str()) }),
	obj({
		kind: lit("ready"),
		branch: str(),
		/** The open ones first, then the ones changed last. */
		requests: arr(Summary),
		/** What to make a new one of; `without` says why there is nothing. */
		create: opt(
			obj({
				source: RepoName,
				/** The account it is made as. */
				login: Login,
				targets: arr(Target, { min: 1 }),
				title: str(),
				/** The host has other commits of the branch than the folder. */
				differs: bool(),
			}),
		),
		/** Nothing to make one of: the branch is on no host yet, others are merged into it, or its repository is archived. */
		without: opt(union([lit("notPushed"), lit("isBase"), lit("archived")])),
		/** The repositories that could not be asked, with the reason. */
		problems: arr(obj({ repo: str(), why: MessageSchema })),
	}),
]);
export type Found = Static<typeof Found>;

/** The repositories on hosts that a folder's remotes lead to, the one of its branch first. */
export const Places = union([
	obj({ kind: lit("noRepository") }),
	obj({ kind: lit("noHost"), hosts: arr(str()) }),
	obj({
		kind: lit("ready"),
		/** Empty for a detached HEAD. */
		branch: str(),
		places: arr(obj({ host: HostName, provider: Provider, repo: RepoName }), { min: 1 }),
	}),
]);
export type Places = Static<typeof Places>;

/** Which pull requests of a repository are listed: `mine` in any state. */
export const Which = oneOf("open", "review", "mine", "merged");
export type Which = Static<typeof Which>;

/** The most repositories listed of one folder. */
export const REPOSITORIES_MAX = 200;

/** A repository or worktree on the machine. */
export const Repository = obj({
	root: str({ min: 1 }),
	/** As the person reads it: its path from the session's folder. */
	name: str(),
	/** Empty for a detached HEAD. */
	branch: str(),
});
export type Repository = Static<typeof Repository>;

/** A comment to write. */
const Body = str({ min: 1, max: 30_000, pattern: "\\S" });

/** What a person does to a pull request. What is about a commit names the one they saw. */
export const Action = union([
	obj({ kind: lit("comment"), body: Body }),
	obj({ kind: lit("reply"), thread: str({ min: 1, max: 200 }), body: Body }),
	obj({ kind: lit("resolve"), thread: str({ min: 1, max: 200 }), resolved: bool() }),
	obj({ kind: lit("approve"), head: Hash }),
	obj({ kind: lit("merge"), head: Hash, method: MergeMethod }),
]);
export type Action = Static<typeof Action>;

/** A comment on one line of a file. A kept line has both numbers, an added one `new`, a removed one `old`. */
export const LineComment = obj({
	path: str({ min: 1, max: 4096 }),
	from: opt(str({ min: 1, max: 4096 })),
	old: opt(int({ min: 1 })),
	new: opt(int({ min: 1 })),
	body: Body,
});
export type LineComment = Static<typeof LineComment>;

/** The most comments of one review. */
export const COMMENTS_MAX = 50;

export const Verdict = oneOf("comment", "approve", "changes");
export type Verdict = Static<typeof Verdict>;

/** A review of the changes at `head`. */
export const Review = obj({
	head: Hash,
	version: Version,
	verdict: Verdict,
	body: str({ max: 30_000 }),
	comments: arr(LineComment, { max: COMMENTS_MAX }),
});
export type Review = Static<typeof Review>;

/** Whether the session's agent is woken by a pull request. `stopped`: it was, until too many messages. */
export const Watching = oneOf("off", "on", "stopped");
export type Watching = Static<typeof Watching>;

const AT = { machine: MachineId, ref: Ref };
const IN = { machine: MachineId, host: HostName, repo: RepoName };

/**
 * The pull requests of a session, for a person present in it with Use of the machine: everything is read and done with
 * the accounts that `gh` and `glab` are signed in with there. Each call checks that right again.
 */
export const PullRequests = pullRequestsPlugin.remote("session", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** The repositories around and below a folder, the one worked in last first. */
		repositories: method(obj({ at: LocationInput }), obj({ repositories: arr(Repository), cut: bool() })),
		/** The pull requests of the branch checked out in a folder. */
		find: method(obj({ at: LocationInput }), Found),
		/** One whole, the account it was read as, all that could be, and whether it is watched. */
		read: method(obj(AT), obj({ details: Details, login: str(), logins: arr(str()), watching: Watching })),
		/** `login`: the account the person sees; it is done as that one or not at all. */
		act: method(obj({ ...AT, login: Login, action: Action })),
		/** The repositories on hosts that the folder's remotes lead to. */
		places: method(obj({ at: LocationInput }), Places),
		/** The newest pull requests of a repository. */
		list: method(obj({ ...IN, which: Which }), obj({ requests: arr(Summary), cut: bool(), login: str() })),
		/** The changed files of one. */
		files: method(obj(AT), Files),
		/**
		 * Sends a review. `comments` tells how many of its comments were sent, in their order, and `body` whether its text
		 * was: GitLab takes them one by one, so `why` may have stopped it on the way. `doubt`: the host gave no answer, so
		 * that many of the next comments, the text and the verdict may be there or not.
		 */
		review: method(
			obj({ ...AT, login: Login, review: Review }),
			obj({ comments: int({ min: 0 }), body: bool(), why: opt(MessageSchema), doubt: opt(obj({ comments: int({ min: 0 }), body: bool(), verdict: bool() })) }),
		),
		/** The newest runs: of `branch`, of the default branch, or of all. `may`: the account may start and stop them. */
		runs: method(
			obj({ ...IN, of: union([obj({ kind: lit("branch"), branch: BranchName }), obj({ kind: oneOf("default", "all") })]) }),
			obj({ runs: arr(Run), login: str(), may: bool() }),
		),
		/** A run as it is now, with its jobs. */
		jobs: method(obj({ ...IN, run: HostId }), obj({ run: Run, jobs: arr(Job), cut: bool() })),
		/** The end of a job's log. */
		log: method(obj({ ...IN, job: HostId }), obj({ text: str(), cut: bool() })),
		/** Runs again what failed, or stops what runs. */
		control: method(obj({ ...IN, login: Login, action: RunAction })),
		/** Makes one of `branch`, if that is still checked out in `at`. */
		create: method(
			obj({
				at: LocationInput,
				host: HostName,
				login: Login,
				source: RepoName,
				branch: BranchName,
				repo: RepoName,
				base: BranchName,
				title: str({ min: 1, max: 255, pattern: "\\S" }),
				body: str({ max: 30_000 }),
				draft: bool(),
			}),
			Ref,
		),
		/** From now on a repository is asked as this account. */
		use: method(obj({ machine: MachineId, host: HostName, repo: RepoName, login: Login })),
		/** Wakes the session's agent on new comments and failed checks, or no longer. */
		watch: method(obj({ ...AT, login: Login, on: bool() })),
	},
});

/** What one account has to do on its host; `why`: it could not be asked. */
export const Waiting = obj({
	account: Account,
	mine: arr(Summary),
	review: arr(Summary),
	cut: bool(),
	why: opt(MessageSchema),
});
export type Waiting = Static<typeof Waiting>;

/** The pull requests of every account on This device, for the owner. */
export const Inbox = pullRequestsPlugin.remote("inbox", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { list: method(obj({}), obj({ accounts: arr(Waiting) })) },
});

/** The inbox's app. */
export const InboxApp = pullRequestsPlugin.app("inbox");

/** One thing a watch tells of. */
export const News = obj({ kind: oneOf("comment", "check"), text: str(), url: str() });
export type News = Static<typeof News>;

/** A message of a watch in a transcript. */
export const WatchNews = pullRequestsPlugin.entry<{
	readonly title: string;
	readonly url: string;
	readonly news: News[];
}>("news");
