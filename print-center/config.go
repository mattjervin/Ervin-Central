package main

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Shared is everything that can be changed from this PC's window or from Matt's Mac. It lives in the
// database (print_settings) and this PC keeps a copy, so it also works through an internet drop.
type Shared struct {
	Printer    string   `json:"printer"`
	PausePrint bool     `json:"pausePrint"`
	PauseDraw  bool     `json:"pauseDraw"`
	KeepAwake  bool     `json:"keepAwake"`
	Autostart  bool     `json:"autostart"`
	Model      string   `json:"model"`
	Quality    string   `json:"quality"`
	CheckModel string   `json:"checkModel"`
	MonthlyCap float64  `json:"monthlyCap"` // dollars; drawings stop here
	Names      []string `json:"names"`      // swapped for "a kid" before an idea leaves this PC
	// The wording ChatGPT gets. What isn't right for kids is fixed in openai.go, on purpose.
	PromptPage     string `json:"promptPage"`
	PromptSimple   string `json:"promptSimple"`
	PromptMedium   string `json:"promptMedium"`
	PromptDetailed string `json:"promptDetailed"`
	PromptExpert   string `json:"promptExpert"`
	PromptColor    string `json:"promptColor"`
	PromptDots     string `json:"promptDots"`
	IdeaNotes      string `json:"ideaNotes"`
}

func defaults() Shared {
	return Shared{KeepAwake: true, Autostart: true, Model: models[0], Quality: "medium", CheckModel: "gpt-6-luna", MonthlyCap: 10, Names: []string{},
		PromptPage: promptPage, PromptSimple: promptSimple, PromptMedium: promptMedium, PromptDetailed: promptDetailed, PromptExpert: promptExpert, PromptColor: promptColor, PromptDots: promptDots}
}

// Config is what config.json holds. The two keys are encrypted for this Windows user (DPAPI) before
// they are written, so the file is useless on another PC or to another user.
type Config struct {
	Shared
	Rev        int64  `json:"rev"` // which print_settings this copy is; 0 = never matched up
	DeviceID   string `json:"deviceId"`
	PrinterKey string `json:"printerKey"`
	OpenAIKey  string `json:"openaiKey"`
	OpenAITail string `json:"openaiTail"`
	KeyTested  bool   `json:"keyTested"`
	Printed    bool   `json:"printed"`  // a test page or a real page has gone out
	BadBuild   string `json:"badBuild"` // an update that wouldn't start here; never tried again
}

// Month is one month's drawings, counted here from what OpenAI reports for each one.
type Month struct {
	Drawings int     `json:"drawings"`
	Dollars  float64 `json:"dollars"`
}

var models = []string{"gpt-image-2.6-flare", "gpt-image-2.6-sunburst", "gpt-image-2.5-flare"}
var qualities = []string{"low", "medium", "high"}

type Store struct {
	mu    sync.Mutex
	dir   string
	cfg   Config
	usage map[string]Month
}

func openStore(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	s := &Store{dir: dir, usage: map[string]Month{}}
	s.cfg = Config{Shared: defaults()}
	if err := readJSON(filepath.Join(dir, "config.json"), &s.cfg); err != nil {
		// Damaged file: keep it for a look, start fresh, and let the setup steps show again.
		os.Rename(filepath.Join(dir, "config.json"), filepath.Join(dir, "config.damaged.json"))
		logf("Settings file was damaged, so setup starts over: %v", err)
	}
	if err := readJSON(filepath.Join(dir, "usage.json"), &s.usage); err != nil || s.usage == nil {
		s.usage = map[string]Month{}
	}
	if s.cfg.DeviceID == "" {
		s.cfg.DeviceID = "pc-" + randomHex(12)
		if err := s.save(); err != nil {
			return nil, err
		}
	}
	return s, nil
}

func readJSON(path string, into any) error {
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	return json.Unmarshal(b, into)
}

func writeJSON(path string, v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	tmp := path + ".new"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func (s *Store) save() error { return writeJSON(filepath.Join(s.dir, "config.json"), s.cfg) }

func (s *Store) Get() Config {
	s.mu.Lock()
	defer s.mu.Unlock()
	c := s.cfg
	c.Names = append([]string(nil), s.cfg.Names...)
	return c
}

// reload picks up what another copy of the program saved.
func (s *Store) reload() {
	s.mu.Lock()
	defer s.mu.Unlock()
	readJSON(filepath.Join(s.dir, "config.json"), &s.cfg)
}

func (s *Store) Update(f func(*Config)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	f(&s.cfg)
	return s.save()
}

func monthKey() string { return time.Now().Format("2006-01") }

func (s *Store) ThisMonth() Month {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.usage[monthKey()]
}

func (s *Store) AddUsage(drawings int, dollars float64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	m := s.usage[monthKey()]
	m.Drawings += drawings
	m.Dollars += dollars
	s.usage[monthKey()] = m
	if err := writeJSON(filepath.Join(s.dir, "usage.json"), s.usage); err != nil {
		logf("Couldn't save the spending count: %v", err)
	}
}

func seal(plain string) (string, error) {
	if plain == "" {
		return "", nil
	}
	b, err := protect([]byte(plain))
	return base64.StdEncoding.EncodeToString(b), err
}

func unseal(sealed string) string {
	if sealed == "" {
		return ""
	}
	b, err := base64.StdEncoding.DecodeString(sealed)
	if err == nil {
		b, err = unprotect(b)
	}
	if err != nil {
		logf("A saved key can't be read by this Windows user: %v", err)
		return ""
	}
	return string(b)
}

func randomHex(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// ---- Log: a small file, and the last lines for the Activity page. Never write a key, code or idea here. ----

type LogLine struct {
	At   time.Time `json:"at"`
	Text string    `json:"text"`
}

var logs struct {
	sync.Mutex
	path  string
	lines []LogLine
}

func logf(format string, a ...any) {
	line := LogLine{time.Now(), strings.ReplaceAll(fmt.Sprintf(format, a...), "\n", " ")}
	logs.Lock()
	defer logs.Unlock()
	logs.lines = append(logs.lines, line)
	if len(logs.lines) > 200 {
		logs.lines = logs.lines[len(logs.lines)-200:]
	}
	if logs.path == "" {
		return
	}
	if st, err := os.Stat(logs.path); err == nil && st.Size() > 1<<20 {
		os.Rename(logs.path, logs.path+".old")
	}
	if f, err := os.OpenFile(logs.path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600); err == nil {
		fmt.Fprintf(f, "%s  %s\r\n", line.At.Format("2006-01-02 15:04:05"), line.Text)
		f.Close()
	}
}

func recentLog() []LogLine {
	logs.Lock()
	defer logs.Unlock()
	return append([]LogLine{}, logs.lines...)
}
