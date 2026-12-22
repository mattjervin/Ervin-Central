package main

// Updating without anyone at the PC. A new version is taken only if it carries a signature made with the
// key in Matt's Mac keychain. Then: put it beside the running one, make sure it starts at all, finish any
// page or drawing, swap, and stay around until the new one is up. If it never does, the
// old one goes back and that version isn't tried again.

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// The public half of the signing key (keychain item "ervin-central-print-center-signing" on Matt's Mac).
var signingKey = "xVkrL8MizTrcYc+5P2Aju6TzvhZMpcTRyqMjAUig3yc="

type build struct {
	Version   string `json:"version"`
	SHA256    string `json:"sha256"`
	Signature string `json:"signature"`
	Chunks    int    `json:"chunks"`
}

type update struct {
	version, exe, fresh, old string
}

func signedText(b build) []byte { return []byte("print-center\n" + b.Version + "\n" + b.SHA256) }

func (b build) genuine() bool {
	key, err := base64.StdEncoding.DecodeString(signingKey)
	sig, err2 := base64.StdEncoding.DecodeString(b.Signature)
	return err == nil && err2 == nil && len(key) == ed25519.PublicKeySize && ed25519.Verify(key, signedText(b), sig)
}

// newer is strict: the same or an older version is never installed, whoever signed it.
func newer(a, than string) bool {
	x, y := strings.Split(a, "."), strings.Split(than, ".")
	if len(x) != 3 || len(y) != 3 {
		return false
	}
	for i := range x {
		m, err := strconv.Atoi(x[i])
		n, err2 := strconv.Atoi(y[i])
		if err != nil || err2 != nil {
			return false
		}
		if m != n {
			return m > n
		}
	}
	return false
}

var nextTry = map[string]time.Time{} // by version, so a fixed release never waits for a failed one

func (e *Engine) considerUpdate(ctx context.Context, key string, b build) {
	if e.restart == nil || !newer(b.Version, version) || b.Version == e.store.Get().BadBuild || time.Now().Before(nextTry[b.Version]) {
		return
	}
	nextTry[b.Version] = time.Now().Add(10 * time.Minute) // one that fails shouldn't download over and over
	u, err := e.fetchUpdate(ctx, key, b)
	if err != nil {
		logf("Update to %s didn't work, so this version stays: %v", b.Version, err)
		return
	}
	logf("Updating to version %s.", b.Version)
	e.mu.Lock()
	e.updating = true
	e.mu.Unlock()
	for start := time.Now(); time.Since(start) < 6*time.Minute; sleep(ctx, 300*time.Millisecond, nil) {
		e.mu.Lock()
		busy := e.drawing > 0 || e.printing != ""
		e.mu.Unlock()
		if !busy {
			break
		}
	}
	e.restart(u)
	sleep(ctx, time.Minute, nil) // main is closing us
	e.mu.Lock()
	e.updating = false // still here? Then carry on with this version.
	e.mu.Unlock()
}

func (e *Engine) fetchUpdate(ctx context.Context, key string, b build) (update, error) {
	if !b.genuine() {
		return update{}, errors.New("its signature isn't Matt's")
	}
	exe, err := programFile()
	if err != nil {
		return update{}, err
	}
	if b.Chunks < 1 || b.Chunks > 100 {
		return update{}, errors.New("it came in an odd number of pieces")
	}
	var all []byte
	for n := range b.Chunks {
		var piece string
		if err := rpc(ctx, "ec_printer_chunk", map[string]any{"p_printer": key, "p_version": b.Version, "p_n": n}, &piece); err != nil {
			return update{}, err
		}
		raw, err := base64.StdEncoding.DecodeString(piece)
		if err != nil || len(raw) == 0 {
			return update{}, errors.New("a piece was missing")
		}
		all = append(all, raw...)
	}
	if sum := sha256.Sum256(all); hex.EncodeToString(sum[:]) != b.SHA256 {
		return update{}, errors.New("it got damaged on the way")
	}
	ext := filepath.Ext(exe)
	base := strings.TrimSuffix(exe, ext)
	u := update{version: b.Version, exe: exe, fresh: base + ".new" + ext, old: base + ".old" + ext}
	os.Remove(u.fresh)
	if err := os.WriteFile(u.fresh, all, 0o755); err != nil {
		return u, err
	}
	// Does it start on this PC, and is it what it says it is?
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if err := exec.CommandContext(ctx, u.fresh, "--check", b.Version).Run(); err != nil {
		os.Remove(u.fresh)
		return u, fmt.Errorf("it wouldn't start: %v", err)
	}
	return u, nil
}

// handOver runs after this version has let go of everything. It returns only once the new version is up, or
// this one has been put back.
func handOver(u update, store *Store, session string) {
	ready := filepath.Join(store.dir, "update-ok")
	os.Remove(ready)
	os.Remove(u.old)
	if err := os.Rename(u.exe, u.old); err != nil {
		logf("Couldn't swap in the update: %v", err)
		start(u.exe, session)
		return
	}
	err := os.Rename(u.fresh, u.exe)
	var running *exec.Cmd
	if err == nil {
		running, err = start(u.exe, session)
	}
	if err == nil {
		gone := make(chan error, 1)
		go func() { gone <- running.Wait() }()
		for start := time.Now(); time.Since(start) < updatePatience && err == nil; {
			if v, _ := os.ReadFile(ready); string(v) == u.version {
				os.Remove(ready)
				return
			}
			select {
			case <-gone:
				err = errors.New("it closed by itself")
			case <-time.After(250 * time.Millisecond):
			}
		}
		if err == nil {
			err = errors.New("it never got going")
			running.Process.Kill()
			<-gone
		}
	}
	logf("Version %s didn't work (%v). Going back to %s.", u.version, err, version)
	store.reload()
	store.Update(func(c *Config) { c.BadBuild = u.version })
	os.Remove(u.fresh)
	if e := os.Rename(u.exe, u.fresh); e != nil && !errors.Is(e, os.ErrNotExist) {
		logf("Couldn't move it out of the way: %v", e)
	}
	if e := os.Rename(u.old, u.exe); e != nil {
		logf("Couldn't put the old version back: %v", e)
	}
	start(u.exe, session)
}

var updatePatience = 2 * time.Minute

func start(exe, session string) (*exec.Cmd, error) {
	c := exec.Command(exe, "--background", "--after-update")
	c.Env = append(os.Environ(), "PC_SESSION="+session)
	return c, c.Start()
}

// tellReady lets the version that installed us close for good.
func tellReady(dir string) {
	os.WriteFile(filepath.Join(dir, "update-ok"), []byte(version), 0o600)
}
