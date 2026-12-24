//go:build windows

// updater.exe replaces the files of a portable Markdown Lite installation and
// restarts the app. It is deliberately dependency-free (Go standard library
// only) so it ships as a tiny standalone executable next to markdown-lite.exe.
package main

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

const (
	waitTimeoutMs   = 90 * 1000
	detachedProcess = 0x00000008
	newProcessGroup = 0x00000200
	// SYNCHRONIZE is not exported by the syscall package on all Go versions.
	synchronize = 0x00100000
)

type options struct {
	pid       int
	zipPath   string
	targetDir string
	exeName   string
	version   string
	sha256    string
	relocated bool
}

var logPath = filepath.Join(os.TempDir(), "markdown-lite-updater.log")

func logf(format string, args ...any) {
	line := time.Now().Format("2006-01-02 15:04:05") + " " + fmt.Sprintf(format, args...) + "\r\n"
	if file, err := os.OpenFile(logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644); err == nil {
		_, _ = file.WriteString(line)
		_ = file.Close()
	}
}

func showError(message string) {
	user32 := syscall.NewLazyDLL("user32.dll")
	proc := user32.NewProc("MessageBoxW")
	caption, _ := syscall.UTF16PtrFromString("Markdown Lite Updater")
	text, _ := syscall.UTF16PtrFromString(message)
	// MB_OK | MB_ICONERROR | MB_SETFOREGROUND
	proc.Call(0, uintptr(unsafe.Pointer(text)), uintptr(unsafe.Pointer(caption)), 0x00000010|0x00010000)
}

func parseOptions() (options, error) {
	var opts options
	flag.IntVar(&opts.pid, "pid", 0, "PID of the running Markdown Lite process to wait for")
	flag.StringVar(&opts.zipPath, "zip", "", "Path to the downloaded portable update zip")
	flag.StringVar(&opts.targetDir, "target", "", "Installation directory to update")
	flag.StringVar(&opts.exeName, "exe", "markdown-lite.exe", "Main executable name inside the installation directory")
	flag.StringVar(&opts.version, "version", "", "Version being installed")
	flag.StringVar(&opts.sha256, "sha256", "", "Expected SHA-256 of the update zip (optional)")
	flag.BoolVar(&opts.relocated, "relocated", false, "Set on the temporary copy that performs the update")
	flag.Parse()
	if strings.TrimSpace(opts.zipPath) == "" {
		return opts, errors.New("missing -zip argument")
	}
	if strings.TrimSpace(opts.targetDir) == "" {
		return opts, errors.New("missing -target argument")
	}
	if strings.TrimSpace(opts.exeName) == "" {
		return opts, errors.New("missing -exe argument")
	}
	return opts, nil
}

func main() {
	opts, err := parseOptions()
	if err != nil {
		logf("invalid arguments: %v (args: %v)", err, os.Args)
		showError("Markdown Lite 更新失败 / Update failed:\n\n" + err.Error())
		os.Exit(1)
	}

	targetAbs, err := filepath.Abs(opts.targetDir)
	if err != nil {
		logf("invalid target directory %q: %v", opts.targetDir, err)
		showError("Markdown Lite 更新失败 / Update failed:\n\n" + err.Error())
		os.Exit(1)
	}
	opts.targetDir = targetAbs

	// A running executable cannot be replaced on Windows, and updater.exe
	// itself lives in the installation directory. Hand the work over to a copy
	// in the temp directory, then exit so the original file is unlocked.
	if !opts.relocated {
		if err := relocateAndStart(); err != nil {
			logf("failed to start updater copy: %v", err)
			showError("Markdown Lite 更新失败 / Update failed:\n\n" + err.Error())
			os.Exit(1)
		}
		return
	}

	logf("updater started: version=%s pid=%d target=%s zip=%s", opts.version, opts.pid, opts.targetDir, opts.zipPath)

	if err := waitForProcessExit(opts.pid, waitTimeoutMs); err != nil {
		logf("waiting for app exit failed: %v", err)
		showError("Markdown Lite 更新失败 / Update failed:\n\n" + err.Error())
		return
	}

	if err := applyUpdate(opts); err != nil {
		logf("update failed: %v", err)
		showError("Markdown Lite 更新失败 / Update failed:\n\n" + err.Error() + "\n\n将重新启动当前版本。\nThe current version will be restarted.")
		if launchErr := launchApp(opts.targetDir, opts.exeName); launchErr != nil {
			logf("restart after failed update failed: %v", launchErr)
		}
		return
	}

	logf("update applied successfully, restarting app")
	if err := launchApp(opts.targetDir, opts.exeName); err != nil {
		logf("restart failed: %v", err)
		showError("Markdown Lite 已更新，但无法自动重新启动。\nUpdate installed, but Markdown Lite could not be restarted:\n\n" + err.Error())
	}
}

// relocateAndStart copies this executable into the temp directory and starts
// the copy with the same arguments, so the original updater.exe is free to be
// replaced as part of the update.
func relocateAndStart() error {
	self, err := os.Executable()
	if err != nil {
		return err
	}
	tempRoot := filepath.Join(os.TempDir(), "markdown-lite-updater")
	if err := os.MkdirAll(tempRoot, 0o755); err != nil {
		return err
	}
	target := filepath.Join(tempRoot, "updater.exe")
	tmp := fmt.Sprintf("%s.%d.tmp", target, os.Getpid())
	if err := copyFile(self, tmp); err != nil {
		return err
	}
	if err := os.Rename(tmp, target); err != nil {
		_ = os.Remove(tmp)
		target = filepath.Join(tempRoot, fmt.Sprintf("updater-%d-%d.exe", os.Getpid(), time.Now().UnixNano()))
		if err := copyFile(self, target); err != nil {
			return err
		}
	}
	args := append([]string{}, os.Args[1:]...)
	args = append(args, "-relocated=true")
	return spawnDetached(target, args, tempRoot, true)
}

func spawnDetached(exe string, args []string, dir string, hidden bool) error {
	cmd := exec.Command(exe, args...)
	cmd.Dir = dir
	cmd.SysProcAttr = &syscall.SysProcAttr{
		CreationFlags: detachedProcess | newProcessGroup,
		HideWindow:    hidden,
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

func launchApp(targetDir, exeName string) error {
	exe := filepath.Join(targetDir, exeName)
	if _, err := os.Stat(exe); err != nil {
		return fmt.Errorf("executable not found after update: %w", err)
	}
	cmd := exec.Command(exe)
	cmd.Dir = targetDir
	cmd.SysProcAttr = &syscall.SysProcAttr{
		CreationFlags: newProcessGroup,
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	return cmd.Process.Release()
}

func waitForProcessExit(pid int, timeoutMs int) error {
	if pid <= 0 {
		return nil
	}
	handle, err := syscall.OpenProcess(synchronize, false, uint32(pid))
	if err != nil {
		// The process is already gone.
		return nil
	}
	defer syscall.CloseHandle(handle)
	event, err := syscall.WaitForSingleObject(handle, uint32(timeoutMs))
	if err != nil {
		return err
	}
	if event == syscall.WAIT_OBJECT_0 {
		return nil
	}
	if event == syscall.WAIT_TIMEOUT {
		return fmt.Errorf("timed out waiting for process %d to exit", pid)
	}
	return fmt.Errorf("unexpected wait result: %d", event)
}

func applyUpdate(opts options) error {
	zipAbs, err := filepath.Abs(opts.zipPath)
	if err != nil {
		return err
	}
	if _, err := os.Stat(zipAbs); err != nil {
		return fmt.Errorf("update package not found: %w", err)
	}
	if expected := strings.TrimSpace(opts.sha256); expected != "" {
		actual, err := fileSHA256(zipAbs)
		if err != nil {
			return fmt.Errorf("failed to verify update package: %w", err)
		}
		if !strings.EqualFold(actual, expected) {
			return fmt.Errorf("update package checksum mismatch: expected %s, got %s", expected, actual)
		}
		logf("checksum verified: %s", actual)
	}

	staging, err := os.MkdirTemp("", "markdown-lite-stage-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(staging)

	if err := extractZip(zipAbs, staging); err != nil {
		return fmt.Errorf("failed to extract update package: %w", err)
	}
	if info, err := os.Stat(filepath.Join(staging, opts.exeName)); err != nil || info.IsDir() {
		return fmt.Errorf("update package does not contain %s", opts.exeName)
	}

	if err := replaceFiles(staging, opts.targetDir); err != nil {
		return err
	}
	_ = os.Remove(zipAbs)
	return nil
}

func extractZip(zipPath, dest string) error {
	reader, err := zip.OpenReader(zipPath)
	if err != nil {
		return err
	}
	defer reader.Close()

	for _, file := range reader.File {
		name := strings.ReplaceAll(file.Name, "\\", "/")
		clean := path.Clean(name)
		if clean == "." || clean == "" {
			continue
		}
		if clean == ".." || strings.HasPrefix(clean, "../") || strings.HasPrefix(clean, "/") || strings.Contains(clean, ":") {
			return fmt.Errorf("unsafe path in archive: %s", file.Name)
		}
		target := filepath.Join(dest, filepath.FromSlash(clean))
		if rel, err := filepath.Rel(dest, target); err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) {
			return fmt.Errorf("unsafe path in archive: %s", file.Name)
		}
		if file.FileInfo().IsDir() {
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		if err := extractFile(file, target); err != nil {
			return fmt.Errorf("%s: %w", file.Name, err)
		}
	}
	return nil
}

func extractFile(file *zip.File, target string) error {
	rc, err := file.Open()
	if err != nil {
		return err
	}
	out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		_ = rc.Close()
		return err
	}
	_, copyErr := io.Copy(out, rc)
	readErr := rc.Close()
	writeErr := out.Close()
	if copyErr != nil {
		return copyErr
	}
	if readErr != nil {
		return readErr
	}
	return writeErr
}

type change struct {
	dest        string
	backup      string
	hadOriginal bool
}

// replaceFiles copies the extracted files over the installation directory.
// Unchanged files are skipped; replaced files are backed up first so a failure
// part-way through leaves the previous version usable.
func replaceFiles(staging, target string) error {
	var changes []change

	rollback := func() {
		for i := len(changes) - 1; i >= 0; i-- {
			item := changes[i]
			if item.hadOriginal {
				_ = os.Remove(item.dest)
				if err := withRetry(func() error { return os.Rename(item.backup, item.dest) }); err != nil {
					logf("rollback failed for %s: %v", item.dest, err)
				}
			} else {
				_ = os.Remove(item.dest)
			}
		}
	}

	err := filepath.WalkDir(staging, func(current string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		rel, err := filepath.Rel(staging, current)
		if err != nil {
			return err
		}
		if rel == "." {
			return nil
		}
		dest := filepath.Join(target, rel)
		if entry.IsDir() {
			return os.MkdirAll(dest, 0o755)
		}
		if filesEqual(current, dest) {
			return nil
		}
		if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
			return err
		}

		tmp := dest + ".markdown-lite-new"
		_ = os.Remove(tmp)
		if err := withRetry(func() error {
			_ = os.Remove(tmp)
			return copyFile(current, tmp)
		}); err != nil {
			_ = os.Remove(tmp)
			return fmt.Errorf("copy %s: %w", rel, err)
		}

		item := change{dest: dest}
		if _, err := os.Stat(dest); err == nil {
			backup := dest + ".markdown-lite-old"
			_ = os.Remove(backup)
			if err := withRetry(func() error { return os.Rename(dest, backup) }); err != nil {
				_ = os.Remove(tmp)
				return fmt.Errorf("backup %s: %w", rel, err)
			}
			item.backup = backup
			item.hadOriginal = true
		}
		if err := withRetry(func() error { return os.Rename(tmp, dest) }); err != nil {
			_ = os.Remove(tmp)
			if item.hadOriginal {
				_ = withRetry(func() error { return os.Rename(item.backup, dest) })
			}
			return fmt.Errorf("replace %s: %w", rel, err)
		}
		changes = append(changes, item)
		logf("updated %s", rel)
		return nil
	})
	if err != nil {
		rollback()
		return err
	}

	for _, item := range changes {
		if item.hadOriginal {
			_ = os.Remove(item.backup)
		}
	}
	return nil
}

func withRetry(action func() error) error {
	var err error
	delay := 100 * time.Millisecond
	for attempt := 0; attempt < 15; attempt++ {
		if err = action(); err == nil {
			return nil
		}
		if attempt == 14 {
			break
		}
		time.Sleep(delay)
		if delay < time.Second {
			delay += 100 * time.Millisecond
		}
	}
	return err
}

func filesEqual(a, b string) bool {
	infoA, err := os.Stat(a)
	if err != nil || infoA.IsDir() {
		return false
	}
	infoB, err := os.Stat(b)
	if err != nil || infoB.IsDir() {
		return false
	}
	if infoA.Size() != infoB.Size() {
		return false
	}
	hashA, err := fileSHA256(a)
	if err != nil {
		return false
	}
	hashB, err := fileSHA256(b)
	if err != nil {
		return false
	}
	return hashA == hashB
}

func fileSHA256(name string) (string, error) {
	file, err := os.Open(name)
	if err != nil {
		return "", err
	}
	defer file.Close()
	hash := sha256.New()
	if _, err := io.Copy(hash, file); err != nil {
		return "", err
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(out, in)
	syncErr := out.Sync()
	closeErr := out.Close()
	if copyErr != nil {
		return copyErr
	}
	if syncErr != nil {
		return syncErr
	}
	return closeErr
}
