package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	githubAPIBase     = "https://api.github.com"
	githubAPIVersion  = "2022-11-28"
	maxBranchPages    = 20
	maxPRFilePages    = 30
	mergePollAttempts = 3
	mergePollDelay    = 2 * time.Second
)

// GitHubService wraps GitHub REST API v3 operations.
type GitHubService struct {
	client  *http.Client
	baseURL string
}

// NewGitHubService constructs a GitHub REST client with sensible timeouts.
func NewGitHubService() *GitHubService {
	return &GitHubService{
		client: &http.Client{
			Timeout: 25 * time.Second,
		},
		baseURL: githubAPIBase,
	}
}

// GitHubUser represents the authenticated user returned by GET /user.
type GitHubUser struct {
	Login     string `json:"login"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatar_url"`
	HTMLURL   string `json:"html_url"`
}

// BranchInfo represents a branch in a GitHub repository.
type BranchInfo struct {
	Name      string `json:"name"`
	Protected bool   `json:"protected"`
}

// PRRef represents the head or base branch reference of a Pull Request.
type PRRef struct {
	Ref   string `json:"ref"`
	Label string `json:"label"`
	SHA   string `json:"sha"`
}

// PullRequestSummary represents a PR in list responses.
type PullRequestSummary struct {
	Number    int        `json:"number"`
	Title     string     `json:"title"`
	State     string     `json:"state"`
	Draft     bool       `json:"draft"`
	HTMLURL   string     `json:"html_url"`
	CreatedAt string     `json:"created_at"`
	UpdatedAt string     `json:"updated_at"`
	User      GitHubUser `json:"user"`
	Head      PRRef      `json:"head"`
	Base      PRRef      `json:"base"`
}

// PullRequestDetail represents full PR metadata including mergeability status.
type PullRequestDetail struct {
	Number         int        `json:"number"`
	Title          string     `json:"title"`
	Body           string     `json:"body"`
	State          string     `json:"state"`
	Draft          bool       `json:"draft"`
	Merged         bool       `json:"merged"`
	Mergeable      *bool      `json:"mergeable"`
	MergeableState string     `json:"mergeable_state"`
	HTMLURL        string     `json:"html_url"`
	CreatedAt      string     `json:"created_at"`
	UpdatedAt      string     `json:"updated_at"`
	Commits        int        `json:"commits"`
	Additions      int        `json:"additions"`
	Deletions      int        `json:"deletions"`
	ChangedFiles   int        `json:"changed_files"`
	User           GitHubUser `json:"user"`
	Head           PRRef      `json:"head"`
	Base           PRRef      `json:"base"`
}

// PRFile represents a changed file in a Pull Request.
type PRFile struct {
	SHA              string `json:"sha"`
	Filename         string `json:"filename"`
	PreviousFilename string `json:"previous_filename,omitempty"`
	Status           string `json:"status"`
	Additions        int    `json:"additions"`
	Deletions        int    `json:"deletions"`
	Changes          int    `json:"changes"`
	Patch            string `json:"patch,omitempty"`
}

// CreatePRInput defines the payload for creating a new Pull Request.
type CreatePRInput struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	Head  string `json:"head"`
	Base  string `json:"base"`
}

// MergeResult represents the response from merging a Pull Request.
type MergeResult struct {
	SHA     string `json:"sha"`
	Merged  bool   `json:"merged"`
	Message string `json:"message"`
}

// CommitCheckItem represents a unified check run or workflow run for a commit SHA.
type CommitCheckItem struct {
	Name       string `json:"name"`
	Status     string `json:"status"`
	Conclusion string `json:"conclusion"`
	HTMLURL    string `json:"html_url"`
	Source     string `json:"source"`
}

// WorkflowRunItem represents a GitHub Actions workflow run.
type WorkflowRunItem struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	HeadBranch string `json:"head_branch"`
	HeadSHA    string `json:"head_sha"`
	Status     string `json:"status"`
	Conclusion string `json:"conclusion"`
	CreatedAt  string `json:"created_at"`
	UpdatedAt  string `json:"updated_at"`
	HTMLURL    string `json:"html_url"`
}

type checkRunsResponse struct {
	TotalCount int `json:"total_count"`
	CheckRuns  []struct {
		Name       string `json:"name"`
		Status     string `json:"status"`
		Conclusion string `json:"conclusion"`
		HTMLURL    string `json:"html_url"`
	} `json:"check_runs"`
}

type workflowRunsResponse struct {
	TotalCount   int               `json:"total_count"`
	WorkflowRuns []WorkflowRunItem `json:"workflow_runs"`
}

type githubAPIError struct {
	Message          string `json:"message"`
	DocumentationURL string `json:"documentation_url"`
	Errors           []struct {
		Message string `json:"message"`
		Code    string `json:"code"`
		Field   string `json:"field"`
	} `json:"errors"`
}

// TestConnection verifies the PAT by calling GET /user.
func (g *GitHubService) TestConnection(ctx context.Context, token string) (*GitHubUser, error) {
	if strings.TrimSpace(token) == "" {
		return nil, errors.New("GitHub Personal Access Token is required")
	}
	var user GitHubUser
	if _, err := g.doJSON(ctx, http.MethodGet, "/user", token, nil, &user); err != nil {
		return nil, err
	}
	return &user, nil
}

// ListBranches fetches all branches for owner/repo, handling pagination (>100 branches).
func (g *GitHubService) ListBranches(ctx context.Context, token, owner, repo string) ([]BranchInfo, error) {
	all := make([]BranchInfo, 0, 64)
	for page := 1; page <= maxBranchPages; page++ {
		endpoint := fmt.Sprintf("/repos/%s/%s/branches?per_page=100&page=%d",
			url.PathEscape(owner), url.PathEscape(repo), page)

		var batch []BranchInfo
		headers, err := g.doJSON(ctx, http.MethodGet, endpoint, token, nil, &batch)
		if err != nil {
			return nil, err
		}
		all = append(all, batch...)

		if len(batch) < 100 || !hasNextPage(headers.Get("Link")) {
			break
		}
	}
	return all, nil
}

// ListOpenPRs fetches currently open pull requests for owner/repo.
func (g *GitHubService) ListOpenPRs(ctx context.Context, token, owner, repo string) ([]PullRequestSummary, error) {
	endpoint := fmt.Sprintf("/repos/%s/%s/pulls?state=open&per_page=100&sort=updated&direction=desc",
		url.PathEscape(owner), url.PathEscape(repo))

	var prs []PullRequestSummary
	if _, err := g.doJSON(ctx, http.MethodGet, endpoint, token, nil, &prs); err != nil {
		return nil, err
	}
	if prs == nil {
		prs = []PullRequestSummary{}
	}
	return prs, nil
}

// FindOpenPR checks if an open PR already exists for the exact head -> base pair.
func (g *GitHubService) FindOpenPR(ctx context.Context, token, owner, repo, head, base string) (*PullRequestSummary, error) {
	q := url.Values{}
	q.Set("state", "open")
	q.Set("head", fmt.Sprintf("%s:%s", owner, head))
	q.Set("base", base)
	q.Set("per_page", "10")

	endpoint := fmt.Sprintf("/repos/%s/%s/pulls?%s",
		url.PathEscape(owner), url.PathEscape(repo), q.Encode())

	var prs []PullRequestSummary
	if _, err := g.doJSON(ctx, http.MethodGet, endpoint, token, nil, &prs); err != nil {
		return nil, err
	}
	if len(prs) == 0 {
		return nil, nil
	}
	return &prs[0], nil
}

// CreatePR creates a new pull request in owner/repo.
func (g *GitHubService) CreatePR(ctx context.Context, token, owner, repo string, input CreatePRInput) (*PullRequestDetail, error) {
	endpoint := fmt.Sprintf("/repos/%s/%s/pulls",
		url.PathEscape(owner), url.PathEscape(repo))

	var pr PullRequestDetail
	if _, err := g.doJSON(ctx, http.MethodPost, endpoint, token, input, &pr); err != nil {
		return nil, err
	}
	return &pr, nil
}

// GetPRDetails fetches full PR details and optionally retries when GitHub's mergeable
// computation is still pending (mergeable == nil).
func (g *GitHubService) GetPRDetails(ctx context.Context, token, owner, repo string, pullNumber int, waitForMergeable bool) (*PullRequestDetail, error) {
	endpoint := fmt.Sprintf("/repos/%s/%s/pulls/%d",
		url.PathEscape(owner), url.PathEscape(repo), pullNumber)

	var pr PullRequestDetail
	if _, err := g.doJSON(ctx, http.MethodGet, endpoint, token, nil, &pr); err != nil {
		return nil, err
	}

	if !waitForMergeable || pr.Mergeable != nil || pr.State != "open" {
		return &pr, nil
	}

	for attempt := 0; attempt < mergePollAttempts; attempt++ {
		select {
		case <-ctx.Done():
			return &pr, ctx.Err()
		case <-time.After(mergePollDelay):
		}

		var next PullRequestDetail
		if _, err := g.doJSON(ctx, http.MethodGet, endpoint, token, nil, &next); err != nil {
			return &pr, nil
		}
		pr = next
		if pr.Mergeable != nil {
			break
		}
	}

	return &pr, nil
}

// GetPRFiles fetches all changed files and unified diffs for a PR.
func (g *GitHubService) GetPRFiles(ctx context.Context, token, owner, repo string, pullNumber int) ([]PRFile, error) {
	all := make([]PRFile, 0, 16)
	for page := 1; page <= maxPRFilePages; page++ {
		endpoint := fmt.Sprintf("/repos/%s/%s/pulls/%d/files?per_page=100&page=%d",
			url.PathEscape(owner), url.PathEscape(repo), pullNumber, page)

		var batch []PRFile
		headers, err := g.doJSON(ctx, http.MethodGet, endpoint, token, nil, &batch)
		if err != nil {
			return nil, err
		}
		all = append(all, batch...)

		if len(batch) < 100 || !hasNextPage(headers.Get("Link")) {
			break
		}
	}
	return all, nil
}

// MergePR strictly verifies that the PR is mergeable (no conflicts) before calling the GitHub merge endpoint.
func (g *GitHubService) MergePR(ctx context.Context, token, owner, repo string, pullNumber int, method, commitTitle, commitMessage string) (*MergeResult, error) {
	switch method {
	case "merge", "squash", "rebase":
	case "":
		method = "merge"
	default:
		return nil, fmt.Errorf("unsupported merge method %q", method)
	}

	pr, err := g.GetPRDetails(ctx, token, owner, repo, pullNumber, true)
	if err != nil {
		return nil, fmt.Errorf("re-verify PR conflict state: %w", err)
	}
	if pr.Merged || pr.State != "open" {
		return nil, fmt.Errorf("pull request #%d is not open (state=%s)", pullNumber, pr.State)
	}
	if pr.MergeableState == "dirty" || (pr.Mergeable != nil && !*pr.Mergeable) {
		return nil, errors.New("merge blocked: merge conflict detected in pull request")
	}
	if pr.Mergeable == nil {
		return nil, errors.New("merge blocked: GitHub is still calculating mergeability; please re-check conflicts")
	}

	payload := map[string]string{
		"merge_method": method,
	}
	if strings.TrimSpace(commitTitle) != "" {
		payload["commit_title"] = strings.TrimSpace(commitTitle)
	}
	if strings.TrimSpace(commitMessage) != "" {
		payload["commit_message"] = strings.TrimSpace(commitMessage)
	}

	endpoint := fmt.Sprintf("/repos/%s/%s/pulls/%d/merge",
		url.PathEscape(owner), url.PathEscape(repo), pullNumber)

	var result MergeResult
	if _, err := g.doJSON(ctx, http.MethodPut, endpoint, token, payload, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// GetCommitChecks fetches check runs and workflow runs for a commit SHA.
func (g *GitHubService) GetCommitChecks(ctx context.Context, token, owner, repo, sha string) ([]CommitCheckItem, error) {
	if strings.TrimSpace(sha) == "" {
		return []CommitCheckItem{}, nil
	}

	checksEndpoint := fmt.Sprintf("/repos/%s/%s/commits/%s/check-runs?per_page=50",
		url.PathEscape(owner), url.PathEscape(repo), url.PathEscape(sha))
	runsEndpoint := fmt.Sprintf("/repos/%s/%s/actions/runs?head_sha=%s&per_page=25",
		url.PathEscape(owner), url.PathEscape(repo), url.QueryEscape(sha))

	var checksResp checkRunsResponse
	var runsResp workflowRunsResponse

	// Fetch check-runs (may return empty if repo has no GitHub Apps/Actions)
	if _, err := g.doJSON(ctx, http.MethodGet, checksEndpoint, token, nil, &checksResp); err != nil {
		return nil, err
	}
	// Fetch workflow runs for the same SHA
	if _, err := g.doJSON(ctx, http.MethodGet, runsEndpoint, token, nil, &runsResp); err != nil {
		return nil, err
	}

	items := make([]CommitCheckItem, 0, len(checksResp.CheckRuns)+len(runsResp.WorkflowRuns))
	seen := make(map[string]struct{}, len(checksResp.CheckRuns)+len(runsResp.WorkflowRuns))

	for _, cr := range checksResp.CheckRuns {
		key := cr.Name + "|" + cr.HTMLURL
		seen[key] = struct{}{}
		items = append(items, CommitCheckItem{
			Name:       cr.Name,
			Status:     cr.Status,
			Conclusion: cr.Conclusion,
			HTMLURL:    cr.HTMLURL,
			Source:     "check-run",
		})
	}

	for _, wr := range runsResp.WorkflowRuns {
		key := wr.Name + "|" + wr.HTMLURL
		if _, exists := seen[key]; exists {
			continue
		}
		items = append(items, CommitCheckItem{
			Name:       wr.Name,
			Status:     wr.Status,
			Conclusion: wr.Conclusion,
			HTMLURL:    wr.HTMLURL,
			Source:     "workflow-run",
		})
	}

	return items, nil
}

// GetRepoWorkflowRuns fetches the 10 most recent GitHub Actions workflow runs for owner/repo.
func (g *GitHubService) GetRepoWorkflowRuns(ctx context.Context, token, owner, repo string) ([]WorkflowRunItem, error) {
	endpoint := fmt.Sprintf("/repos/%s/%s/actions/runs?per_page=10",
		url.PathEscape(owner), url.PathEscape(repo))

	var resp workflowRunsResponse
	if _, err := g.doJSON(ctx, http.MethodGet, endpoint, token, nil, &resp); err != nil {
		return nil, err
	}
	if resp.WorkflowRuns == nil {
		return []WorkflowRunItem{}, nil
	}
	return resp.WorkflowRuns, nil
}

func (g *GitHubService) doJSON(ctx context.Context, method, path, token string, body any, out any) (http.Header, error) {
	if strings.TrimSpace(token) == "" {
		return nil, errors.New("GitHub token is not configured; open Settings to add your PAT")
	}

	var reqBody io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			return nil, fmt.Errorf("encode request body: %w", err)
		}
		reqBody = bytes.NewReader(encoded)
	}

	req, err := http.NewRequestWithContext(ctx, method, g.baseURL+path, reqBody)
	if err != nil {
		return nil, fmt.Errorf("create request: %w", err)
	}

	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(token))
	req.Header.Set("X-GitHub-Api-Version", githubAPIVersion)
	req.Header.Set("User-Agent", "QuickPR-Manager/1.0")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	resp, err := g.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("GitHub API request failed: %w", err)
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return resp.Header, fmt.Errorf("read GitHub API response: %w", err)
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return resp.Header, parseGitHubError(resp.StatusCode, respBytes)
	}

	if out != nil && len(respBytes) > 0 {
		if err := json.Unmarshal(respBytes, out); err != nil {
			return resp.Header, fmt.Errorf("decode GitHub API response: %w", err)
		}
	}
	return resp.Header, nil
}

func parseGitHubError(status int, body []byte) error {
	var ghErr githubAPIError
	if err := json.Unmarshal(body, &ghErr); err == nil && ghErr.Message != "" {
		details := make([]string, 0, len(ghErr.Errors))
		for _, e := range ghErr.Errors {
			if e.Message != "" {
				details = append(details, e.Message)
			}
		}
		if len(details) > 0 {
			return fmt.Errorf("GitHub API (%d): %s (%s)", status, ghErr.Message, strings.Join(details, "; "))
		}
		return fmt.Errorf("GitHub API (%d): %s", status, ghErr.Message)
	}
	msg := strings.TrimSpace(string(body))
	if msg == "" {
		msg = http.StatusText(status)
	}
	return fmt.Errorf("GitHub API (%d): %s", status, msg)
}

func hasNextPage(linkHeader string) bool {
	return strings.Contains(linkHeader, `rel="next"`)
}
