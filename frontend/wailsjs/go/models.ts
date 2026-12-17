export namespace main {
	
	export class BranchInfo {
	    name: string;
	    protected: boolean;
	
	    static createFrom(source: any = {}) {
	        return new BranchInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.protected = source["protected"];
	    }
	}
	export class BranchPreset {
	    id: string;
	    label?: string;
	    head: string;
	    base: string;
	
	    static createFrom(source: any = {}) {
	        return new BranchPreset(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.label = source["label"];
	        this.head = source["head"];
	        this.base = source["base"];
	    }
	}
	export class CommitCheckItem {
	    name: string;
	    status: string;
	    conclusion: string;
	    html_url: string;
	    source: string;
	
	    static createFrom(source: any = {}) {
	        return new CommitCheckItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.status = source["status"];
	        this.conclusion = source["conclusion"];
	        this.html_url = source["html_url"];
	        this.source = source["source"];
	    }
	}
	export class LocalProject {
	    name: string;
	    path: string;
	    linkedRepo?: string;
	
	    static createFrom(source: any = {}) {
	        return new LocalProject(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	        this.linkedRepo = source["linkedRepo"];
	    }
	}
	export class ConfigView {
	    githubToken: string;
	    hasToken: boolean;
	    repositories: string[];
	    localProjects: LocalProject[];
	    globalPresets: BranchPreset[];
	    projectPresets: Record<string, Array<BranchPreset>>;
	    selectedRepo: string;
	    selectedLocalPath: string;
	    configPath: string;
	
	    static createFrom(source: any = {}) {
	        return new ConfigView(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.githubToken = source["githubToken"];
	        this.hasToken = source["hasToken"];
	        this.repositories = source["repositories"];
	        this.localProjects = this.convertValues(source["localProjects"], LocalProject);
	        this.globalPresets = this.convertValues(source["globalPresets"], BranchPreset);
	        this.projectPresets = this.convertValues(source["projectPresets"], Array<BranchPreset>, true);
	        this.selectedRepo = source["selectedRepo"];
	        this.selectedLocalPath = source["selectedLocalPath"];
	        this.configPath = source["configPath"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class LocalFileChange {
	    path: string;
	    code: string;
	    staged: boolean;
	    untracked: boolean;
	    conflict: boolean;
	
	    static createFrom(source: any = {}) {
	        return new LocalFileChange(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.code = source["code"];
	        this.staged = source["staged"];
	        this.untracked = source["untracked"];
	        this.conflict = source["conflict"];
	    }
	}
	export class LocalRepoStatus {
	    path: string;
	    branch: string;
	    hasUpstream: boolean;
	    ahead: number;
	    behind: number;
	    conflicted: LocalFileChange[];
	    staged: LocalFileChange[];
	    unstaged: LocalFileChange[];
	    untracked: LocalFileChange[];
	
	    static createFrom(source: any = {}) {
	        return new LocalRepoStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.branch = source["branch"];
	        this.hasUpstream = source["hasUpstream"];
	        this.ahead = source["ahead"];
	        this.behind = source["behind"];
	        this.conflicted = this.convertValues(source["conflicted"], LocalFileChange);
	        this.staged = this.convertValues(source["staged"], LocalFileChange);
	        this.unstaged = this.convertValues(source["unstaged"], LocalFileChange);
	        this.untracked = this.convertValues(source["untracked"], LocalFileChange);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class GitCommandResult {
	    success: boolean;
	    output: string;
	    hasConflicts: boolean;
	    status?: LocalRepoStatus;
	
	    static createFrom(source: any = {}) {
	        return new GitCommandResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.success = source["success"];
	        this.output = source["output"];
	        this.hasConflicts = source["hasConflicts"];
	        this.status = this.convertValues(source["status"], LocalRepoStatus);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class GitHubUser {
	    login: string;
	    name: string;
	    avatar_url: string;
	    html_url: string;
	
	    static createFrom(source: any = {}) {
	        return new GitHubUser(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.login = source["login"];
	        this.name = source["name"];
	        this.avatar_url = source["avatar_url"];
	        this.html_url = source["html_url"];
	    }
	}
	
	
	
	export class MergeResult {
	    sha: string;
	    merged: boolean;
	    message: string;
	
	    static createFrom(source: any = {}) {
	        return new MergeResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sha = source["sha"];
	        this.merged = source["merged"];
	        this.message = source["message"];
	    }
	}
	export class PRFile {
	    sha: string;
	    filename: string;
	    previous_filename?: string;
	    status: string;
	    additions: number;
	    deletions: number;
	    changes: number;
	    patch?: string;
	
	    static createFrom(source: any = {}) {
	        return new PRFile(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sha = source["sha"];
	        this.filename = source["filename"];
	        this.previous_filename = source["previous_filename"];
	        this.status = source["status"];
	        this.additions = source["additions"];
	        this.deletions = source["deletions"];
	        this.changes = source["changes"];
	        this.patch = source["patch"];
	    }
	}
	export class PRRef {
	    ref: string;
	    label: string;
	    sha: string;
	
	    static createFrom(source: any = {}) {
	        return new PRRef(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.ref = source["ref"];
	        this.label = source["label"];
	        this.sha = source["sha"];
	    }
	}
	export class PullRequestDetail {
	    number: number;
	    title: string;
	    body: string;
	    state: string;
	    draft: boolean;
	    merged: boolean;
	    mergeable?: boolean;
	    mergeable_state: string;
	    html_url: string;
	    created_at: string;
	    updated_at: string;
	    commits: number;
	    additions: number;
	    deletions: number;
	    changed_files: number;
	    user: GitHubUser;
	    head: PRRef;
	    base: PRRef;
	
	    static createFrom(source: any = {}) {
	        return new PullRequestDetail(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.number = source["number"];
	        this.title = source["title"];
	        this.body = source["body"];
	        this.state = source["state"];
	        this.draft = source["draft"];
	        this.merged = source["merged"];
	        this.mergeable = source["mergeable"];
	        this.mergeable_state = source["mergeable_state"];
	        this.html_url = source["html_url"];
	        this.created_at = source["created_at"];
	        this.updated_at = source["updated_at"];
	        this.commits = source["commits"];
	        this.additions = source["additions"];
	        this.deletions = source["deletions"];
	        this.changed_files = source["changed_files"];
	        this.user = this.convertValues(source["user"], GitHubUser);
	        this.head = this.convertValues(source["head"], PRRef);
	        this.base = this.convertValues(source["base"], PRRef);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class PRWorkspaceResponse {
	    repo: string;
	    pr?: PullRequestDetail;
	    files: PRFile[];
	    createdNew: boolean;
	
	    static createFrom(source: any = {}) {
	        return new PRWorkspaceResponse(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.repo = source["repo"];
	        this.pr = this.convertValues(source["pr"], PullRequestDetail);
	        this.files = this.convertValues(source["files"], PRFile);
	        this.createdNew = source["createdNew"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class PullRequestSummary {
	    number: number;
	    title: string;
	    state: string;
	    draft: boolean;
	    html_url: string;
	    created_at: string;
	    updated_at: string;
	    user: GitHubUser;
	    head: PRRef;
	    base: PRRef;
	
	    static createFrom(source: any = {}) {
	        return new PullRequestSummary(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.number = source["number"];
	        this.title = source["title"];
	        this.state = source["state"];
	        this.draft = source["draft"];
	        this.html_url = source["html_url"];
	        this.created_at = source["created_at"];
	        this.updated_at = source["updated_at"];
	        this.user = this.convertValues(source["user"], GitHubUser);
	        this.head = this.convertValues(source["head"], PRRef);
	        this.base = this.convertValues(source["base"], PRRef);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class RepoWorkspaceData {
	    repo: string;
	    branches: BranchInfo[];
	    openPRs: PullRequestSummary[];
	
	    static createFrom(source: any = {}) {
	        return new RepoWorkspaceData(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.repo = source["repo"];
	        this.branches = this.convertValues(source["branches"], BranchInfo);
	        this.openPRs = this.convertValues(source["openPRs"], PullRequestSummary);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class WorkflowRunItem {
	    id: number;
	    name: string;
	    head_branch: string;
	    head_sha: string;
	    status: string;
	    conclusion: string;
	    created_at: string;
	    updated_at: string;
	    html_url: string;
	
	    static createFrom(source: any = {}) {
	        return new WorkflowRunItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.head_branch = source["head_branch"];
	        this.head_sha = source["head_sha"];
	        this.status = source["status"];
	        this.conclusion = source["conclusion"];
	        this.created_at = source["created_at"];
	        this.updated_at = source["updated_at"];
	        this.html_url = source["html_url"];
	    }
	}

}

