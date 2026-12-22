//go:build !windows

package main

// A stand-in for Windows, so the whole program can be run and tested on the Mac: pretend printers, pages
// saved as files, keys kept unencrypted in a throwaway folder. Never shipped.

import (
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"
)

const devMode = true

var fakeAutostart atomic.Bool
var removeApp func()
var quitCh = make(chan struct{}, 1)

func init() {
	if v := os.Getenv("PC_CLOUD"); v != "" {
		cloudURL = v
	}
	if v := os.Getenv("PC_OPENAI"); v != "" {
		openaiURL = v
	}
	if d, err := time.ParseDuration(os.Getenv("PC_PATIENCE")); err == nil {
		updatePatience = d
	}
	fakeAutostart.Store(true)
}

func dataDir() string {
	if v := os.Getenv("PC_DIR"); v != "" {
		return v
	}
	return filepath.Join(os.TempDir(), "print-center-dev")
}
func installFirst() bool                 { return true }
func programFile() (string, error)       { return os.Executable() }
func letGo()                             {}
func onlyOne(bool) bool                  { return true }
func askUninstall()                      {}
func uninstall() error                   { return errors.New("Only on Windows.") }
func fatal(msg string)                   { fmt.Fprintln(os.Stderr, msg) }
func notify(title, text string)          { fmt.Println("notice:", title, "-", text) }
func setKeepAwake(bool)                  {}
func getAutostart() bool                 { return fakeAutostart.Load() }
func setAutostart(on bool) error         { fakeAutostart.Store(on); return nil }
func openWindow(url string)              { fmt.Println("open:", url) }
func protect(b []byte) ([]byte, error)   { return append([]byte("dev:"), b...), nil }
func unprotect(b []byte) ([]byte, error) { return b[4:], nil }
func quitApp()                           { quitCh <- struct{}{} }
func runApp(func())                      { <-quitCh }

func listPrinters() ([]Printer, error) {
	off := ""
	if _, err := os.Stat(filepath.Join(dataDir(), "printer-off")); err == nil {
		off = "The printer is off or not on the network."
	}
	return []Printer{{Name: "Brother HL-L3220CDW series", Driver: "Brother HL-L3220CDW series", Default: true, Problem: off},
		{Name: "Microsoft Print to PDF", Driver: "Microsoft Print To PDF"}}, nil
}

func printPage(printer, title string, p *Page) error {
	img := image.NewRGBA(image.Rect(0, 0, p.W, p.H))
	for y := 0; y < p.H; y++ {
		for x := 0; x < p.W; x++ {
			if p.Color {
				b := p.Bits[y*p.Stride+x*3:]
				img.SetRGBA(x, y, color.RGBA{b[2], b[1], b[0], 255})
			} else if p.Bits[y*p.Stride+x>>3]&(0x80>>(x&7)) == 0 {
				img.SetRGBA(x, y, color.RGBA{255, 255, 255, 255})
			} else {
				img.SetRGBA(x, y, color.RGBA{0, 0, 0, 255})
			}
		}
	}
	dir := filepath.Join(dataDir(), "printed")
	os.MkdirAll(dir, 0o700)
	f, err := os.Create(filepath.Join(dir, strings.Map(func(r rune) rune {
		if strings.ContainsRune(`/\:`, r) {
			return '-'
		}
		return r
	}, title)+".png"))
	if err != nil {
		return err
	}
	defer f.Close()
	return png.Encode(f, img)
}
