package main

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func letter(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewGray(image.Rect(0, 0, w, h))
	for i := range img.Pix {
		img.Pix[i] = 255
	}
	img.SetGray(9, 0, color.Gray{Y: 0})
	var b bytes.Buffer
	png.Encode(&b, img)
	return b.Bytes()
}

func TestPages(t *testing.T) {
	p, err := decodePage(letter(t, 2550, 3300))
	if err != nil || p.Stride != 320 || p.Bits[0] != 0 || p.Bits[1] != 0x40 {
		t.Fatalf("wrong bits: %v %+v", err, p.Bits[:2])
	}
	for _, bad := range [][]byte{letter(t, 3300, 2550), letter(t, 100, 130), []byte("not a picture"), nil} {
		if _, err := decodePage(bad); err == nil {
			t.Error("took a bad page")
		}
	}
}

func TestColorPages(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 850, 1100))
	for i := range img.Pix {
		img.Pix[i] = 255
	}
	for x := 0; x < 100; x++ {
		img.SetRGBA(x, 0, color.RGBA{200, 30, 10, 255})
	}
	var b bytes.Buffer
	png.Encode(&b, img)
	p, err := decodePage(b.Bytes())
	if err != nil || !p.Color || p.Stride != 2552 || p.Bits[0] != 10 || p.Bits[1] != 30 || p.Bits[2] != 200 || p.Bits[300] != 255 {
		t.Fatalf("wrong color page: %v", err)
	}
	if p, _ := decodePage(letter(t, 2550, 3300)); p.Color {
		t.Error("a black page went out in color")
	}
	if got := drawingPrompt("A cat.", Ask{Style: "color"}, Config{Shared: defaults()}); !strings.Contains(got, "full-color") {
		t.Error("color asks need the color prompt")
	}
}

func TestNamesStayHome(t *testing.T) {
	names := []string{"Robin", "Bo", "", " Zoë "}
	for in, want := range map[string]string{
		"robin riding a horse":     "a kid riding a horse",
		"Robin Robin and Bo's cat": "a kid a kid and a kid's cat",
		"a robot in a bowl":        "a robot in a bowl",
		"ZOË!":                     "a kid!",
	} {
		if got := hideNames(in, names); got != want {
			t.Errorf("%q → %q, want %q", in, got, want)
		}
	}
}

// A pretend OpenAI. It remembers what it was sent.
func fakeOpenAI(t *testing.T, check, picture http.HandlerFunc) *strings.Builder {
	t.Helper()
	var seen strings.Builder
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		seen.Write(b)
		switch r.URL.Path {
		case "/responses":
			check(w, r)
		case "/images/generations", "/images/edits":
			seen.WriteString(r.URL.Path)
			picture(w, r)
		}
	}))
	was := openaiURL
	openaiURL = srv.URL
	t.Cleanup(func() { openaiURL = was; srv.Close() })
	return &seen
}

func says(status int, body string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(status); io.WriteString(w, body) }
}

func verdict(v string) http.HandlerFunc {
	b, _ := json.Marshal(v)
	return says(200, `{"status":"completed","output":[{"type":"reasoning"},{"type":"message","content":[{"type":"output_text","text":`+string(b)+`}]}],"usage":{"input_tokens":400,"output_tokens":100}}`)
}

func testEngine(t *testing.T) *Engine {
	t.Helper()
	s, err := openStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	key, _ := seal("sk-test-0123456789abcdef")
	s.Update(func(c *Config) { c.OpenAIKey = key; c.Names = []string{"Robin"} })
	return newEngine(s)
}

func TestDrawing(t *testing.T) {
	pic := base64.StdEncoding.EncodeToString([]byte("\x89PNG\r\n\x1a\nxx"))
	seen := fakeOpenAI(t, verdict(`{"ok":true,"scene":"Robin rides a unicorn.","note":""}`),
		says(200, `{"data":[{"b64_json":"`+pic+`"}],"usage":{"input_tokens":200,"output_tokens":1500}}`))
	e := testEngine(t)
	d, err := e.Draw(context.Background(), Ask{Idea: "Robin on a unicorn", Style: "page", Detail: "simple"})
	if err != nil || len(d.PNG) == 0 || !strings.Contains(d.Prompt, "coloring book page") {
		t.Fatal(err, d)
	}
	if strings.Contains(seen.String(), "Robin") {
		t.Error("a name left this PC")
	}
	if m := e.store.ThisMonth(); m.Drawings != 1 || m.Dollars < 0.045 || m.Dollars > 0.047 {
		t.Errorf("wrong count: %+v", m)
	}
	e.store.Update(func(c *Config) { c.MonthlyCap = 0.04 })
	if e.drawProblem(e.store.Get()) == "" {
		t.Error("kept drawing past the limit")
	}
}

func TestWordsChangesAndAnswers(t *testing.T) {
	cfg := Config{Shared: defaults()}
	card := drawingPrompt("A cat.", Ask{Style: "page", Detail: "expert", Shape: "card", Words: `Happy "Birthday"`}, cfg)
	for _, want := range []string{`"Happy 'Birthday'"`, "hollow", "greeting card", promptExpert} {
		if !strings.Contains(card, want) {
			t.Errorf("missing %q in %s", want, card)
		}
	}
	for d, want := range map[string]string{"simple": promptSimple, "easy": promptSimple, "medium": promptMedium, "detailed": promptDetailed, "hard": promptDetailed} {
		if got := drawingPrompt("A cat.", Ask{Style: "page", Detail: d}, cfg); !strings.Contains(got, want) || !strings.Contains(got, "No words") {
			t.Errorf("%s: %s", d, got)
		}
	}
	pic := base64.StdEncoding.EncodeToString([]byte("\x89PNG\r\n\x1a\nxx"))
	seen := fakeOpenAI(t, verdict(`{"ok":true,"scene":"Add a red hat.","words":"","note":""}`),
		says(200, `{"data":[{"b64_json":"`+pic+`"}],"usage":{"input_tokens":1200,"output_tokens":1500,"input_tokens_details":{"image_tokens":1000,"text_tokens":200}}}`))
	e := testEngine(t)
	d, err := e.Draw(context.Background(), Ask{Idea: "give Robin a hat", Style: "color", Detail: "easy", Was: "Robin on a horse", Image: "AAAA"})
	if err != nil || !strings.HasPrefix(d.Prompt, "Change this picture: Add a red hat.") || strings.Contains(d.Prompt, "No words") {
		t.Fatal(err, d.Prompt)
	}
	if s := seen.String(); !strings.Contains(s, "/images/edits") || !strings.Contains(s, "data:image/png;base64,AAAA") || strings.Contains(s, "Robin") {
		t.Error("wrong change request:", s)
	}
	never := func(w http.ResponseWriter, _ *http.Request) { t.Error("paid for a picture it shouldn't have") }
	seen = fakeOpenAI(t, func(http.ResponseWriter, *http.Request) { t.Error("a name in the words went out") }, never)
	if d, err := e.Draw(context.Background(), Ask{Idea: "a cake", Words: "Happy Birthday Robin", Style: "color"}); err != nil || !d.No {
		t.Error(d, err)
	}
	fakeOpenAI(t, verdict(`{"ok":true,"note":"","title":"Cats","body":"","items":["PURR","WHISKERS"]}`), never)
	if d, err := e.Draw(context.Background(), Ask{Idea: "cats", Style: "words"}); err != nil || d.Answer == nil || d.Answer.Title != "Cats" || len(d.Answer.Items) != 2 {
		t.Error(d, err)
	}
	fakeOpenAI(t, verdict(`{"ok":false,"note":"","title":"","body":"","items":[]}`), never)
	if d, err := e.Draw(context.Background(), Ask{Idea: "x", Style: "story"}); err != nil || !d.No || d.Note == "" {
		t.Error(d, err)
	}
}

func TestTurnedDownAndBroken(t *testing.T) {
	never := func(w http.ResponseWriter, _ *http.Request) { t.Error("paid for a picture it shouldn't have") }
	fakeOpenAI(t, verdict(`{"ok":false,"scene":"","note":"How about a puppy?"}`), never)
	e := testEngine(t)
	if d, err := e.Draw(context.Background(), Ask{Idea: "something mean"}); err != nil || !d.No || d.Note != "How about a puppy?" {
		t.Error(d, err)
	}
	fakeOpenAI(t, says(200, `{"status":"completed","output":[{"content":[{"type":"refusal","refusal":"no"}]}]}`), never)
	if d, err := e.Draw(context.Background(), Ask{Idea: "x"}); err != nil || !d.No || d.Note == "" {
		t.Error(d, err)
	}
	fakeOpenAI(t, verdict(`{"ok":true,"scene":"A cat.","note":""}`), says(400, `{"error":{"code":"moderation_blocked","message":"blocked"}}`))
	if d, err := e.Draw(context.Background(), Ask{Idea: "x"}); err != nil || !d.No {
		t.Error(d, err)
	}
	fakeOpenAI(t, says(401, `{"error":{"code":"invalid_api_key","message":"Incorrect API key provided: sk-test-0123"}}`), never)
	_, err := e.Draw(context.Background(), Ask{Idea: "x"})
	if err == nil || strings.Contains(err.Error(), "sk-test") || e.drawProblem(e.store.Get()) == "" {
		t.Error("a bad key should stop drawings and say so without showing it:", err)
	}
	e.clearDrawError()
	fakeOpenAI(t, says(429, `{"error":{"code":"insufficient_quota","message":"quota"}}`), never)
	if _, err := e.Draw(context.Background(), Ask{Idea: "x"}); err == nil || !strings.Contains(err.Error(), "credit") {
		t.Error(err)
	}
}

func TestWindowIsPrivate(t *testing.T) {
	e := testEngine(t)
	s := &Server{e: e, host: "127.0.0.1:48620", session: "secret", tickets: map[string]time.Time{}}
	ask := func(method, path, host, cookie string, h map[string]string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(`{"settings":{"pauseDraw":true}}`))
		r.Host = host
		if cookie != "" {
			r.AddCookie(&http.Cookie{Name: "pc", Value: cookie})
		}
		for k, v := range h {
			r.Header.Set(k, v)
		}
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		return w
	}
	good := map[string]string{"X-Print-Center": "1", "Origin": "http://127.0.0.1:48620"}
	for name, w := range map[string]*httptest.ResponseRecorder{
		"no cookie":      ask("GET", "/api/state", s.host, "", nil),
		"wrong cookie":   ask("GET", "/api/state", s.host, "guess", nil),
		"other name":     ask("GET", "/api/state", "evil.example:48620", "secret", nil),
		"other site":     ask("POST", "/api/settings", s.host, "secret", map[string]string{"X-Print-Center": "1", "Origin": "https://evil.example"}),
		"plain form":     ask("POST", "/api/settings", s.host, "secret", map[string]string{"Origin": "http://127.0.0.1:48620"}),
		"made-up ticket": ask("GET", "/open?t=abc", s.host, "", nil),
	} {
		if w.Code < 400 {
			t.Errorf("%s got in: %d", name, w.Code)
		}
	}
	if w := ask("POST", "/api/settings", s.host, "secret", good); w.Code != 200 || !e.store.Get().PauseDraw {
		t.Error("the real window couldn't save", w.Code, w.Body)
	}
	path := strings.TrimPrefix(s.OpenURL(), "http://"+s.host)
	if w := ask("GET", path, s.host, "", nil); w.Code != 303 {
		t.Error("ticket didn't work", w.Code)
	}
	if w := ask("GET", path, s.host, "", nil); w.Code != 401 {
		t.Error("ticket worked twice", w.Code)
	}
	if body := ask("GET", "/api/state", s.host, "secret", nil).Body.String(); strings.Contains(body, "sk-test") || strings.Contains(body, e.store.Get().OpenAIKey) {
		t.Error("the key came back out")
	}
}

func TestSettingsSurvive(t *testing.T) {
	dir := t.TempDir()
	s, _ := openStore(dir)
	s.Update(func(c *Config) { c.Printer = "Brother" })
	if s2, _ := openStore(dir); s2.Get().Printer != "Brother" || s2.Get().DeviceID != s.Get().DeviceID {
		t.Error("settings didn't come back")
	}
	os.WriteFile(filepath.Join(dir, "config.json"), []byte("{oops"), 0o600)
	if s3, err := openStore(dir); err != nil || s3.Get().Model != models[0] {
		t.Error("a damaged file should start setup over", err)
	}
}

func TestSettingsFromAfar(t *testing.T) {
	d := defaults()
	got, err := merge(d, []byte(`{"quality":"high","names":[" Robin ",""],"promptPage":"Only circles."}`))
	if err != nil || got.Quality != "high" || len(got.Names) != 1 || got.Names[0] != "Robin" || got.PromptPage != "Only circles." || got.PromptDots != d.PromptDots {
		t.Fatal(err, got)
	}
	if back, err := merge(got, []byte(`{"promptPage":null,"quality":null}`)); err != nil || back.PromptPage != d.PromptPage || back.Quality != "medium" || len(back.Names) != 1 {
		t.Error("null should mean the default", err, back)
	}
	for _, bad := range []string{`{"quality":"ultra"}`, `{"monthlyCap":9999}`, `{"model":"dall-e/../x"}`, `{"openaiKey":"x"}`, `{"printer":5}`, `{"promptPage":" "}`, `[]`, `nope`, `{"promptPage":"` + strings.Repeat("a", 2001) + `"}`} {
		if _, err := merge(d, []byte(bad)); err == nil {
			t.Error("took", bad[:min(len(bad), 40)])
		}
	}
	if s := string(changedFrom(d, d)); s != "{}" {
		t.Error("defaults aren't changes:", s)
	}
	if s := string(changedFrom(d, got)); strings.Contains(s, "promptDots") || !strings.Contains(s, "Only circles") {
		t.Error(s)
	}
}

func TestWordingIsUsedAndSafetyStays(t *testing.T) {
	seen := fakeOpenAI(t, verdict(`{"ok":true,"scene":"A cat.","note":""}`), says(200, `{"data":[{"b64_json":"aGk="}]}`))
	e := testEngine(t)
	e.store.Update(func(c *Config) { c.PromptPage, c.IdeaNotes = "ONLY CIRCLES", "ANIMALS SMILE" })
	if _, err := e.Draw(context.Background(), Ask{Idea: "a cat", Style: "page", Detail: "detailed"}); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"ONLY CIRCLES", "ANIMALS SMILE", "Set ok to false", "never loosen the rules", promptDetailed} {
		if !strings.Contains(seen.String(), want) {
			t.Error("missing:", want)
		}
	}
}

func TestOnlyMattsUpdates(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(nil)
	was := signingKey
	signingKey = base64.StdEncoding.EncodeToString(pub)
	defer func() { signingKey = was }()
	b := build{Version: "9.0.0", SHA256: strings.Repeat("a", 64)}
	b.Signature = base64.StdEncoding.EncodeToString(ed25519.Sign(priv, signedText(b)))
	if !b.genuine() {
		t.Error("turned away a real one")
	}
	other, swapped := b, b
	other.Version, swapped.SHA256 = "9.0.1", strings.Repeat("b", 64)
	if other.genuine() || swapped.genuine() || (build{Version: "9.0.0"}).genuine() {
		t.Error("took a fake")
	}
	if raw, err := base64.StdEncoding.DecodeString(was); err != nil || len(raw) != 32 {
		t.Error("the built-in key is broken")
	}
	for _, c := range []struct {
		a, b string
		want bool
	}{{"1.1.0", "1.0.9", true}, {"1.10.0", "1.9.9", true}, {"1.0.0", "1.0.0", false}, {"0.9.0", "1.0.0", false}, {"2", "1.0.0", false}, {"x.y.z", "1.0.0", false}} {
		if newer(c.a, c.b) != c.want {
			t.Error(c)
		}
	}
}

func TestOldSettingsFileStillWorks(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "config.json"), []byte(`{"deviceId":"pc-1","printer":"Brother","pausePrint":false,"pauseDraw":false,"keepAwake":false,"model":"gpt-image-2.6-flare","quality":"high","monthlyCap":25,"names":["Robin"],"printerKey":"a","openaiKey":"b","openaiTail":"wxyz","keyTested":true,"printed":true}`), 0o600)
	s, err := openStore(dir)
	c := s.Get()
	if err != nil || c.Printer != "Brother" || c.Quality != "high" || c.MonthlyCap != 25 || c.KeepAwake || c.PrinterKey != "a" || c.OpenAIKey != "b" || c.PromptPage != promptPage || c.Rev != 0 || c.CheckModel == "" {
		t.Errorf("1.0.0's settings didn't carry over: %+v", c)
	}
}
