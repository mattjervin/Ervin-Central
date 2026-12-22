//go:build windows && amd64

package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

const (
	devMode   = false
	appName   = "Print Center"
	className = "ErvinPrintCenter"
	exeName   = "PrintCenter.exe"
	runKey    = `Software\Microsoft\Windows\CurrentVersion\Run`
	okKey     = `Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run`
	goneKey   = `Software\Microsoft\Windows\CurrentVersion\Uninstall\ErvinPrintCenter`
)

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	gdi32    = syscall.NewLazyDLL("gdi32.dll")
	shell32  = syscall.NewLazyDLL("shell32.dll")
	crypt32  = syscall.NewLazyDLL("crypt32.dll")
	advapi32 = syscall.NewLazyDLL("advapi32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")
	winspool = syscall.NewLazyDLL("winspool.drv")
)

func w(s string) *uint16 {
	p, err := syscall.UTF16PtrFromString(strings.ReplaceAll(s, "\x00", ""))
	if err != nil {
		p, _ = syscall.UTF16PtrFromString("")
	}
	return p
}

// Addresses for Windows are always written out as uintptr(unsafe.Pointer(x)) right in the call: only then
// does Go promise the memory stays put until Windows is done with it. Don't wrap that in a helper.

func fromW(p *uint16) string {
	if p == nil {
		return ""
	}
	n := 0
	for *(*uint16)(unsafe.Add(unsafe.Pointer(p), n*2)) != 0 {
		n++
	}
	return syscall.UTF16ToString(unsafe.Slice(p, n))
}

// ---- Folders, installing, removing ------------------------------------------------------------------

func localAppData() string {
	if v := os.Getenv("LOCALAPPDATA"); v != "" {
		return v
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "AppData", "Local")
}
func dataDir() string      { return filepath.Join(localAppData(), "ErvinPrintCenter") }
func installDir() string   { return filepath.Join(localAppData(), "Programs", "ErvinPrintCenter") }
func installedExe() string { return filepath.Join(installDir(), exeName) }

func messageBox(text string, flags uintptr) int {
	r, _, _ := user32.NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(w(text))), uintptr(unsafe.Pointer(w(appName))), flags|0x10000 /* bring to front */)
	return int(r)
}
func fatal(msg string) { messageBox(msg, 0x10) }

// installFirst copies a downloaded PrintCenter.exe to its home and starts it from there. It returns true
// when this copy is the one that should run.
func installFirst() bool {
	me, err := os.Executable()
	if err != nil || strings.EqualFold(filepath.Clean(me), installedExe()) {
		return true
	}
	_, statErr := os.Stat(installedExe())
	fresh := statErr != nil
	question := "Install Print Center on this PC?\n\nIt will start by itself whenever you sign in to Windows."
	if !fresh {
		question = "Update Print Center to version " + version + "?\n\nYour settings stay as they are."
	}
	if messageBox(question, 0x24) != 6 {
		return false
	}
	if hwnd := findApp(); hwnd != 0 {
		user32.NewProc("PostMessageW").Call(hwnd, msgQuit, 0, 0)
	}
	if err = os.MkdirAll(installDir(), 0o755); err == nil {
		for i := 0; i < 40; i++ { // the old copy needs a moment to close
			if err = copyFile(me, installedExe()); err == nil {
				break
			}
			time.Sleep(250 * time.Millisecond)
		}
	}
	if err != nil {
		fatal("Couldn't install Print Center.\n\n" + err.Error())
		return false
	}
	if err := makeShortcut(); err != nil {
		messageBox("Installed, but Windows wouldn't add it to the Start menu. It still has its icon by the clock.", 0x40)
	}
	if fresh {
		if err := setAutostart(true); err != nil {
			messageBox("Installed, but it couldn't be set to start by itself. Turn that on under Settings in Print Center.", 0x30)
		}
	}
	regSet(goneKey, "DisplayName", "Ervin Central Print Center")
	regSet(goneKey, "DisplayVersion", version)
	regSet(goneKey, "DisplayIcon", installedExe())
	regSet(goneKey, "Publisher", "Ervin Central")
	regSet(goneKey, "UninstallString", `"`+installedExe()+`" --uninstall`)
	if err := exec.Command(installedExe()).Start(); err != nil {
		fatal("Installed, but it wouldn't start.\n\n" + err.Error())
	}
	return false
}

func copyFile(from, to string) error {
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(to + ".new")
	if err != nil {
		return err
	}
	if _, err = io.Copy(out, in); err == nil {
		err = out.Sync()
	}
	if e := out.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	return os.Rename(to+".new", to)
}

func hidden(name string, args ...string) *exec.Cmd {
	c := exec.Command(name, args...)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	return c
}

func shortcutPath() string {
	return filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu", "Programs", "Ervin Central Print Center.lnk")
}

func makeShortcut() error {
	c := hidden("powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
		"$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:PC_LINK); $s.TargetPath=$env:PC_EXE; $s.Description='Printing and drawings for Ervin Central'; $s.Save()")
	c.Env = append(os.Environ(), "PC_LINK="+shortcutPath(), "PC_EXE="+installedExe())
	return c.Run()
}

func askUninstall() {
	if messageBox("Remove Print Center from this PC?\n\nIts settings and saved keys go too, and Print Station stops printing and drawing.", 0x34) != 6 {
		return
	}
	if hwnd := findApp(); hwnd != 0 {
		user32.NewProc("PostMessageW").Call(hwnd, msgRemove, 0, 0)
		return // the running copy knows the key, so it can sign off properly
	}
	if err := uninstall(); err != nil {
		fatal(err.Error())
	}
}

// uninstall removes everything Print Center put on this PC. The program can't delete itself while it runs,
// so a hidden command does the folders a few seconds after it closes.
func uninstall() error {
	setAutostart(false)
	os.Remove(shortcutPath())
	advapi32.NewProc("RegDeleteTreeW").Call(uintptr(syscall.HKEY_CURRENT_USER), uintptr(unsafe.Pointer(w(goneKey))))
	c := hidden("powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
		"Start-Sleep 5; Remove-Item -LiteralPath $env:PC_A,$env:PC_B -Recurse -Force -ErrorAction SilentlyContinue")
	c.Env = append(os.Environ(), "PC_A="+installDir(), "PC_B="+dataDir())
	c.Dir = os.TempDir()
	return c.Start()
}

// ---- Registry: start at sign-in -----------------------------------------------------------------------

func regSet(key, name, value string) error {
	var h syscall.Handle
	if r, _, _ := advapi32.NewProc("RegCreateKeyExW").Call(uintptr(syscall.HKEY_CURRENT_USER), uintptr(unsafe.Pointer(w(key))), 0, 0, 0, 0x2 /* set value */, 0, uintptr(unsafe.Pointer(&h)), 0); r != 0 {
		return syscall.Errno(r)
	}
	defer syscall.RegCloseKey(h)
	v, err := syscall.UTF16FromString(value)
	if err != nil {
		return err
	}
	if r, _, _ := advapi32.NewProc("RegSetValueExW").Call(uintptr(h), uintptr(unsafe.Pointer(w(name))), 0, 1 /* text */, uintptr(unsafe.Pointer(&v[0])), uintptr(len(v)*2)); r != 0 {
		return syscall.Errno(r)
	}
	return nil
}

func regDelete(key, name string) {
	var h syscall.Handle
	if syscall.RegOpenKeyEx(syscall.HKEY_CURRENT_USER, w(key), 0, 0x2, &h) != nil {
		return
	}
	defer syscall.RegCloseKey(h)
	advapi32.NewProc("RegDeleteValueW").Call(uintptr(h), uintptr(unsafe.Pointer(w(name))))
}

func regGet(key, name string) ([]byte, bool) {
	var h syscall.Handle
	if syscall.RegOpenKeyEx(syscall.HKEY_CURRENT_USER, w(key), 0, syscall.KEY_READ, &h) != nil {
		return nil, false
	}
	defer syscall.RegCloseKey(h)
	buf := make([]byte, 2048)
	n := uint32(len(buf))
	if syscall.RegQueryValueEx(h, w(name), nil, nil, &buf[0], &n) != nil {
		return nil, false
	}
	return buf[:n], true
}

func setAutostart(on bool) error {
	regDelete(okKey, className) // clears an "off" switch flipped in Task Manager or Settings
	if !on {
		regDelete(runKey, className)
		return nil
	}
	return regSet(runKey, className, `"`+installedExe()+`" --background`)
}

func getAutostart() bool {
	if _, ok := regGet(runKey, className); !ok {
		return false
	}
	// Windows' own Startup apps switch: an odd first byte means the person turned it off there.
	v, ok := regGet(okKey, className)
	return !ok || len(v) == 0 || v[0]&1 == 0
}

func setKeepAwake(on bool) {
	keepAwake <- on
}

var keepAwake = make(chan bool, 4)

func init() {
	// Windows ties the request to the thread that made it, so one thread holds it for good.
	go func() {
		runtime.LockOSThread()
		for on := range keepAwake {
			flags := uintptr(0x80000000) // from now on...
			if on {
				flags |= 0x1 // ...don't sleep. The screen may still turn off.
			}
			kernel32.NewProc("SetThreadExecutionState").Call(flags)
		}
	}()
}

// ---- Keys, encrypted for this Windows user ------------------------------------------------------------

type dataBlob struct {
	n uint32
	p *byte
}

func dpapi(proc string, in []byte) ([]byte, error) {
	if len(in) == 0 {
		return nil, errors.New("nothing to encrypt")
	}
	src, out := dataBlob{uint32(len(in)), &in[0]}, dataBlob{}
	r, _, err := crypt32.NewProc(proc).Call(uintptr(unsafe.Pointer(&src)), 0, 0, 0, 0, 0x1 /* never show a prompt */, uintptr(unsafe.Pointer(&out)))
	if r == 0 {
		return nil, err
	}
	defer syscall.LocalFree(syscall.Handle(unsafe.Pointer(out.p)))
	return append([]byte(nil), unsafe.Slice(out.p, out.n)...), nil
}
func protect(b []byte) ([]byte, error)   { return dpapi("CryptProtectData", b) }
func unprotect(b []byte) ([]byte, error) { return dpapi("CryptUnprotectData", b) }

// ---- Printers --------------------------------------------------------------------------------------------

type printerInfo2 struct {
	server, name, share, port, driver, comment, location *uint16
	devMode                                              uintptr
	sepFile, processor, datatype, params                 *uint16
	security                                             uintptr
	attributes, priority, defPriority                    uint32
	start, until, status, jobs, ppm                      uint32
}

var _ [136]byte = [unsafe.Sizeof(printerInfo2{})]byte{}

func listPrinters() ([]Printer, error) {
	enum := winspool.NewProc("EnumPrintersW")
	var need, count uint32
	const mine = 0x2 | 0x4 // on this PC, and network printers it's connected to
	enum.Call(mine, 0, 2, 0, 0, uintptr(unsafe.Pointer(&need)), uintptr(unsafe.Pointer(&count)))
	if need == 0 {
		return []Printer{}, nil
	}
	buf := make([]uint64, need/8+64) // uint64 so the pointers inside line up
	r, _, err := enum.Call(mine, 0, 2, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)*8), uintptr(unsafe.Pointer(&need)), uintptr(unsafe.Pointer(&count)))
	if r == 0 {
		return nil, err
	}
	def := defaultPrinter()
	list := []Printer{}
	for _, p := range unsafe.Slice((*printerInfo2)(unsafe.Pointer(&buf[0])), count) {
		name := fromW(p.name)
		list = append(list, Printer{Name: name, Driver: fromW(p.driver), Default: name == def, Problem: printerTrouble(p.status, p.attributes)})
	}
	runtime.KeepAlive(buf)
	return list, nil
}

func defaultPrinter() string {
	buf := make([]uint16, 512)
	n := uint32(len(buf))
	if r, _, _ := winspool.NewProc("GetDefaultPrinterW").Call(uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&n))); r == 0 {
		return ""
	}
	return syscall.UTF16ToString(buf)
}

func printerTrouble(status, attributes uint32) string {
	switch {
	case attributes&0x400 != 0, status&0x80 != 0:
		return "The printer is off or not on the network."
	case status&0x8 != 0:
		return "Paper is jammed."
	case status&0x10 != 0:
		return "The printer is out of paper."
	case status&0x40000 != 0:
		return "The printer is out of toner."
	case status&0x400000 != 0:
		return "A printer door is open."
	case status&0x1 != 0:
		return "The printer is paused in Windows."
	case status&(0x2|0x100000) != 0:
		return "The printer needs a look."
	}
	return ""
}

// Byte offsets in Windows' DEVMODEW, the printer's settings sheet.
const (
	dmFields, dmOrientation, dmPaper, dmCopies, dmColor, dmDuplex = 72, 76, 78, 86, 92, 94
)

// pageSettings asks the driver for its settings with ours on top: letter, upright, one copy, black, one side.
func pageSettings(printer string, inColor bool) ([]uint64, error) {
	ink := int16(1) // black toner only
	if inColor {
		ink = 2
	}
	name := w(printer)
	var h uintptr
	if r, _, err := winspool.NewProc("OpenPrinterW").Call(uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(&h)), 0); r == 0 {
		return nil, fmt.Errorf("Windows can't open the printer: %v", err)
	}
	defer winspool.NewProc("ClosePrinter").Call(h)
	props := winspool.NewProc("DocumentPropertiesW")
	size, _, _ := props.Call(0, h, uintptr(unsafe.Pointer(name)), 0, 0, 0)
	if int32(size) <= 0 {
		return nil, errors.New("the printer didn't give Windows its settings")
	}
	dm := make([]uint64, int32(size)/8+1)
	if r, _, _ := props.Call(0, h, uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(&dm[0])), 0, 2); int32(r) < 0 {
		return nil, errors.New("the printer didn't give Windows its settings")
	}
	b := unsafe.Pointer(&dm[0])
	*(*uint32)(unsafe.Add(b, dmFields)) |= 0x1 | 0x2 | 0x100 | 0x800 | 0x1000
	for off, v := range map[int]int16{dmOrientation: 1, dmPaper: 1, dmCopies: 1, dmColor: ink, dmDuplex: 1} {
		*(*int16)(unsafe.Add(b, off)) = v
	}
	if r, _, _ := props.Call(0, h, uintptr(unsafe.Pointer(name)), uintptr(unsafe.Pointer(&dm[0])), uintptr(unsafe.Pointer(&dm[0])), 2|8); int32(r) < 0 {
		return nil, errors.New("the printer didn't take the page settings")
	}
	return dm, nil
}

type docInfo struct {
	size                   int32
	name, output, datatype *uint16
	kind                   uint32
}
type bitmapInfo struct {
	size                 uint32
	width, height        int32
	planes, bits         uint16
	compression, imgSize uint32
	xppm, yppm           int32
	used, important      uint32
	colors               [2]uint32
}

var _ [40]byte = [unsafe.Sizeof(docInfo{})]byte{}
var _ [48]byte = [unsafe.Sizeof(bitmapInfo{})]byte{}

func printPage(printer, title string, p *Page) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	dm, err := pageSettings(printer, p.Color)
	if err != nil {
		return err
	}
	dc, _, err := gdi32.NewProc("CreateDCW").Call(uintptr(unsafe.Pointer(w("WINSPOOL"))), uintptr(unsafe.Pointer(w(printer))), 0, uintptr(unsafe.Pointer(&dm[0])))
	runtime.KeepAlive(dm)
	if dc == 0 {
		return fmt.Errorf("Windows couldn't start the printer: %v", err)
	}
	defer gdi32.NewProc("DeleteDC").Call(dc)
	caps := func(i uintptr) int32 { r, _, _ := gdi32.NewProc("GetDeviceCaps").Call(dc, i); return int32(r) }
	// The picture is the whole sheet with its own margins, so line it up with the paper's edge, not the
	// edge of what the printer can reach.
	fullW, fullH, offX, offY := caps(110), caps(111), caps(112), caps(113)
	if fullW <= 0 || fullH <= 0 {
		return errors.New("the printer didn't say how big its paper is")
	}
	doc := docInfo{name: w(title)}
	doc.size = int32(unsafe.Sizeof(doc))
	if r, _, err := gdi32.NewProc("StartDocW").Call(dc, uintptr(unsafe.Pointer(&doc))); int32(r) <= 0 {
		return fmt.Errorf("Windows didn't take the page: %v", err)
	}
	abort := func(what string) error {
		gdi32.NewProc("AbortDoc").Call(dc)
		return errors.New(what)
	}
	if r, _, _ := gdi32.NewProc("StartPage").Call(dc); int32(r) <= 0 {
		return abort("the page wouldn't start")
	}
	gdi32.NewProc("SetStretchBltMode").Call(dc, 3) // sharp dots, no blending
	bi := bitmapInfo{size: 40, width: int32(p.W), height: -int32(p.H), planes: 1, bits: 1, used: 2, colors: [2]uint32{0xFFFFFF, 0}}
	if p.Color {
		bi.bits, bi.used = 24, 0
	}
	r, _, _ := gdi32.NewProc("StretchDIBits").Call(dc,
		uintptr(-offX), uintptr(-offY), uintptr(fullW), uintptr(fullH),
		0, 0, uintptr(p.W), uintptr(p.H), uintptr(unsafe.Pointer(&p.Bits[0])), uintptr(unsafe.Pointer(&bi)), 0, 0x00CC0020)
	runtime.KeepAlive(p)
	if int32(r) <= 0 {
		return abort("the picture didn't reach the printer")
	}
	if r, _, _ := gdi32.NewProc("EndPage").Call(dc); int32(r) <= 0 {
		return abort("the page didn't finish")
	}
	if r, _, _ := gdi32.NewProc("EndDoc").Call(dc); int32(r) <= 0 {
		return errors.New("the page didn't finish")
	}
	return nil
}

// ---- The admin window: Edge without the browser around it ---------------------------------------------

func openWindow(url string) {
	for _, base := range []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles"), localAppData()} {
		edge := filepath.Join(base, "Microsoft", "Edge", "Application", "msedge.exe")
		if _, err := os.Stat(edge); base == "" || err != nil {
			continue
		}
		c := exec.Command(edge, "--app="+url, "--user-data-dir="+filepath.Join(dataDir(), "window"), "--no-first-run", "--no-default-browser-check", "--window-size=1200,880")
		if c.Start() == nil {
			go c.Wait()
			return
		}
	}
	shell32.NewProc("ShellExecuteW").Call(0, uintptr(unsafe.Pointer(w("open"))), uintptr(unsafe.Pointer(w(url))), 0, 0, 1)
}

// ---- One copy, and the icon by the clock ----------------------------------------------------------------

const (
	msgTray   = 0x8000 + 1
	msgOpen   = 0x8000 + 2
	msgQuit   = 0x8000 + 3
	msgRemove = 0x8000 + 4
	msgNotice = 0x8000 + 5
)

type point struct{ x, y int32 }
type message struct {
	hwnd           uintptr
	id             uint32
	wparam, lparam uintptr
	time           uint32
	at             point
	private        uint32
}
type windowClass struct {
	size, style        uint32
	proc               uintptr
	clsExtra, wndExtra int32
	instance, icon     uintptr
	cursor, background uintptr
	menu, name         *uint16
	smallIcon          uintptr
}
type trayIcon struct {
	size             uint32
	hwnd             uintptr
	id, flags        uint32
	callback         uint32
	icon             uintptr
	tip              [128]uint16
	state, stateMask uint32
	info             [256]uint16
	version          uint32
	infoTitle        [64]uint16
	infoFlags        uint32
	guid             [16]byte
	balloonIcon      uintptr
}

var _ [48]byte = [unsafe.Sizeof(message{})]byte{}
var _ [80]byte = [unsafe.Sizeof(windowClass{})]byte{}
var _ [976]byte = [unsafe.Sizeof(trayIcon{})]byte{}

var (
	appWindow uintptr
	tray      trayIcon
	notices   = make(chan [2]string, 8)
	removeApp func()
)

func findApp() uintptr {
	h, _, _ := user32.NewProc("FindWindowW").Call(uintptr(unsafe.Pointer(w(className))), 0)
	return h
}

var claim syscall.Handle

// letGo lets another copy start while this one is still closing.
func letGo() { syscall.CloseHandle(claim) }

// programFile is the installed copy. A copy running from anywhere else doesn't update itself.
func programFile() (string, error) {
	me, err := os.Executable()
	if err == nil && !strings.EqualFold(filepath.Clean(me), installedExe()) {
		err = errors.New("this copy isn't the installed one")
	}
	return me, err
}

// onlyOne is false when Print Center is already running; that copy is asked to open its window.
func onlyOne(open bool) bool {
	h, _, err := kernel32.NewProc("CreateMutexW").Call(0, 0, uintptr(unsafe.Pointer(w(`Local\ErvinPrintCenter`))))
	if h != 0 && !errors.Is(err, syscall.ERROR_ALREADY_EXISTS) {
		claim = syscall.Handle(h)
		return true
	}
	if h != 0 {
		syscall.CloseHandle(syscall.Handle(h)) // or our own look would keep the claim alive
	}
	if open {
		for i := 0; i < 20; i++ {
			if hwnd := findApp(); hwnd != 0 {
				user32.NewProc("AllowSetForegroundWindow").Call(^uintptr(0))
				user32.NewProc("PostMessageW").Call(hwnd, msgOpen, 0, 0)
				break
			}
			time.Sleep(250 * time.Millisecond)
		}
	}
	return false
}

func quitApp() {
	if appWindow != 0 {
		user32.NewProc("PostMessageW").Call(appWindow, msgQuit, 0, 0)
	}
}

func notify(title, text string) {
	select {
	case notices <- [2]string{title, text}:
		if appWindow != 0 {
			user32.NewProc("PostMessageW").Call(appWindow, msgNotice, 0, 0)
		}
	default:
	}
}

func setText(dst []uint16, s string) {
	u, _ := syscall.UTF16FromString(s)
	clear(dst)
	copy(dst[:len(dst)-1], u)
}

func init() { runtime.LockOSThread() } // main's thread owns the window

func runApp(open func()) {
	module, _, _ := kernel32.NewProc("GetModuleHandleW").Call(0)
	load := func(size uintptr) uintptr {
		h, _, _ := user32.NewProc("LoadImageW").Call(module, 1, 1, size, size, 0)
		return h
	}
	shellNotify := shell32.NewProc("Shell_NotifyIconW")
	defProc := user32.NewProc("DefWindowProcW")
	setTimer, killTimer := user32.NewProc("SetTimer"), user32.NewProc("KillTimer")
	restarted, _, _ := user32.NewProc("RegisterWindowMessageW").Call(uintptr(unsafe.Pointer(w("TaskbarCreated"))))
	addIcon := func(hwnd uintptr) {
		tray.flags = 1 | 2 | 4
		// Right after sign-in the taskbar may not be there yet, so keep trying.
		if r, _, _ := shellNotify.Call(0, uintptr(unsafe.Pointer(&tray))); r == 0 {
			setTimer.Call(hwnd, 1, 3000, 0)
		} else {
			killTimer.Call(hwnd, 1)
		}
	}
	proc := syscall.NewCallback(func(hwnd, id, wp, lp uintptr) uintptr {
		switch id {
		case restarted, 0x0113: // the taskbar came back, or our retry timer
			addIcon(hwnd)
		case msgOpen:
			go open()
		case msgNotice:
			for len(notices) > 0 {
				n := <-notices
				setText(tray.infoTitle[:], n[0])
				setText(tray.info[:], n[1])
				tray.flags, tray.infoFlags = 0x10, 2
				shellNotify.Call(1, uintptr(unsafe.Pointer(&tray)))
			}
		case msgTray:
			switch lp & 0xFFFF {
			case 0x0202, 0x0405: // click, or a click on a notice
				go open()
			case 0x0205:
				switch trayMenu(hwnd) {
				case 1:
					go open()
				case 2:
					user32.NewProc("PostMessageW").Call(hwnd, msgQuit, 0, 0)
				}
			}
		case msgRemove:
			go func() { removeApp() }()
		case msgQuit, 0x0010:
			user32.NewProc("DestroyWindow").Call(hwnd)
		case 0x0002:
			shellNotify.Call(2, uintptr(unsafe.Pointer(&tray)))
			user32.NewProc("PostQuitMessage").Call(0)
		default:
			r, _, _ := defProc.Call(hwnd, id, wp, lp)
			return r
		}
		return 0
	})
	wc := windowClass{proc: proc, instance: module, icon: load(32), smallIcon: load(16), name: w(className)}
	wc.size = uint32(unsafe.Sizeof(wc))
	user32.NewProc("RegisterClassExW").Call(uintptr(unsafe.Pointer(&wc)))
	hwnd, _, err := user32.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(w(className))), uintptr(unsafe.Pointer(w(appName))), 0, 0, 0, 0, 0, 0, 0, module, 0)
	if hwnd == 0 {
		logf("No icon by the clock: %v", err)
		select {} // keep printing anyway
	}
	appWindow = hwnd
	tray = trayIcon{hwnd: hwnd, id: 1, callback: msgTray, icon: load(16)}
	tray.size = uint32(unsafe.Sizeof(tray))
	setText(tray.tip[:], "Ervin Central Print Center")
	addIcon(hwnd)

	var m message
	get := user32.NewProc("GetMessageW")
	for {
		if r, _, _ := get.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0); int32(r) <= 0 {
			return
		}
		user32.NewProc("TranslateMessage").Call(uintptr(unsafe.Pointer(&m)))
		user32.NewProc("DispatchMessageW").Call(uintptr(unsafe.Pointer(&m)))
	}
}

func trayMenu(hwnd uintptr) int {
	menu, _, _ := user32.NewProc("CreatePopupMenu").Call()
	defer user32.NewProc("DestroyMenu").Call(menu)
	add := user32.NewProc("AppendMenuW")
	add.Call(menu, 0, 1, uintptr(unsafe.Pointer(w("Open Print Center"))))
	add.Call(menu, 0x800, 0, 0)
	add.Call(menu, 0, 2, uintptr(unsafe.Pointer(w("Quit (stops printing and drawings)"))))
	user32.NewProc("SetMenuDefaultItem").Call(menu, 1, 0)
	var at point
	user32.NewProc("GetCursorPos").Call(uintptr(unsafe.Pointer(&at)))
	user32.NewProc("SetForegroundWindow").Call(hwnd)
	r, _, _ := user32.NewProc("TrackPopupMenu").Call(menu, 0x100|0x2, uintptr(at.x), uintptr(at.y), 0, hwnd, 0)
	return int(r)
}
