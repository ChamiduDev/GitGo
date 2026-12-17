package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

// BranchPreset represents a saved source -> target branch pair.
type BranchPreset struct {
	ID    string `json:"id"`
	Label string `json:"label,omitempty"`
	Head  string `json:"head"`
	Base  string `json:"base"`
}

// LocalProject represents a local Git repository folder optionally linked to a GitHub repo.
type LocalProject struct {
	Name       string `json:"name"`
	Path       string `json:"path"`
	LinkedRepo string `json:"linkedRepo,omitempty"`
}

// Config holds persisted user settings, repositories, local projects, and branch presets.
type Config struct {
	GitHubToken       string                    `json:"githubToken"`
	Repositories      []string                  `json:"repositories"`
	LocalProjects     []LocalProject            `json:"localProjects"`
	GlobalPresets     []BranchPreset            `json:"globalPresets"`
	ProjectPresets    map[string][]BranchPreset `json:"projectPresets"`
	SelectedRepo      string                    `json:"selectedRepo"`
	SelectedLocalPath string                    `json:"selectedLocalPath"`
}

// ConfigView is returned to the frontend so the raw token can be inspected or masked cleanly.
type ConfigView struct {
	GitHubToken       string                    `json:"githubToken"`
	HasToken          bool                      `json:"hasToken"`
	Repositories      []string                  `json:"repositories"`
	LocalProjects     []LocalProject            `json:"localProjects"`
	GlobalPresets     []BranchPreset            `json:"globalPresets"`
	ProjectPresets    map[string][]BranchPreset `json:"projectPresets"`
	SelectedRepo      string                    `json:"selectedRepo"`
	SelectedLocalPath string                    `json:"selectedLocalPath"`
	ConfigPath        string                    `json:"configPath"`
}

// ConfigStore manages thread-safe reading and writing of config.json.
type ConfigStore struct {
	mu   sync.RWMutex
	path string
	cfg  Config
}

// NewConfigStore initializes the configuration store, preferring ./config.json if it exists
// next to the executable, otherwise using %APPDATA%/GitGo/config.json (migrating from QuickPR if present).
func NewConfigStore() (*ConfigStore, error) {
	path, err := resolveConfigPath()
	if err != nil {
		return nil, err
	}

	_ = migrateLegacyConfig(path)

	store := &ConfigStore{
		path: path,
		cfg:  defaultConfig(),
	}
	if err := store.load(); err != nil {
		return nil, err
	}
	return store, nil
}

func migrateLegacyConfig(newPath string) error {
	if _, err := os.Stat(newPath); err == nil {
		return nil
	}
	userCfgDir, err := os.UserConfigDir()
	if err != nil {
		return err
	}
	legacyPath := filepath.Join(userCfgDir, "QuickPR", "config.json")
	if legacyPath == newPath {
		return nil
	}
	data, err := os.ReadFile(legacyPath)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(newPath), 0o755); err != nil {
		return err
	}
	return os.WriteFile(newPath, data, 0o600)
}

func resolveConfigPath() (string, error) {
	if exePath, err := os.Executable(); err == nil {
		localCfg := filepath.Join(filepath.Dir(exePath), "config.json")
		if _, statErr := os.Stat(localCfg); statErr == nil {
			return localCfg, nil
		}
	}

	if wd, err := os.Getwd(); err == nil {
		localCfg := filepath.Join(wd, "config.json")
		if _, statErr := os.Stat(localCfg); statErr == nil {
			return localCfg, nil
		}
	}

	userCfgDir, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("resolve user config directory: %w", err)
	}
	return filepath.Join(userCfgDir, "GitGo", "config.json"), nil
}

func defaultConfig() Config {
	return Config{
		Repositories:   []string{},
		LocalProjects:  []LocalProject{},
		GlobalPresets:  []BranchPreset{},
		ProjectPresets: make(map[string][]BranchPreset),
	}
}

func (s *ConfigStore) load() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	data, err := os.ReadFile(s.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return s.saveLocked()
		}
		return fmt.Errorf("read config file: %w", err)
	}

	var loaded Config
	if len(strings.TrimSpace(string(data))) > 0 {
		if err := json.Unmarshal(data, &loaded); err != nil {
			return fmt.Errorf("parse config file: %w", err)
		}
	}
	normalizeConfig(&loaded)
	s.cfg = loaded
	return nil
}

func normalizeConfig(cfg *Config) {
	if cfg.Repositories == nil {
		cfg.Repositories = []string{}
	}
	if cfg.LocalProjects == nil {
		cfg.LocalProjects = []LocalProject{}
	}
	if cfg.GlobalPresets == nil {
		cfg.GlobalPresets = []BranchPreset{}
	}
	if cfg.ProjectPresets == nil {
		cfg.ProjectPresets = make(map[string][]BranchPreset)
	}
	for k, v := range cfg.ProjectPresets {
		if v == nil {
			cfg.ProjectPresets[k] = []BranchPreset{}
		}
	}
}

func (s *ConfigStore) saveLocked() error {
	normalizeConfig(&s.cfg)
	if err := os.MkdirAll(filepath.Dir(s.path), 0o755); err != nil {
		return fmt.Errorf("create config directory: %w", err)
	}
	data, err := json.MarshalIndent(s.cfg, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal config: %w", err)
	}
	if err := os.WriteFile(s.path, data, 0o600); err != nil {
		return fmt.Errorf("write config file: %w", err)
	}
	return nil
}

// GetView returns a snapshot of the current configuration for the UI.
func (s *ConfigStore) GetView() ConfigView {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.unlockedView()
}

// Token returns the configured GitHub Personal Access Token.
func (s *ConfigStore) Token() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return strings.TrimSpace(s.cfg.GitHubToken)
}

// SetToken updates the GitHub PAT and persists it.
func (s *ConfigStore) SetToken(token string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cfg.GitHubToken = strings.TrimSpace(token)
	return s.saveLocked()
}

// SetSelectedRepo remembers the active repository in config.json.
func (s *ConfigStore) SetSelectedRepo(repo string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cfg.SelectedRepo = strings.TrimSpace(repo)
	return s.saveLocked()
}

// AddRepository validates and adds an owner/repo entry.
func (s *ConfigStore) AddRepository(repo string) (ConfigView, error) {
	cleaned := strings.TrimSpace(repo)
	if _, _, err := parseRepoSlug(cleaned); err != nil {
		return ConfigView{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	for _, existing := range s.cfg.Repositories {
		if strings.EqualFold(existing, cleaned) {
			return ConfigView{}, fmt.Errorf("repository %q is already configured", cleaned)
		}
	}

	s.cfg.Repositories = append(s.cfg.Repositories, cleaned)
	if s.cfg.SelectedRepo == "" {
		s.cfg.SelectedRepo = cleaned
	}
	if err := s.saveLocked(); err != nil {
		return ConfigView{}, err
	}
	return s.unlockedView(), nil
}

// RemoveRepository removes a repository and its project-specific presets.
func (s *ConfigStore) RemoveRepository(repo string) (ConfigView, error) {
	cleaned := strings.TrimSpace(repo)
	s.mu.Lock()
	defer s.mu.Unlock()

	filtered := make([]string, 0, len(s.cfg.Repositories))
	for _, r := range s.cfg.Repositories {
		if !strings.EqualFold(r, cleaned) {
			filtered = append(filtered, r)
		}
	}
	s.cfg.Repositories = filtered
	delete(s.cfg.ProjectPresets, cleaned)

	if strings.EqualFold(s.cfg.SelectedRepo, cleaned) {
		if len(filtered) > 0 {
			s.cfg.SelectedRepo = filtered[0]
		} else {
			s.cfg.SelectedRepo = ""
		}
	}

	if err := s.saveLocked(); err != nil {
		return ConfigView{}, err
	}
	return s.unlockedView(), nil
}

// SavePreset saves a branch pair preset either globally ("global") or per-repository ("project").
func (s *ConfigStore) SavePreset(scope, repo, head, base, label string) (ConfigView, error) {
	head = strings.TrimSpace(head)
	base = strings.TrimSpace(base)
	label = strings.TrimSpace(label)
	repo = strings.TrimSpace(repo)

	if head == "" || base == "" {
		return ConfigView{}, errors.New("both source (head) and target (base) branches are required")
	}
	if head == base {
		return ConfigView{}, errors.New("source and target branches must be different")
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	preset := BranchPreset{
		ID:    newPresetID(),
		Label: label,
		Head:  head,
		Base:  base,
	}

	switch strings.ToLower(strings.TrimSpace(scope)) {
	case "global":
		for _, p := range s.cfg.GlobalPresets {
			if p.Head == head && p.Base == base {
				return ConfigView{}, fmt.Errorf("global preset %s -> %s already exists", head, base)
			}
		}
		s.cfg.GlobalPresets = append(s.cfg.GlobalPresets, preset)
	case "project", "":
		if _, _, err := parseRepoSlug(repo); err != nil {
			return ConfigView{}, fmt.Errorf("valid repository required for project preset: %w", err)
		}
		list := s.cfg.ProjectPresets[repo]
		for _, p := range list {
			if p.Head == head && p.Base == base {
				return ConfigView{}, fmt.Errorf("preset %s -> %s already exists for %s", head, base, repo)
			}
		}
		s.cfg.ProjectPresets[repo] = append(list, preset)
	default:
		return ConfigView{}, fmt.Errorf("unknown preset scope %q", scope)
	}

	if err := s.saveLocked(); err != nil {
		return ConfigView{}, err
	}
	return s.unlockedView(), nil
}

// DeletePreset removes a saved preset by ID from global or project scope.
func (s *ConfigStore) DeletePreset(scope, repo, id string) (ConfigView, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	switch strings.ToLower(strings.TrimSpace(scope)) {
	case "global":
		s.cfg.GlobalPresets = removePresetByID(s.cfg.GlobalPresets, id)
	case "project", "":
		s.cfg.ProjectPresets[repo] = removePresetByID(s.cfg.ProjectPresets[repo], id)
	default:
		return ConfigView{}, fmt.Errorf("unknown preset scope %q", scope)
	}

	if err := s.saveLocked(); err != nil {
		return ConfigView{}, err
	}
	return s.unlockedView(), nil
}

// SetSelectedLocalPath remembers the active local project path in config.json.
func (s *ConfigStore) SetSelectedLocalPath(path string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cfg.SelectedLocalPath = filepath.Clean(strings.TrimSpace(path))
	if strings.TrimSpace(path) == "" {
		s.cfg.SelectedLocalPath = ""
	}
	return s.saveLocked()
}

// AddLocalProject adds or updates a local Git project in config.json.
func (s *ConfigStore) AddLocalProject(name, path, linkedRepo string) (ConfigView, error) {
	cleanedPath := filepath.Clean(strings.TrimSpace(path))
	if cleanedPath == "" || cleanedPath == "." {
		return ConfigView{}, errors.New("project folder path is required")
	}
	info, err := os.Stat(cleanedPath)
	if err != nil || !info.IsDir() {
		return ConfigView{}, fmt.Errorf("folder does not exist: %s", cleanedPath)
	}

	cleanedName := strings.TrimSpace(name)
	if cleanedName == "" {
		cleanedName = filepath.Base(cleanedPath)
	}

	cleanedLinked := strings.TrimSpace(linkedRepo)
	if cleanedLinked != "" {
		if _, _, err := parseRepoSlug(cleanedLinked); err != nil {
			return ConfigView{}, err
		}
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	for i, existing := range s.cfg.LocalProjects {
		if strings.EqualFold(filepath.Clean(existing.Path), cleanedPath) {
			s.cfg.LocalProjects[i].Name = cleanedName
			s.cfg.LocalProjects[i].LinkedRepo = cleanedLinked
			if err := s.saveLocked(); err != nil {
				return ConfigView{}, err
			}
			return s.unlockedView(), nil
		}
	}

	s.cfg.LocalProjects = append(s.cfg.LocalProjects, LocalProject{
		Name:       cleanedName,
		Path:       cleanedPath,
		LinkedRepo: cleanedLinked,
	})
	if s.cfg.SelectedLocalPath == "" {
		s.cfg.SelectedLocalPath = cleanedPath
	}

	if err := s.saveLocked(); err != nil {
		return ConfigView{}, err
	}
	return s.unlockedView(), nil
}

// RemoveLocalProject removes a local Git project by path.
func (s *ConfigStore) RemoveLocalProject(path string) (ConfigView, error) {
	cleanedPath := filepath.Clean(strings.TrimSpace(path))

	s.mu.Lock()
	defer s.mu.Unlock()

	filtered := make([]LocalProject, 0, len(s.cfg.LocalProjects))
	for _, p := range s.cfg.LocalProjects {
		if !strings.EqualFold(filepath.Clean(p.Path), cleanedPath) {
			filtered = append(filtered, p)
		}
	}
	s.cfg.LocalProjects = filtered

	if strings.EqualFold(filepath.Clean(s.cfg.SelectedLocalPath), cleanedPath) {
		if len(filtered) > 0 {
			s.cfg.SelectedLocalPath = filtered[0].Path
		} else {
			s.cfg.SelectedLocalPath = ""
		}
	}

	if err := s.saveLocked(); err != nil {
		return ConfigView{}, err
	}
	return s.unlockedView(), nil
}

func (s *ConfigStore) unlockedView() ConfigView {
	repos := slices.Clone(s.cfg.Repositories)
	locals := slices.Clone(s.cfg.LocalProjects)
	globals := slices.Clone(s.cfg.GlobalPresets)
	projects := make(map[string][]BranchPreset, len(s.cfg.ProjectPresets))
	for k, v := range s.cfg.ProjectPresets {
		projects[k] = slices.Clone(v)
	}
	return ConfigView{
		GitHubToken:       s.cfg.GitHubToken,
		HasToken:          strings.TrimSpace(s.cfg.GitHubToken) != "",
		Repositories:      repos,
		LocalProjects:     locals,
		GlobalPresets:     globals,
		ProjectPresets:    projects,
		SelectedRepo:      s.cfg.SelectedRepo,
		SelectedLocalPath: s.cfg.SelectedLocalPath,
		ConfigPath:        s.path,
	}
}

func removePresetByID(list []BranchPreset, id string) []BranchPreset {
	out := make([]BranchPreset, 0, len(list))
	for _, p := range list {
		if p.ID != id {
			out = append(out, p)
		}
	}
	return out
}

func parseRepoSlug(slug string) (string, string, error) {
	parts := strings.Split(strings.TrimSpace(slug), "/")
	if len(parts) != 2 || strings.TrimSpace(parts[0]) == "" || strings.TrimSpace(parts[1]) == "" {
		return "", "", fmt.Errorf("repository %q must be in owner/repo format", slug)
	}
	return strings.TrimSpace(parts[0]), strings.TrimSpace(parts[1]), nil
}

func newPresetID() string {
	var b [6]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "preset"
	}
	return hex.EncodeToString(b[:])
}
