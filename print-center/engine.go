package main

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"sync"
	"time"
)

// A var so tests can build other versions. Bump it for every release.
var version = "1.3.0"

const (
	pollGap  = 5 * time.Second
	maxDraws = 2 // drawings at once, so two girls don't wait on each other
)

// Printer is one printer as Windows sees it. Problem is empty when it can take a page.
type Printer struct {
	Name    string `json:"name"`
	Driver  string `json:"driver"`
	Default bool   `json:"default"`
	Problem string `json:"problem"`
}

type Engine struct {
	store *Store

	mu         sync.Mutex
	printers   []Printer
	cloudOK    bool
	cloudErr   string
	cloudAt    time.Time
	drawErr    string    // the last thing that went wrong with ChatGPT; empty after a good drawing
	drawHold   time.Time // no new drawings until then (bad key, no credit)
	drawing    int
	printing   string
	lastTest   []byte // the test drawing, kept in memory only
	hadProblem string

	updating   bool // a new version is ready: finish what's going, take nothing new
	lastStatus string
	syncErr    string
	statusAt   time.Time
	restart    func(update) // main.go: close, then hand over to the new version
	alive      func()       // told once this version is up and running

	printMu sync.Mutex // one page at a time
	wake    chan struct{}
}

func newEngine(s *Store) *Engine { return &Engine{store: s, wake: make(chan struct{}, 1)} }

func (e *Engine) nudge() {
	select {
	case e.wake <- struct{}{}:
	default:
	}
}

// safely keeps one bad page or drawing from taking the whole program down.
func safely(what string, f func()) {
	defer func() {
		if r := recover(); r != nil {
			logf("Something broke while %s: %v", what, r)
		}
	}()
	f()
}

func (e *Engine) Run(ctx context.Context) {
	logf("Print Center %s started.", version)
	go func() {
		for ctx.Err() == nil {
			safely("looking for printers", e.lookAtPrinters)
			sleep(ctx, 10*time.Second, nil)
		}
	}()
	if e.alive != nil { // up for a few seconds without falling over; the internet has no say in it
		time.AfterFunc(5*time.Second, e.alive)
	}
	lastErr := ""
	for ctx.Err() == nil {
		gap := pollGap
		safely("checking the queue", func() {
			e.sync(ctx)
			more, err := e.poll(ctx)
			msg := ""
			if err != nil && ctx.Err() == nil {
				msg = err.Error()
				gap = 20 * time.Second
			}
			if msg != lastErr {
				if msg == "" {
					logf("Connected to Ervin Central again.")
				} else {
					logf("Can't use Ervin Central right now: %s", msg)
				}
				lastErr = msg
			}
			if more {
				gap = time.Second // maybe there's another one waiting
			}
		})
		sleep(ctx, gap, e.wake)
	}
}

func sleep(ctx context.Context, d time.Duration, wake <-chan struct{}) {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-t.C:
	case <-wake:
	case <-ctx.Done():
	}
}

func (e *Engine) lookAtPrinters() {
	list, err := listPrinters()
	if err != nil {
		logf("Windows couldn't list the printers: %v", err)
		return
	}
	cfg := e.store.Get()
	e.mu.Lock()
	e.printers = list
	problem := printerProblem(cfg.Printer, list)
	was := e.hadProblem
	e.hadProblem = problem
	e.mu.Unlock()
	if cfg.Printer == "" || was == problem {
		return
	}
	if problem == "" {
		logf("The printer is ready.")
	} else {
		logf("Printer: %s Pages will wait.", problem)
		notify("The printer needs a look", problem+" Pages will wait.")
	}
}

func printerProblem(name string, list []Printer) string {
	if name == "" {
		return "No printer picked yet."
	}
	for _, p := range list {
		if p.Name == name {
			return p.Problem
		}
	}
	return "Windows can't find “" + name + "”."
}

// drawProblem says why drawings are off, or "" when they're on.
func (e *Engine) drawProblem(cfg Config) string {
	switch {
	case cfg.OpenAIKey == "":
		return "No ChatGPT key yet."
	case cfg.PauseDraw:
		return "Drawings are paused."
	case e.store.ThisMonth().Dollars >= cfg.MonthlyCap:
		return fmt.Sprintf("This month's $%.2f limit is used up.", cfg.MonthlyCap)
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if time.Now().Before(e.drawHold) {
		return e.drawErr
	}
	return ""
}

func (e *Engine) canPrint(cfg Config) bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	return !cfg.PausePrint && printerProblem(cfg.Printer, e.printers) == ""
}

func (e *Engine) poll(ctx context.Context) (more bool, err error) {
	cfg := e.store.Get()
	key := unseal(cfg.PrinterKey)
	if key == "" {
		e.setCloud(false, "")
		return false, nil
	}
	canDraw, canPrint := e.drawProblem(cfg) == "", e.canPrint(cfg)
	e.mu.Lock()
	wantDraw, wantPage := e.drawing < maxDraws && !e.updating, e.printing == "" && !e.updating
	e.mu.Unlock()
	var next struct {
		Draw *Ask `json:"draw"`
		Page *struct {
			ID, Title, PNG string
		} `json:"page"`
	}
	err = rpc(ctx, "ec_printer_next", map[string]any{
		"p_printer": key, "p_can_draw": canDraw, "p_can_print": canPrint, "p_want_draw": wantDraw, "p_want_page": wantPage, "p_version": version,
	}, &next)
	if err != nil {
		var ce *cloudError
		if errors.As(err, &ce) && ce.keyRejected() {
			err = errors.New("this PC was disconnected. Connect it again with your code.")
		} else if errors.As(err, &ce) && ce.Status == 404 {
			err = errors.New("the Print Station part of the database isn't switched on yet.")
		}
		e.setCloud(false, err.Error())
		return false, err
	}
	e.setCloud(true, "")
	if next.Draw != nil {
		a := *next.Draw
		e.mu.Lock()
		e.drawing++
		e.mu.Unlock()
		go func() {
			defer func() { e.mu.Lock(); e.drawing--; e.mu.Unlock(); e.nudge() }()
			safely("making a drawing", func() { e.drawFor(ctx, key, a) })
		}()
	}
	if next.Page != nil {
		p := next.Page
		e.mu.Lock()
		e.printing = p.Title
		e.mu.Unlock()
		go func() {
			defer func() { e.mu.Lock(); e.printing = ""; e.mu.Unlock(); e.nudge() }()
			why := errors.New("the program had a problem with this page")
			safely("printing a page", func() {
				raw, err := base64.StdEncoding.DecodeString(p.PNG)
				if err == nil {
					err = e.Print(raw, p.Title)
				}
				why = err
			})
			body := map[string]any{"p_printer": key, "p_id": p.ID, "p_ok": why == nil, "p_error": nil}
			if why != nil {
				body["p_error"] = why.Error()
			}
			e.report(ctx, "ec_printer_done", body)
		}()
	}
	return next.Draw != nil || next.Page != nil, nil
}

func (e *Engine) setCloud(ok bool, why string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.cloudOK, e.cloudErr = ok, why
	if ok {
		e.cloudAt = time.Now()
	}
}

// report keeps trying through a short internet drop, so the phone hears how it went.
func (e *Engine) report(ctx context.Context, fn string, body map[string]any) {
	for try := 1; try <= 5; try++ {
		err := rpc(ctx, fn, body, nil)
		if err == nil || ctx.Err() != nil {
			return
		}
		var ce *cloudError
		if try == 5 || (errors.As(err, &ce) && ce.Status < 500) {
			logf("Couldn't report back to Ervin Central: %v", err)
			return
		}
		sleep(ctx, time.Duration(3*try)*time.Second, nil)
	}
}

func (e *Engine) drawFor(ctx context.Context, printerKey string, a Ask) {
	d, err := e.Draw(ctx, a)
	body := map[string]any{"p_printer": printerKey, "p_id": a.ID, "p_status": "ready"}
	switch {
	case err != nil:
		body["p_status"] = "failed"
	case d.No:
		body["p_status"], body["p_note"] = "no", d.Note
	case d.Answer != nil:
		body["p_answer"] = d.Answer
	default:
		body["p_image"], body["p_prompt"] = base64.StdEncoding.EncodeToString(d.PNG), d.Prompt
	}
	e.report(ctx, "ec_printer_drawn", body)
}

// Draw makes one picture with the saved settings, and keeps count of what it cost.
func (e *Engine) Draw(ctx context.Context, a Ask) (Drawing, error) {
	cfg := e.store.Get()
	start := time.Now()
	d, spent, err := drawIdea(ctx, unseal(cfg.OpenAIKey), cfg, a)
	made := 0
	if d.PNG != nil {
		made = 1
	}
	if spent > 0 {
		e.store.AddUsage(made, spent)
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	if err != nil {
		e.drawErr = plain(err)
		if needsPerson(err) {
			e.drawHold = time.Now().Add(10 * time.Minute)
		}
		logf("A drawing didn't work: %s", e.drawErr)
		return d, errors.New(e.drawErr)
	}
	e.drawErr, e.drawHold = "", time.Time{}
	if d.No {
		logf("An idea was turned down as not right for kids.")
	} else if d.Answer != nil {
		logf("Wrote the words for a page (about %.2f¢).", spent*100)
	} else {
		logf("Made a drawing in %d seconds (about %.1f¢).", int(time.Since(start).Seconds()), spent*100)
	}
	return d, nil
}

func (e *Engine) clearDrawError() {
	e.mu.Lock()
	e.drawErr, e.drawHold = "", time.Time{}
	e.mu.Unlock()
}

func (e *Engine) Print(raw []byte, title string) error {
	e.printMu.Lock()
	defer e.printMu.Unlock()
	name := e.store.Get().Printer
	if name == "" {
		return errors.New("no printer picked yet")
	}
	page, err := decodePage(raw)
	if err == nil {
		err = printPage(name, "Ervin Central - "+title, page)
	}
	if err != nil {
		logf("Couldn't print “%s”: %v", title, err)
		return err
	}
	logf("Sent to the printer: %s", title)
	if !e.store.Get().Printed {
		e.store.Update(func(c *Config) { c.Printed = true })
	}
	return nil
}
