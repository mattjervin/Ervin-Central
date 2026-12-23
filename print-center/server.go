package main

import (
	"context"
	"crypto/subtle"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"time"
)

//go:embed ui
var uiFiles embed.FS

// Server is the admin window's back end. It listens on this PC only, answers only pages it opened itself
// (a one-time ticket becomes a cookie), and never hands a saved key back out.
type Server struct {
	e       *Engine
	host    string
	session string
	quit    func()

	mu      sync.Mutex
	tickets map[string]time.Time
}

func newServer(e *Engine, quit func()) (*Server, net.Listener, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:48620")
	for i := 0; err != nil && i < 6 && os.Getenv("PC_SESSION") != ""; i++ { // the old version is just letting go of it
		time.Sleep(500 * time.Millisecond)
		ln, err = net.Listen("tcp", "127.0.0.1:48620")
	}
	if err != nil { // something else has it: any free one will do
		if ln, err = net.Listen("tcp", "127.0.0.1:0"); err != nil {
			return nil, nil, err
		}
	}
	session := os.Getenv("PC_SESSION") // after an update, a window that's open keeps working
	os.Unsetenv("PC_SESSION")
	if len(session) != 64 {
		session = randomHex(32)
	}
	return &Server{e: e, host: ln.Addr().String(), session: session, quit: quit, tickets: map[string]time.Time{}}, ln, nil
}

// OpenURL is good for one opening within a minute.
func (s *Server) OpenURL() string {
	t := randomHex(24)
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, at := range s.tickets {
		if time.Since(at) > time.Minute {
			delete(s.tickets, k)
		}
	}
	s.tickets[t] = time.Now()
	return "http://" + s.host + "/open?t=" + t
}

func (s *Server) takeTicket(t string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	at, ok := s.tickets[t]
	delete(s.tickets, t)
	return ok && time.Since(at) < time.Minute
}

const csp = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Content-Security-Policy", csp)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Cache-Control", "no-store")
	// A web page that points its own name at 127.0.0.1 shows up with that name here.
	if r.Host != s.host {
		http.Error(w, "Not here", http.StatusForbidden)
		return
	}
	if r.URL.Path == "/open" && r.Method == "GET" && s.takeTicket(r.URL.Query().Get("t")) {
		http.SetCookie(w, &http.Cookie{Name: "pc", Value: s.session, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode})
		http.Redirect(w, r, "/", http.StatusSeeOther)
		return
	}
	c, err := r.Cookie("pc")
	if err != nil || subtle.ConstantTimeCompare([]byte(c.Value), []byte(s.session)) != 1 {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			reply(w, 401, map[string]string{"error": "closed"})
			return
		}
		w.WriteHeader(401)
		h.Set("Content-Type", "text/html; charset=utf-8")
		io.WriteString(w, `<!doctype html><meta charset=utf-8><title>Print Center</title><body style="background:#050b08;color:#dbe8df;font:18px 'Segoe UI',sans-serif;display:grid;place-items:center;height:90vh;text-align:center"><p>Open Print Center from its icon by the clock,<br>or from the Start menu.</p>`)
		return
	}
	if !strings.HasPrefix(r.URL.Path, "/api/") {
		root, _ := fs.Sub(uiFiles, "ui")
		http.FileServerFS(root).ServeHTTP(w, r)
		return
	}
	if r.Method == "POST" && (r.Header.Get("X-Print-Center") != "1" || r.Header.Get("Origin") != "http://"+s.host) {
		reply(w, 403, map[string]string{"error": "Not from this window"})
		return
	}
	s.api(w, r)
}

func reply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

type ok struct {
	OK bool `json:"ok"`
}

func (s *Server) api(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 12<<20)
	var in struct {
		Pin, Key, Idea, Style, Detail, ID, Title, PNG string
		Draws, Prints                                 int
		Settings                                      map[string]json.RawMessage
	}
	if r.Method == "POST" {
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil && !errors.Is(err, io.EOF) {
			reply(w, 400, map[string]string{"error": "That didn't come through right."})
			return
		}
	}
	var out any = ok{true}
	var err error
	ctx := r.Context()
	key := func() string { return unseal(s.e.store.Get().PrinterKey) }
	switch r.Method + " " + strings.TrimPrefix(r.URL.Path, "/api/") {
	case "GET state":
		out = s.state()
	case "GET cloud":
		var v json.RawMessage
		if err = rpc(ctx, "ec_printer_admin", map[string]any{"p_printer": key()}, &v); err == nil {
			out = v
		}
	case "GET drawing":
		var b64 *string
		if err = rpc(ctx, "ec_printer_image", map[string]any{"p_printer": key(), "p_id": r.URL.Query().Get("id")}, &b64); err == nil {
			if b64 == nil {
				err = errors.New("That picture isn't kept anymore.")
			} else {
				b, _ := base64.StdEncoding.DecodeString(*b64)
				w.Header().Set("Content-Type", "image/png")
				w.Write(b)
				return
			}
		}
	case "GET test-drawing":
		s.e.mu.Lock()
		b := s.e.lastTest
		s.e.mu.Unlock()
		w.Header().Set("Content-Type", "image/png")
		w.Write(b)
		return
	case "POST connect":
		err = s.connect(ctx, in.Pin)
	case "POST disconnect":
		if k := key(); k != "" {
			if e := rpc(ctx, "ec_printer_leave", map[string]any{"p_printer": k}, nil); e != nil {
				logf("Disconnected here, but Ervin Central didn't hear it: %v", e)
			}
		}
		err = s.e.store.Update(func(c *Config) { c.PrinterKey = "" })
		s.e.setCloud(false, "")
	case "POST settings":
		err = s.settings(ctx, in.Settings)
	case "POST openai-key":
		err = s.saveKey(ctx, strings.TrimSpace(in.Key))
	case "POST test-drawing":
		cfg := s.e.store.Get()
		if cfg.OpenAIKey == "" {
			err = errors.New("Add your ChatGPT key first.")
			break
		}
		if s.e.store.ThisMonth().Dollars >= cfg.MonthlyCap {
			err = errors.New("This month's limit is used up. Raise it to try a drawing.")
			break
		}
		if len(strings.TrimSpace(in.Idea)) < 3 {
			err = errors.New("Type an idea first.")
			break
		}
		// Finish even if the window closes: it's paid for either way.
		var d Drawing
		if d, err = s.e.Draw(context.WithoutCancel(ctx), Ask{Idea: in.Idea, Style: "page", Detail: "easy"}); err == nil {
			s.e.mu.Lock()
			s.e.lastTest = d.PNG
			s.e.mu.Unlock()
			out = map[string]any{"ok": true, "no": d.No, "note": d.Note}
		}
	case "POST print":
		var b []byte
		if b, err = base64.StdEncoding.DecodeString(in.PNG); err == nil {
			err = s.e.Print(b, cut(in.Title, 60))
		}
	case "POST limits":
		err = rpc(ctx, "ec_printer_limits", map[string]any{"p_printer": key(), "p_draws": in.Draws, "p_prints": in.Prints}, nil)
	case "POST cancel":
		err = rpc(ctx, "ec_printer_cancel", map[string]any{"p_printer": key(), "p_id": in.ID}, nil)
	case "POST quit":
		defer time.AfterFunc(300*time.Millisecond, s.quit)
	case "POST uninstall":
		err = s.remove(ctx)
	default:
		reply(w, 404, map[string]string{"error": "No such thing"})
		return
	}
	if err != nil {
		reply(w, 422, map[string]string{"error": friendly(err)})
		return
	}
	reply(w, 200, out)
}

// remove signs this PC off, then takes the program and its settings away.
func (s *Server) remove(ctx context.Context) error {
	if k := unseal(s.e.store.Get().PrinterKey); k != "" {
		ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		rpc(ctx, "ec_printer_leave", map[string]any{"p_printer": k}, nil)
	}
	if err := uninstall(); err != nil {
		return err
	}
	time.AfterFunc(300*time.Millisecond, s.quit)
	return nil
}

func friendly(err error) string {
	var ce *cloudError
	var ne net.Error
	switch {
	case errors.As(err, &ce) && ce.keyRejected():
		return "This PC isn't connected to Ervin Central."
	case errors.As(err, &ce) && ce.Status == 404:
		return "The Print Station part of the database isn't switched on yet."
	case errors.As(err, &ne):
		return "Couldn't get through. Check this PC's internet."
	}
	return err.Error()
}

func prompts(c Shared) map[string]string {
	return map[string]string{"promptPage": c.PromptPage, "promptSimple": c.PromptSimple, "promptMedium": c.PromptMedium, "promptDetailed": c.PromptDetailed, "promptExpert": c.PromptExpert, "promptColor": c.PromptColor, "promptDots": c.PromptDots, "ideaNotes": c.IdeaNotes}
}

func cut(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

func (s *Server) connect(ctx context.Context, pin string) error {
	name, _ := os.Hostname()
	var res struct {
		OK         bool
		Error, Key string
	}
	if err := rpc(ctx, "ec_printer_enroll", map[string]any{"p_device": s.e.store.Get().DeviceID, "p_pin": pin, "p_name": name}, &res); err != nil {
		return err
	}
	if !res.OK {
		if res.Error == "wait" {
			return errors.New("Too many wrong tries. Wait 15 minutes and try again.")
		}
		return errors.New("That's not Dad's or Mom's code.")
	}
	sealed, err := seal(res.Key)
	if err != nil {
		return err
	}
	if err := s.e.store.Update(func(c *Config) { c.PrinterKey, c.Rev = sealed, 0 }); err != nil {
		return err
	}
	logf("Connected to Ervin Central.")
	s.e.setCloud(true, "")
	s.e.nudge()
	return nil
}

func (s *Server) saveKey(ctx context.Context, key string) error {
	if key == "" {
		s.e.clearDrawError()
		logf("ChatGPT key removed.")
		return s.e.store.Update(func(c *Config) { c.OpenAIKey, c.OpenAITail, c.KeyTested = "", "", false })
	}
	if len(key) < 20 || strings.ContainsAny(key, " \r\n\t") || !strings.HasPrefix(key, "sk-") {
		return errors.New("That doesn't look like an OpenAI key. It starts with “sk-”.")
	}
	if err := testKey(ctx, key, s.e.store.Get().Model); err != nil {
		var oe *openaiError
		// A key limited to certain permissions may not be allowed to look models up and still draw fine.
		if !errors.As(err, &oe) || oe.Status != 403 {
			return errors.New(plain(err))
		}
	}
	sealed, err := seal(key)
	if err != nil {
		return err
	}
	s.e.clearDrawError()
	logf("ChatGPT key saved.")
	err = s.e.store.Update(func(c *Config) { c.OpenAIKey, c.OpenAITail, c.KeyTested = sealed, key[len(key)-4:], true })
	s.e.nudge()
	return err
}

// settings saves a change made in the window. Once connected it goes to the database first, so the
// Mac and this PC can never disagree about what's set.
func (s *Server) settings(ctx context.Context, in map[string]json.RawMessage) error {
	b, _ := json.Marshal(in)
	cfg := s.e.store.Get()
	if _, err := merge(cfg.Shared, b); err != nil {
		return err
	}
	key := unseal(cfg.PrinterKey)
	if key == "" {
		next, _ := merge(cfg.Shared, b)
		return s.e.apply(next, 0)
	}
	if err := s.e.firstMatch(ctx, key); err != nil {
		return err
	}
	return s.e.push(ctx, key, b, false)
}

func (s *Server) state() map[string]any {
	cfg := s.e.store.Get()
	month := s.e.store.ThisMonth()
	drawProblem := s.e.drawProblem(cfg)
	pc, _ := os.Hostname()
	s.e.mu.Lock()
	defer s.e.mu.Unlock()
	choices := models
	if !slices.Contains(choices, cfg.Model) {
		choices = append([]string{cfg.Model}, models...)
	}
	return map[string]any{
		"version": version, "pc": pc, "test": devMode,
		"cloud":    map[string]any{"connected": cfg.PrinterKey != "", "ok": s.e.cloudOK, "error": s.e.cloudErr},
		"printer":  map[string]any{"name": cfg.Printer, "problem": printerProblem(cfg.Printer, s.e.printers), "list": s.e.printers, "paused": cfg.PausePrint, "busy": s.e.printing, "proven": cfg.Printed},
		"chatgpt":  map[string]any{"hasKey": cfg.OpenAIKey != "", "tail": cfg.OpenAITail, "problem": drawProblem, "lastError": s.e.drawErr, "paused": cfg.PauseDraw, "busy": s.e.drawing, "model": cfg.Model, "models": choices, "quality": cfg.Quality, "cap": cfg.MonthlyCap, "checkModel": cfg.CheckModel, "prompts": prompts(cfg.Shared), "defaults": prompts(defaults()), "month": month, "names": append([]string{}, cfg.Names...), "hasTest": s.e.lastTest != nil},
		"settings": map[string]any{"autostart": getAutostart(), "keepAwake": cfg.KeepAwake},
		"log":      recentLog(),
	}
}
