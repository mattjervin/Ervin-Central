// Print Center: the Windows program behind Ervin Central's Print Station. It prints the girls' pages,
// has ChatGPT make their drawings, and shows Matt an admin window. Nothing in it faces the kids.
package main

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"time"
)

func main() {
	if i := slices.Index(os.Args, "--check"); i > 0 { // an update proving it starts, before it's trusted
		if i+1 >= len(os.Args) || os.Args[i+1] != version {
			os.Exit(1)
		}
		return
	}
	afterUpdate := slices.Contains(os.Args[1:], "--after-update")
	background := slices.Contains(os.Args[1:], "--background") // how Windows starts it at sign-in
	if slices.Contains(os.Args[1:], "--uninstall") {
		askUninstall()
		return
	}
	if !installFirst() {
		return
	}
	alone := onlyOne(!background)
	for i := 0; i < 40 && !alone && afterUpdate; i++ { // the old version is just closing
		time.Sleep(250 * time.Millisecond)
		alone = onlyOne(false)
	}
	if !alone { // already running: that one opens its window instead
		return
	}
	dir := dataDir()
	os.MkdirAll(dir, 0o700)
	logs.path = filepath.Join(dir, "log.txt")
	store, err := openStore(dir)
	if err != nil {
		fatal("Print Center can't save its settings in " + dir + ".\n\n" + err.Error())
		return
	}
	setKeepAwake(store.Get().KeepAwake)

	ctx, stop := context.WithCancel(context.Background())
	engine := newEngine(store)
	srv, ln, err := newServer(engine, quitApp)
	if err != nil {
		fatal("Print Center couldn't start its window.\n\n" + err.Error())
		return
	}
	removeApp = func() {
		if err := srv.remove(ctx); err != nil {
			fatal(err.Error())
		}
	}
	var next *update
	engine.restart = func(u update) { next = &u; quitApp() }
	if afterUpdate {
		engine.alive = func() { tellReady(dir) }
	}
	window := &http.Server{Handler: srv, ReadHeaderTimeout: 10 * time.Second}
	go window.Serve(ln)
	go engine.Run(ctx)
	if !background {
		openWindow(srv.OpenURL())
	}
	runApp(func() { openWindow(srv.OpenURL()) }) // the icon by the clock; returns on Quit
	stop()
	window.Close()
	if next != nil {
		letGo()
		handOver(*next, store, srv.session)
		return
	}
	logf("Print Center closed.")
}
