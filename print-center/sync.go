package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"time"
)

var (
	imageModel = regexp.MustCompile(`^gpt-image-[a-z0-9.\-]{1,40}$`)
	textModel  = regexp.MustCompile(`^gpt-[a-z0-9.\-]{1,40}$`)
)

// merge puts a change on top of settings and checks the result. A null means "back to the default".
func merge(on Shared, patch []byte) (Shared, error) {
	var fields map[string]json.RawMessage
	odd := errors.New("That setting didn't make sense.")
	if json.Unmarshal(patch, &fields) != nil {
		return on, odd
	}
	def, _ := json.Marshal(defaults())
	var defs map[string]json.RawMessage
	json.Unmarshal(def, &defs)
	for k, v := range fields {
		d, known := defs[k]
		if !known {
			return on, odd
		}
		if string(v) == "null" {
			fields[k] = d
		}
	}
	b, _ := json.Marshal(fields)
	next := on
	next.Names = nil
	if _, there := fields["names"]; !there {
		next.Names = slices.Clone(on.Names)
	}
	if json.Unmarshal(b, &next) != nil {
		return on, odd
	}
	return tidy(next)
}

func tidy(s Shared) (Shared, error) {
	if !imageModel.MatchString(s.Model) || !textModel.MatchString(s.CheckModel) || !slices.Contains(qualities, s.Quality) {
		return s, errors.New("Pick one of the choices.")
	}
	if !(s.MonthlyCap >= 0 && s.MonthlyCap <= 500) {
		return s, errors.New("The monthly limit goes from $0 to $500.")
	}
	names := []string{}
	for _, n := range s.Names {
		if n = strings.TrimSpace(n); n != "" && len(names) < 40 {
			names = append(names, cut(n, 40))
		}
	}
	s.Names = names
	for _, p := range []*string{&s.PromptPage, &s.PromptSimple, &s.PromptMedium, &s.PromptDetailed, &s.PromptExpert, &s.PromptColor, &s.PromptDots, &s.IdeaNotes} {
		*p = strings.TrimSpace(*p)
		if len([]rune(*p)) > 2000 {
			return s, errors.New("Keep each instruction under 2,000 letters.")
		}
		if *p == "" && p != &s.IdeaNotes {
			return s, errors.New("The drawing instructions can't be empty.")
		}
	}
	return s, nil
}

// changedFrom lists the settings that aren't the defaults: what's worth sending up.
func changedFrom(base, s Shared) []byte {
	var a, b map[string]any
	x, _ := json.Marshal(base)
	y, _ := json.Marshal(s)
	json.Unmarshal(x, &a)
	json.Unmarshal(y, &b)
	for k := range b {
		if reflect.DeepEqual(a[k], b[k]) {
			delete(b, k)
		}
	}
	out, _ := json.Marshal(b)
	return out
}

type cloudSettings struct {
	Rev  int64           `json:"rev"`
	Data json.RawMessage `json:"data"`
}

// apply makes settings real on this PC. Starting with Windows is touched only when that setting changed,
// so a choice made in Windows' own Startup apps list isn't fought over.
func (e *Engine) apply(next Shared, rev int64) error {
	was := e.store.Get()
	if next.Autostart != was.Autostart {
		if err := setAutostart(next.Autostart); err != nil {
			return err
		}
	}
	if err := e.store.Update(func(c *Config) { c.Shared, c.Rev = next, rev }); err != nil {
		return err
	}
	setKeepAwake(next.KeepAwake)
	if next.Model != was.Model || next.CheckModel != was.CheckModel {
		e.clearDrawError()
	}
	e.nudge()
	return nil
}

func (e *Engine) take(c cloudSettings, from string) error {
	next, err := merge(defaults(), c.Data)
	if err != nil {
		// Something this version doesn't understand: keep what works, and don't ask again until it changes.
		logf("Settings from Ervin Central weren't usable, so the old ones stay: %v", err)
		return e.store.Update(func(cfg *Config) { cfg.Rev = c.Rev })
	}
	if from != "" && changedFrom(e.store.Get().Shared, next) != nil && string(changedFrom(e.store.Get().Shared, next)) != "{}" {
		var what map[string]any
		json.Unmarshal(changedFrom(e.store.Get().Shared, next), &what)
		keys := []string{}
		for k := range what {
			keys = append(keys, k)
		}
		slices.Sort(keys)
		logf("Settings changed %s: %s.", from, strings.Join(keys, ", "))
	}
	return e.apply(next, c.Rev)
}

func (e *Engine) push(ctx context.Context, key string, patch []byte, under bool) error {
	var c cloudSettings
	if err := rpc(ctx, "ec_printer_settings", map[string]any{"p_printer": key, "p_patch": json.RawMessage(patch), "p_under": under}, &c); err != nil {
		return err
	}
	return e.take(c, "")
}

// firstMatch sends up what was set on this PC before it ever matched up with the database.
func (e *Engine) firstMatch(ctx context.Context, key string) error {
	cfg := e.store.Get()
	if cfg.Rev != 0 {
		return nil
	}
	cfg.Autostart = getAutostart()
	return e.push(ctx, key, changedFrom(defaults(), cfg.Shared), true)
}

// sync trades news with the database: how this PC is doing, changed settings, a new version.
func (e *Engine) sync(ctx context.Context) {
	cfg := e.store.Get()
	key := unseal(cfg.PrinterKey)
	if key == "" {
		return
	}
	if err := e.firstMatch(ctx, key); err != nil {
		e.syncTrouble(ctx, err)
		return
	}
	cfg = e.store.Get()
	status := e.status(cfg)
	b, _ := json.Marshal(status)
	body := map[string]any{"p_printer": key, "p_rev": cfg.Rev, "p_version": version, "p_status": nil}
	if string(b) != e.lastStatus || time.Since(e.statusAt) > 5*time.Minute {
		body["p_status"] = status
	}
	var news struct {
		Settings *cloudSettings `json:"settings"`
		Build    *build         `json:"build"`
	}
	err := rpc(ctx, "ec_printer_sync", body, &news)
	e.syncTrouble(ctx, err)
	if err != nil {
		return
	}
	if body["p_status"] != nil {
		e.lastStatus, e.statusAt = string(b), time.Now()
	}
	if news.Settings != nil {
		if err := e.take(*news.Settings, "from Ervin Central"); err != nil {
			logf("Couldn't use the new settings: %v", err)
		}
	}
	if news.Build != nil {
		e.considerUpdate(ctx, key, *news.Build)
	}
}

// syncTrouble logs a problem once, not every five seconds.
func (e *Engine) syncTrouble(ctx context.Context, err error) {
	msg := ""
	if err != nil && ctx.Err() == nil {
		msg = err.Error()
	}
	if msg != "" && msg != e.syncErr {
		logf("Couldn't trade settings with Ervin Central: %s", msg)
	}
	e.syncErr = msg
}

// status is what Matt's Mac can see: no key, no ideas.
func (e *Engine) status(cfg Config) map[string]any {
	month := e.store.ThisMonth()
	draw := e.drawProblem(cfg)
	pc, _ := os.Hostname()
	lines := recentLog()
	if len(lines) > 40 {
		lines = lines[len(lines)-40:]
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	return map[string]any{"pc": pc, "printer": printerProblem(cfg.Printer, e.printers), "printers": e.printers, "drawing": draw, "lastDrawError": e.drawErr,
		"hasKey": cfg.OpenAIKey != "", "month": month, "autostart": getAutostart(), "rev": cfg.Rev, "badBuild": cfg.BadBuild, "log": lines}
}
