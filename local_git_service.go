package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
)

const maxUntrackedPreviewBytes = 512 * 1024

// LocalFileChange represents a single file entry from git status.
type LocalFileChange struct {
	Path      string `json:"path"`
	Code      string `json:"code"`
	Staged    bool   `json:"staged"`
	Untracked bool   `json:"untracked"`
	Conflict  bool   `json:"conflict"`
}

// LocalRepoStatus represents the full status of a local git repository.
type LocalRepoStatus struct {
	Path        string            `json:"path"`
	Branch      string            `json:"branch"`
	HasUpstream bool              `json:"hasUpstream"`
	Ahead       int               `json:"ahead"`
	Behind      int               `json:"behind"`
	Conflicted  []LocalFileChange `json:"conflicted"`
	Staged      []LocalFileChange `json:"staged"`
	Unstaged    []LocalFileChange `json:"unstaged"`
	Untracked   []LocalFileChange `json:"untracked"`
}

// GitCommandResult represents the output of pull/push/commit commands.
type GitCommandResult struct {
	Success      bool             `json:"success"`
	Output       string           `json:"output"`
	HasConflicts bool             `json:"hasConflicts"`
	Status       *LocalRepoStatus `json:"status,omitempty"`
}

// LocalGitService executes local git CLI operations silently on Windows.
type LocalGitService struct{}

// NewLocalGitService constructs a LocalGitService.
func NewLocalGitService() *LocalGitService {
	return &LocalGitService{}
}

func (s *LocalGitService) runGit(ctx context.Context, dir string, args ...string) (string, string, error) {
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = dir
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}

	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	err := cmd.Run()
	return stdout.String(), stderr.String(), err
}

func combineOutput(stdout, stderr string) string {
	out := strings.TrimSpace(stdout)
	errOut := strings.TrimSpace(stderr)
	switch {
	case out != "" && errOut != "":
		return out + "\n" + errOut
	case out != "":
		return out
	default:
		return errOut
	}
}

// GetLocalRepoStatus inspects branch, ahead/behind counts, and grouped file changes.
func (s *LocalGitService) GetLocalRepoStatus(ctx context.Context, path string) (*LocalRepoStatus, error) {
	cleaned := filepath.Clean(strings.TrimSpace(path))
	if cleaned == "" || cleaned == "." {
		return nil, errors.New("repository path is required")
	}

	if _, stderr, err := s.runGit(ctx, cleaned, "rev-parse", "--is-inside-work-tree"); err != nil {
		msg := strings.TrimSpace(stderr)
		if msg == "" {
			msg = err.Error()
		}
		return nil, fmt.Errorf("not a git repository (%s): %s", cleaned, msg)
	}

	branchOut, _, err := s.runGit(ctx, cleaned, "rev-parse", "--abbrev-ref", "HEAD")
	if err != nil {
		return nil, fmt.Errorf("failed to read current branch: %w", err)
	}
	branch := strings.TrimSpace(branchOut)

	ahead, behind := 0, 0
	hasUpstream := false
	if abOut, _, abErr := s.runGit(ctx, cleaned, "rev-list", "--left-right", "--count", "HEAD...@{u}"); abErr == nil {
		if a, b, ok := parseAheadBehind(abOut); ok {
			ahead, behind = a, b
			hasUpstream = true
		}
	}

	statusOut, stderr, err := s.runGit(ctx, cleaned, "status", "--porcelain=v1", "-uall")
	if err != nil {
		return nil, fmt.Errorf("git status failed: %s", combineOutput("", stderr))
	}

	conflicted, staged, unstaged, untracked := parsePorcelainStatus(statusOut)

	return &LocalRepoStatus{
		Path:        cleaned,
		Branch:      branch,
		HasUpstream: hasUpstream,
		Ahead:       ahead,
		Behind:      behind,
		Conflicted:  conflicted,
		Staged:      staged,
		Unstaged:    unstaged,
		Untracked:   untracked,
	}, nil
}

func parseAheadBehind(output string) (int, int, bool) {
	fields := strings.Fields(strings.TrimSpace(output))
	if len(fields) != 2 {
		return 0, 0, false
	}
	ahead, err1 := strconv.Atoi(fields[0])
	behind, err2 := strconv.Atoi(fields[1])
	if err1 != nil || err2 != nil {
		return 0, 0, false
	}
	return ahead, behind, true
}

func parsePorcelainStatus(output string) (conflicted, staged, unstaged, untracked []LocalFileChange) {
	conflicted = []LocalFileChange{}
	staged = []LocalFileChange{}
	unstaged = []LocalFileChange{}
	untracked = []LocalFileChange{}

	lines := strings.Split(strings.ReplaceAll(output, "\r\n", "\n"), "\n")
	for _, line := range lines {
		if len(line) < 4 {
			continue
		}
		x := line[0]
		y := line[1]
		xy := line[:2]
		filePath := strings.TrimSpace(line[3:])
		// Handle renames: "old -> new"
		if (x == 'R' || x == 'C') && strings.Contains(filePath, " -> ") {
			parts := strings.SplitN(filePath, " -> ", 2)
			filePath = strings.TrimSpace(parts[1])
		}
		// Unquote paths wrapped by git if they contain spaces/special chars
		filePath = strings.Trim(filePath, `"`)

		if isConflictCode(xy) {
			conflicted = append(conflicted, LocalFileChange{
				Path:     filePath,
				Code:     xy,
				Conflict: true,
			})
			continue
		}

		if xy == "??" {
			untracked = append(untracked, LocalFileChange{
				Path:      filePath,
				Code:      "??",
				Untracked: true,
			})
			continue
		}

		if x != ' ' && x != '?' {
			staged = append(staged, LocalFileChange{
				Path:   filePath,
				Code:   string(x),
				Staged: true,
			})
		}
		if y != ' ' && y != '?' {
			unstaged = append(unstaged, LocalFileChange{
				Path:   filePath,
				Code:   string(y),
				Staged: false,
			})
		}
	}
	return conflicted, staged, unstaged, untracked
}

func isConflictCode(xy string) bool {
	switch xy {
	case "UU", "AA", "DD", "AU", "UA", "DU", "UD":
		return true
	default:
		return false
	}
}

// GetLocalFileDiff returns the unified diff for a staged, unstaged, or untracked file.
func (s *LocalGitService) GetLocalFileDiff(ctx context.Context, path, filePath string, staged bool) (string, error) {
	cleaned := filepath.Clean(strings.TrimSpace(path))
	args := []string{"diff"}
	if staged {
		args = append(args, "--cached")
	}
	args = append(args, "--", filePath)

	stdout, stderr, err := s.runGit(ctx, cleaned, args...)
	if err != nil {
		return "", fmt.Errorf("git diff failed: %s", combineOutput(stdout, stderr))
	}
	if strings.TrimSpace(stdout) != "" {
		return stdout, nil
	}

	if !staged {
		// Check if untracked and format contents as added lines
		untrackedOut, _, _ := s.runGit(ctx, cleaned, "ls-files", "--others", "--exclude-standard", "--", filePath)
		if strings.TrimSpace(untrackedOut) != "" {
			return readUntrackedFileAsDiff(cleaned, filePath)
		}
	}

	return "", nil
}

func readUntrackedFileAsDiff(repoRoot, relPath string) (string, error) {
	fullPath, err := safeJoinRepoPath(repoRoot, relPath)
	if err != nil {
		return "", err
	}
	data, err := os.ReadFile(fullPath)
	if err != nil {
		return "", fmt.Errorf("read untracked file: %w", err)
	}
	if len(data) > maxUntrackedPreviewBytes {
		return fmt.Sprintf("@@ -0,0 +1,1 @@\n+[File too large to preview (%d bytes)]", len(data)), nil
	}
	if bytes.IndexByte(data, 0) >= 0 {
		return "@@ -0,0 +1,1 @@\n+[Binary file]", nil
	}

	text := strings.ReplaceAll(string(data), "\r\n", "\n")
	lines := strings.Split(text, "\n")
	var b strings.Builder
	fmt.Fprintf(&b, "@@ -0,0 +1,%d @@ (untracked file)\n", len(lines))
	for _, line := range lines {
		b.WriteByte('+')
		b.WriteString(line)
		b.WriteByte('\n')
	}
	return b.String(), nil
}

func safeJoinRepoPath(repoRoot, relPath string) (string, error) {
	absRoot, err := filepath.Abs(repoRoot)
	if err != nil {
		return "", err
	}
	target := filepath.Join(absRoot, filepath.FromSlash(relPath))
	absTarget, err := filepath.Abs(target)
	if err != nil {
		return "", err
	}
	rel, err := filepath.Rel(absRoot, absTarget)
	if err != nil || strings.HasPrefix(rel, "..") {
		return "", errors.New("invalid file path outside repository")
	}
	return absTarget, nil
}

// StageFiles stages the specified files.
func (s *LocalGitService) StageFiles(ctx context.Context, path string, files []string) error {
	if len(files) == 0 {
		return nil
	}
	args := append([]string{"add", "--"}, files...)
	stdout, stderr, err := s.runGit(ctx, filepath.Clean(path), args...)
	if err != nil {
		return fmt.Errorf("git add failed: %s", combineOutput(stdout, stderr))
	}
	return nil
}

// StageAll stages all changes including untracked files.
func (s *LocalGitService) StageAll(ctx context.Context, path string) error {
	stdout, stderr, err := s.runGit(ctx, filepath.Clean(path), "add", "-A")
	if err != nil {
		return fmt.Errorf("git add -A failed: %s", combineOutput(stdout, stderr))
	}
	return nil
}

// UnstageFiles removes files from the staging area.
func (s *LocalGitService) UnstageFiles(ctx context.Context, path string, files []string) error {
	if len(files) == 0 {
		return nil
	}
	args := append([]string{"restore", "--staged", "--"}, files...)
	stdout, stderr, err := s.runGit(ctx, filepath.Clean(path), args...)
	if err != nil {
		return fmt.Errorf("git restore --staged failed: %s", combineOutput(stdout, stderr))
	}
	return nil
}

// DiscardFile discards unstaged modifications or deletes an untracked file.
func (s *LocalGitService) DiscardFile(ctx context.Context, path, filePath string, untracked bool) error {
	cleaned := filepath.Clean(path)
	if untracked {
		fullPath, err := safeJoinRepoPath(cleaned, filePath)
		if err != nil {
			return err
		}
		if err := os.Remove(fullPath); err != nil {
			return fmt.Errorf("delete untracked file: %w", err)
		}
		return nil
	}

	stdout, stderr, err := s.runGit(ctx, cleaned, "restore", "--", filePath)
	if err != nil {
		return fmt.Errorf("git restore failed: %s", combineOutput(stdout, stderr))
	}
	return nil
}

// Commit creates a git commit with the provided message.
func (s *LocalGitService) Commit(ctx context.Context, path, message string) (*GitCommandResult, error) {
	msg := strings.TrimSpace(message)
	if msg == "" {
		return nil, errors.New("commit message cannot be empty")
	}
	stdout, stderr, err := s.runGit(ctx, filepath.Clean(path), "commit", "-m", msg)
	output := combineOutput(stdout, stderr)
	if err != nil {
		return &GitCommandResult{Success: false, Output: output}, fmt.Errorf("git commit failed: %s", output)
	}
	return &GitCommandResult{Success: true, Output: output}, nil
}

// Pull executes git pull and refreshes status immediately if conflicts occur.
func (s *LocalGitService) Pull(ctx context.Context, path string) (*GitCommandResult, error) {
	cleaned := filepath.Clean(path)
	stdout, stderr, err := s.runGit(ctx, cleaned, "pull")
	output := combineOutput(stdout, stderr)
	status, _ := s.GetLocalRepoStatus(ctx, cleaned)
	hasConflicts := status != nil && len(status.Conflicted) > 0

	if err != nil {
		return &GitCommandResult{
			Success:      false,
			Output:       output,
			HasConflicts: hasConflicts,
			Status:       status,
		}, fmt.Errorf("git pull failed: %s", output)
	}

	return &GitCommandResult{
		Success:      true,
		Output:       output,
		HasConflicts: hasConflicts,
		Status:       status,
	}, nil
}

// Push executes git push.
func (s *LocalGitService) Push(ctx context.Context, path string) (*GitCommandResult, error) {
	cleaned := filepath.Clean(path)
	stdout, stderr, err := s.runGit(ctx, cleaned, "push")
	output := combineOutput(stdout, stderr)
	status, _ := s.GetLocalRepoStatus(ctx, cleaned)

	if err != nil {
		return &GitCommandResult{
			Success: false,
			Output:  output,
			Status:  status,
		}, fmt.Errorf("git push failed: %s", output)
	}

	return &GitCommandResult{
		Success: true,
		Output:  output,
		Status:  status,
	}, nil
}

// OpenInVSCode launches VS Code on the project root or a specific file.
func (s *LocalGitService) OpenInVSCode(ctx context.Context, path, filePath string) error {
	cleaned := filepath.Clean(strings.TrimSpace(path))
	var args []string
	if strings.TrimSpace(filePath) != "" {
		fullPath, err := safeJoinRepoPath(cleaned, filePath)
		if err != nil {
			return err
		}
		args = []string{"-g", fullPath}
	} else {
		args = []string{cleaned}
	}

	cmd := exec.CommandContext(ctx, "code", args...)
	cmd.Dir = cleaned
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("failed to launch VS Code ('code' CLI): %w", err)
	}
	return nil
}
