package main

import (
	"testing"
)

func TestParsePorcelainStatusAndConflicts(t *testing.T) {
	sample := "" +
		"M  staged_only.go\n" +
		" M unstaged_only.go\n" +
		"MM both_staged_and_unstaged.go\n" +
		"A  new_staged.go\n" +
		"R  old_name.go -> renamed_file.go\n" +
		"UU conflicted_both.go\n" +
		"AA conflicted_add.go\n" +
		"?? untracked_file.txt\n"

	conflicted, staged, unstaged, untracked := parsePorcelainStatus(sample)

	if len(conflicted) != 2 {
		t.Fatalf("expected 2 conflicted files, got %d: %+v", len(conflicted), conflicted)
	}
	if conflicted[0].Path != "conflicted_both.go" || conflicted[0].Code != "UU" {
		t.Fatalf("unexpected first conflict: %+v", conflicted[0])
	}

	if len(staged) != 4 {
		t.Fatalf("expected 4 staged entries, got %d: %+v", len(staged), staged)
	}
	if staged[3].Path != "renamed_file.go" {
		t.Fatalf("expected renamed_file.go, got %q", staged[3].Path)
	}

	if len(unstaged) != 2 {
		t.Fatalf("expected 2 unstaged entries, got %d: %+v", len(unstaged), unstaged)
	}

	if len(untracked) != 1 || untracked[0].Path != "untracked_file.txt" {
		t.Fatalf("unexpected untracked entries: %+v", untracked)
	}
}

func TestParseAheadBehind(t *testing.T) {
	ahead, behind, ok := parseAheadBehind("3\t5\n")
	if !ok || ahead != 3 || behind != 5 {
		t.Fatalf("expected ahead=3 behind=5 ok=true, got %d %d %v", ahead, behind, ok)
	}
	if _, _, ok := parseAheadBehind("invalid"); ok {
		t.Fatal("expected ok=false for invalid ahead/behind output")
	}
}
