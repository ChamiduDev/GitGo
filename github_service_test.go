package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestGitHubServicePaginationAndMergeGuard(t *testing.T) {
	mux := http.NewServeMux()

	mux.HandleFunc("/user", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(GitHubUser{Login: "octocat", Name: "The Octocat"})
	})

	mux.HandleFunc("/repos/org/app/branches", func(w http.ResponseWriter, r *http.Request) {
		page := r.URL.Query().Get("page")
		if page == "1" {
			w.Header().Set("Link", `<https://api.github.com/repos/org/app/branches?page=2>; rel="next"`)
			batch := make([]BranchInfo, 100)
			for i := 0; i < 100; i++ {
				batch[i] = BranchInfo{Name: fmt.Sprintf("branch-%d", i)}
			}
			_ = json.NewEncoder(w).Encode(batch)
			return
		}
		_ = json.NewEncoder(w).Encode([]BranchInfo{{Name: "main"}, {Name: "qa"}})
	})

	mux.HandleFunc("/repos/org/app/pulls/42", func(w http.ResponseWriter, r *http.Request) {
		mergeable := false
		_ = json.NewEncoder(w).Encode(PullRequestDetail{
			Number:         42,
			State:          "open",
			Mergeable:      &mergeable,
			MergeableState: "dirty",
		})
	})

	mux.HandleFunc("/repos/org/app/pulls/43", func(w http.ResponseWriter, r *http.Request) {
		mergeable := true
		_ = json.NewEncoder(w).Encode(PullRequestDetail{
			Number:         43,
			State:          "open",
			Mergeable:      &mergeable,
			MergeableState: "clean",
		})
	})

	mux.HandleFunc("/repos/org/app/pulls/43/merge", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPut {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		_ = json.NewEncoder(w).Encode(MergeResult{
			SHA:     "abc123",
			Merged:  true,
			Message: "Pull Request successfully merged",
		})
	})

	srv := httptest.NewServer(mux)
	defer srv.Close()

	svc := &GitHubService{
		client:  srv.Client(),
		baseURL: srv.URL,
	}
	ctx := context.Background()

	user, err := svc.TestConnection(ctx, "tok")
	if err != nil || user.Login != "octocat" {
		t.Fatalf("TestConnection failed: user=%+v err=%v", user, err)
	}

	branches, err := svc.ListBranches(ctx, "tok", "org", "app")
	if err != nil {
		t.Fatalf("ListBranches failed: %v", err)
	}
	if len(branches) != 102 {
		t.Fatalf("expected 102 branches across 2 pages, got %d", len(branches))
	}

	// Merge Guard must block dirty PR #42
	_, err = svc.MergePR(ctx, "tok", "org", "app", 42, "squash", "", "")
	if err == nil || !strings.Contains(err.Error(), "merge conflict") {
		t.Fatalf("expected merge conflict block error, got: %v", err)
	}

	// Clean PR #43 must succeed
	res, err := svc.MergePR(ctx, "tok", "org", "app", 43, "squash", "", "")
	if err != nil || !res.Merged {
		t.Fatalf("expected clean merge to succeed, got res=%+v err=%v", res, err)
	}
}

func TestGitHubServiceActionsAndChecks(t *testing.T) {
	mux := http.NewServeMux()

	mux.HandleFunc("/repos/org/app/commits/deadbeef/check-runs", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"total_count": 1,
			"check_runs": []map[string]any{
				{
					"name":       "go-test",
					"status":     "completed",
					"conclusion": "success",
					"html_url":   "https://github.com/org/app/runs/1",
				},
			},
		})
	})

	mux.HandleFunc("/repos/org/app/actions/runs", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"total_count": 1,
			"workflow_runs": []map[string]any{
				{
					"id":          101,
					"name":        "CI Build",
					"head_branch": "feature/gitgo",
					"head_sha":    "deadbeef",
					"status":      "in_progress",
					"conclusion":  "",
					"html_url":    "https://github.com/org/app/actions/runs/101",
				},
			},
		})
	})

	srv := httptest.NewServer(mux)
	defer srv.Close()

	svc := &GitHubService{
		client:  srv.Client(),
		baseURL: srv.URL,
	}
	ctx := context.Background()

	checks, err := svc.GetCommitChecks(ctx, "tok", "org", "app", "deadbeef")
	if err != nil {
		t.Fatalf("GetCommitChecks failed: %v", err)
	}
	if len(checks) != 2 {
		t.Fatalf("expected 2 combined checks, got %d: %+v", len(checks), checks)
	}

	runs, err := svc.GetRepoWorkflowRuns(ctx, "tok", "org", "app")
	if err != nil {
		t.Fatalf("GetRepoWorkflowRuns failed: %v", err)
	}
	if len(runs) != 1 || runs[0].Name != "CI Build" || runs[0].Status != "in_progress" {
		t.Fatalf("unexpected workflow runs: %+v", runs)
	}
}
