package main

import (
	"context"
	"fmt"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// RepoWorkspaceData bundles branches and open PRs for a selected repository.
type RepoWorkspaceData struct {
	Repo     string               `json:"repo"`
	Branches []BranchInfo         `json:"branches"`
	OpenPRs  []PullRequestSummary `json:"openPRs"`
}

// PRWorkspaceResponse bundles full PR details, changed files, and whether it was newly created.
type PRWorkspaceResponse struct {
	Repo       string             `json:"repo"`
	PR         *PullRequestDetail `json:"pr"`
	Files      []PRFile           `json:"files"`
	CreatedNew bool               `json:"createdNew"`
}

// App is the main Wails-bound backend controller.
type App struct {
	ctx      context.Context
	store    *ConfigStore
	github   *GitHubService
	localGit *LocalGitService
}

// NewApp creates a new App instance with initialized ConfigStore, GitHubService, and LocalGitService.
func NewApp() (*App, error) {
	store, err := NewConfigStore()
	if err != nil {
		return nil, err
	}
	return &App{
		store:    store,
		github:   NewGitHubService(),
		localGit: NewLocalGitService(),
	}, nil
}

// startup is called by Wails when the application starts.
func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
}

func (a *App) activeContext() context.Context {
	if a.ctx != nil {
		return a.ctx
	}
	return context.Background()
}

// GetConfig returns the current persisted configuration.
func (a *App) GetConfig() ConfigView {
	return a.store.GetView()
}

// SaveToken persists the GitHub Personal Access Token.
func (a *App) SaveToken(token string) (ConfigView, error) {
	if err := a.store.SetToken(token); err != nil {
		return ConfigView{}, err
	}
	return a.store.GetView(), nil
}

// TestConnection validates the given PAT (or the stored PAT if empty) against GET /user.
func (a *App) TestConnection(token string) (*GitHubUser, error) {
	effective := strings.TrimSpace(token)
	if effective == "" {
		effective = a.store.Token()
	}
	return a.github.TestConnection(a.activeContext(), effective)
}

// AddRepository adds an owner/repo entry to config.json.
func (a *App) AddRepository(repo string) (ConfigView, error) {
	return a.store.AddRepository(repo)
}

// RemoveRepository removes an owner/repo entry from config.json.
func (a *App) RemoveRepository(repo string) (ConfigView, error) {
	return a.store.RemoveRepository(repo)
}

// SelectLocalDirectory opens a native OS folder picker dialog.
func (a *App) SelectLocalDirectory() (string, error) {
	return runtime.OpenDirectoryDialog(a.activeContext(), runtime.OpenDialogOptions{
		Title: "Select Local Git Repository Folder",
	})
}

// AddLocalProject adds or updates a local Git project in config.json.
func (a *App) AddLocalProject(name, path, linkedRepo string) (ConfigView, error) {
	return a.store.AddLocalProject(name, path, linkedRepo)
}

// RemoveLocalProject removes a local Git project from config.json.
func (a *App) RemoveLocalProject(path string) (ConfigView, error) {
	return a.store.RemoveLocalProject(path)
}

// SelectLocalProject persists the active local project path and returns its git status.
func (a *App) SelectLocalProject(path string) (*LocalRepoStatus, error) {
	if err := a.store.SetSelectedLocalPath(path); err != nil {
		return nil, err
	}
	if strings.TrimSpace(path) == "" {
		return nil, nil
	}
	return a.localGit.GetLocalRepoStatus(a.activeContext(), path)
}

// GetLocalRepoStatus inspects the current branch, ahead/behind, and changed files.
func (a *App) GetLocalRepoStatus(path string) (*LocalRepoStatus, error) {
	return a.localGit.GetLocalRepoStatus(a.activeContext(), path)
}

// GetLocalFileDiff returns the unified diff for a staged, unstaged, or untracked file.
func (a *App) GetLocalFileDiff(path, filePath string, staged bool) (string, error) {
	return a.localGit.GetLocalFileDiff(a.activeContext(), path, filePath, staged)
}

// StageFiles stages the specified files in the local git repository.
func (a *App) StageFiles(path string, files []string) error {
	return a.localGit.StageFiles(a.activeContext(), path, files)
}

// StageAll stages all changes in the local git repository.
func (a *App) StageAll(path string) error {
	return a.localGit.StageAll(a.activeContext(), path)
}

// UnstageFiles unstages the specified files in the local git repository.
func (a *App) UnstageFiles(path string, files []string) error {
	return a.localGit.UnstageFiles(a.activeContext(), path, files)
}

// DiscardFile discards unstaged changes or deletes an untracked file.
func (a *App) DiscardFile(path, filePath string, untracked bool) error {
	return a.localGit.DiscardFile(a.activeContext(), path, filePath, untracked)
}

// Commit commits staged changes with the provided message.
func (a *App) Commit(path, message string) (*GitCommandResult, error) {
	return a.localGit.Commit(a.activeContext(), path, message)
}

// Pull runs git pull in the local repository.
func (a *App) Pull(path string) (*GitCommandResult, error) {
	return a.localGit.Pull(a.activeContext(), path)
}

// Push runs git push in the local repository.
func (a *App) Push(path string) (*GitCommandResult, error) {
	return a.localGit.Push(a.activeContext(), path)
}

// OpenInVSCode opens the repository or a specific file in VS Code.
func (a *App) OpenInVSCode(path, filePath string) error {
	return a.localGit.OpenInVSCode(a.activeContext(), path, filePath)
}

// GetCommitChecks fetches check runs and workflow runs for a commit SHA.
func (a *App) GetCommitChecks(repo, sha string) ([]CommitCheckItem, error) {
	owner, name, err := parseRepoSlug(repo)
	if err != nil {
		return nil, err
	}
	return a.github.GetCommitChecks(a.activeContext(), a.store.Token(), owner, name, sha)
}

// GetRepoWorkflowRuns fetches recent and running GitHub Actions workflow runs for a repository.
func (a *App) GetRepoWorkflowRuns(repo string) ([]WorkflowRunItem, error) {
	owner, name, err := parseRepoSlug(repo)
	if err != nil {
		return nil, err
	}
	return a.github.GetRepoWorkflowRuns(a.activeContext(), a.store.Token(), owner, name)
}

// SavePreset saves a branch pair preset globally or for a specific repository.
func (a *App) SavePreset(scope, repo, head, base, label string) (ConfigView, error) {
	return a.store.SavePreset(scope, repo, head, base, label)
}

// DeletePreset deletes a saved branch pair preset by ID.
func (a *App) DeletePreset(scope, repo, id string) (ConfigView, error) {
	return a.store.DeletePreset(scope, repo, id)
}

// SelectRepository persists the active repository and concurrently fetches its branches and open PRs.
func (a *App) SelectRepository(repo string) (RepoWorkspaceData, error) {
	owner, name, err := parseRepoSlug(repo)
	if err != nil {
		return RepoWorkspaceData{}, err
	}
	if err := a.store.SetSelectedRepo(repo); err != nil {
		return RepoWorkspaceData{}, err
	}

	token := a.store.Token()
	ctx := a.activeContext()

	var (
		branches []BranchInfo
		openPRs  []PullRequestSummary
		brErr    error
		prErr    error
		wg       sync.WaitGroup
	)

	wg.Add(2)
	go func() {
		defer wg.Done()
		branches, brErr = a.github.ListBranches(ctx, token, owner, name)
	}()
	go func() {
		defer wg.Done()
		openPRs, prErr = a.github.ListOpenPRs(ctx, token, owner, name)
	}()
	wg.Wait()

	if brErr != nil {
		return RepoWorkspaceData{}, brErr
	}
	if prErr != nil {
		return RepoWorkspaceData{}, prErr
	}

	return RepoWorkspaceData{
		Repo:     repo,
		Branches: branches,
		OpenPRs:  openPRs,
	}, nil
}

// RefreshBranches fetches all branches for the given repository.
func (a *App) RefreshBranches(repo string) ([]BranchInfo, error) {
	owner, name, err := parseRepoSlug(repo)
	if err != nil {
		return nil, err
	}
	return a.github.ListBranches(a.activeContext(), a.store.Token(), owner, name)
}

// ListOpenPRs fetches currently open pull requests for the given repository.
func (a *App) ListOpenPRs(repo string) ([]PullRequestSummary, error) {
	owner, name, err := parseRepoSlug(repo)
	if err != nil {
		return nil, err
	}
	return a.github.ListOpenPRs(a.activeContext(), a.store.Token(), owner, name)
}

// CreateOrOpenPR checks for an existing open PR for head -> base; if found, loads it,
// otherwise creates a new PR and loads it into the Review & Merge workspace.
func (a *App) CreateOrOpenPR(repo, head, base, title, body string) (PRWorkspaceResponse, error) {
	owner, name, err := parseRepoSlug(repo)
	if err != nil {
		return PRWorkspaceResponse{}, err
	}
	head = strings.TrimSpace(head)
	base = strings.TrimSpace(base)
	if head == "" || base == "" {
		return PRWorkspaceResponse{}, fmt.Errorf("source (head) and target (base) branches are required")
	}
	if head == base {
		return PRWorkspaceResponse{}, fmt.Errorf("source and target branches cannot be the same (%s)", head)
	}

	ctx := a.activeContext()
	token := a.store.Token()

	existing, err := a.github.FindOpenPR(ctx, token, owner, name, head, base)
	if err != nil {
		return PRWorkspaceResponse{}, err
	}

	var pullNumber int
	createdNew := false

	if existing != nil {
		pullNumber = existing.Number
	} else {
		prTitle := strings.TrimSpace(title)
		if prTitle == "" {
			prTitle = fmt.Sprintf("Merge %s into %s", head, base)
		}
		prBody := strings.TrimSpace(body)
		if prBody == "" {
			prBody = fmt.Sprintf("Automated Pull Request created via QuickPR Manager (`%s` -> `%s`).", head, base)
		}

		created, err := a.github.CreatePR(ctx, token, owner, name, CreatePRInput{
			Title: prTitle,
			Body:  prBody,
			Head:  head,
			Base:  base,
		})
		if err != nil {
			return PRWorkspaceResponse{}, err
		}
		pullNumber = created.Number
		createdNew = true
	}

	resp, err := a.LoadPRWorkspace(repo, pullNumber, true)
	if err != nil {
		return PRWorkspaceResponse{}, err
	}
	resp.CreatedNew = createdNew
	return resp, nil
}

// LoadPRWorkspace fetches full PR details (including mergeability polling) and changed files.
func (a *App) LoadPRWorkspace(repo string, pullNumber int, waitForMergeable bool) (PRWorkspaceResponse, error) {
	owner, name, err := parseRepoSlug(repo)
	if err != nil {
		return PRWorkspaceResponse{}, err
	}

	ctx := a.activeContext()
	token := a.store.Token()

	var (
		pr      *PullRequestDetail
		files   []PRFile
		prErr   error
		fileErr error
		wg      sync.WaitGroup
	)

	wg.Add(2)
	go func() {
		defer wg.Done()
		pr, prErr = a.github.GetPRDetails(ctx, token, owner, name, pullNumber, waitForMergeable)
	}()
	go func() {
		defer wg.Done()
		files, fileErr = a.github.GetPRFiles(ctx, token, owner, name, pullNumber)
	}()
	wg.Wait()

	if prErr != nil {
		return PRWorkspaceResponse{}, prErr
	}
	if fileErr != nil {
		return PRWorkspaceResponse{}, fileErr
	}

	return PRWorkspaceResponse{
		Repo:  repo,
		PR:    pr,
		Files: files,
	}, nil
}

// MergePR executes the merge after re-verifying there are no merge conflicts.
func (a *App) MergePR(repo string, pullNumber int, method, commitTitle, commitMessage string) (*MergeResult, error) {
	owner, name, err := parseRepoSlug(repo)
	if err != nil {
		return nil, err
	}
	return a.github.MergePR(a.activeContext(), a.store.Token(), owner, name, pullNumber, method, commitTitle, commitMessage)
}
