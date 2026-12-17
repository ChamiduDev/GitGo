package main

import (
	"path/filepath"
	"testing"
)

func TestConfigStoreCRUD(t *testing.T) {
	tmp := t.TempDir()
	store := &ConfigStore{
		path: filepath.Join(tmp, "config.json"),
		cfg:  defaultConfig(),
	}
	if err := store.saveLocked(); err != nil {
		t.Fatalf("initial save failed: %v", err)
	}

	if err := store.SetToken("ghp_test123"); err != nil {
		t.Fatalf("SetToken failed: %v", err)
	}
	if got := store.Token(); got != "ghp_test123" {
		t.Fatalf("expected token ghp_test123, got %q", got)
	}

	view, err := store.AddRepository("org/backend-repo")
	if err != nil {
		t.Fatalf("AddRepository failed: %v", err)
	}
	if len(view.Repositories) != 1 || view.Repositories[0] != "org/backend-repo" {
		t.Fatalf("unexpected repositories: %+v", view.Repositories)
	}

	if _, err := store.AddRepository("invalid-repo-slug"); err == nil {
		t.Fatal("expected error for invalid repo slug")
	}

	view, err = store.SavePreset("project", "org/backend-repo", "madhu", "qa", "")
	if err != nil {
		t.Fatalf("SavePreset project failed: %v", err)
	}
	if len(view.ProjectPresets["org/backend-repo"]) != 1 {
		t.Fatalf("expected 1 project preset, got %+v", view.ProjectPresets)
	}

	view, err = store.SavePreset("global", "", "qa", "main", "")
	if err != nil {
		t.Fatalf("SavePreset global failed: %v", err)
	}
	if len(view.GlobalPresets) != 1 {
		t.Fatalf("expected 1 global preset, got %+v", view.GlobalPresets)
	}

	// Reload from disk to verify persistence
	reloaded := &ConfigStore{
		path: store.path,
		cfg:  defaultConfig(),
	}
	if err := reloaded.load(); err != nil {
		t.Fatalf("reload failed: %v", err)
	}
	if reloaded.Token() != "ghp_test123" {
		t.Fatalf("reloaded token mismatch: %q", reloaded.Token())
	}
	if len(reloaded.GetView().GlobalPresets) != 1 {
		t.Fatalf("reloaded global presets mismatch")
	}
}
