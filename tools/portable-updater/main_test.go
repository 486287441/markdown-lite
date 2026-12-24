//go:build windows

package main

import (
	"archive/zip"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"testing"
)

func TestUpdate(t *testing.T) {
	for _, scenario := range []string{"success", "bad digest", "missing updater", "rollback", "invalid executable"} {
		t.Run(scenario, func(t *testing.T) {
			dir := t.TempDir()
			target := filepath.Join(dir, "旧 版本")
			must := func(err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
			}
			must(os.Mkdir(target, 0755))
			exe := filepath.Join(target, "markdown-lite.exe")
			must(os.WriteFile(exe, []byte("old"), 0644))
			for _, suffix := range []string{".markdown-lite-old", ".markdown-lite-new"} {
				must(os.WriteFile(exe+suffix, []byte("preserve"), 0644))
			}
			stable := filepath.Join(target, "stable")
			must(os.WriteFile(stable, []byte("same"), 0644))
			before, err := os.Stat(stable)
			must(err)
			entries := map[string]string{"markdown-lite.exe": "new", "added": "added", "stable": "same"}
			if scenario != "missing updater" {
				entries["updater.exe"] = "updater"
			}
			if scenario == "rollback" {
				must(os.Mkdir(filepath.Join(target, "z"), 0755))
				entries["z"] = "conflicting file"
			}
			zipPath := filepath.Join(dir, "update.zip")
			file, err := os.Create(zipPath)
			must(err)
			writer := zip.NewWriter(file)
			for name, body := range entries {
				w, err := writer.Create(name)
				must(err)
				_, err = w.Write([]byte(body))
				must(err)
			}
			must(writer.Close())
			must(file.Close())
			digest, err := fileSHA256(zipPath)
			must(err)
			if scenario == "bad digest" {
				digest = "invalid"
			}
			attempted := false
			launch := func(dir, name string) error {
				attempted = true
				data, e := os.ReadFile(filepath.Join(dir, name))
				must(e)
				if string(data) != "new" {
					t.Fatal("new files not ready")
				}
				if scenario == "invalid executable" {
					return launchApp(dir, name)
				}
				return nil
			}
			err = applyUpdate(options{zipPath: zipPath, targetDir: target, exeName: "markdown-lite.exe", sha256: digest}, launch)
			if attempted != (scenario == "success" || scenario == "invalid executable") {
				t.Fatal("unexpected launch attempt")
			}
			want := "old"
			if scenario == "success" {
				must(err)
				want = "new"
				if _, err := os.Stat(zipPath); !os.IsNotExist(err) {
					t.Fatal("zip left behind")
				}
			} else {
				if err == nil {
					t.Fatal("expected update failure")
				}
				if _, err := os.Stat(filepath.Join(target, "added")); !os.IsNotExist(err) {
					t.Fatal("new file left behind")
				}
			}
			data, err := os.ReadFile(exe)
			must(err)
			if string(data) != want {
				t.Fatalf("got %q, want %s", data, want)
			}
			for _, suffix := range []string{".markdown-lite-old", ".markdown-lite-new"} {
				saved, e := os.ReadFile(exe + suffix)
				must(e)
				if string(saved) != "preserve" {
					t.Fatal("previous backup overwritten")
				}
			}
			left, e := filepath.Glob(filepath.Join(target, ".markdown-lite-update-*"))
			must(e)
			if len(left) > 0 {
				t.Fatal("transaction files left behind")
			}
			after, err := os.Stat(stable)
			must(err)
			if !os.SameFile(before, after) {
				t.Fatal("unchanged file replaced")
			}
		})
	}
}

func TestWaitForExit(t *testing.T) {
	if processOpenError(syscall.Errno(87)) != nil {
		t.Fatal("missing PID should be safe")
	}
	if !errors.Is(processOpenError(syscall.ERROR_ACCESS_DENIED), syscall.ERROR_ACCESS_DENIED) {
		t.Fatal("access denied must stop installation")
	}
	if waitForProcessExit(os.Getpid(), 1) == nil {
		t.Fatal("live process must block installation")
	}
}

// Reuse this test executable as a tiny application that fails during startup.
func TestMain(m *testing.M) {
	if os.Getenv("MARKDOWN_LITE_TEST_EARLY_EXIT") == "1" {
		os.Exit(42)
	}
	os.Exit(m.Run())
}

func TestEarlyExitRestoresPreviousExecutable(t *testing.T) {
	src, dst := t.TempDir(), t.TempDir()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	const name = "markdown-lite.exe"
	if err = copyFile(exe, filepath.Join(src, name)); err != nil {
		t.Fatal(err)
	}
	dest := filepath.Join(dst, name)
	if err = os.WriteFile(dest, []byte("previous"), 0644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("MARKDOWN_LITE_TEST_EARLY_EXIT", "1")
	err = replaceFiles(src, dst, func() error { return launchApp(dst, name) })
	var exit *exec.ExitError
	if !errors.As(err, &exit) || exit.ExitCode() != 42 {
		t.Fatalf("unexpected launch result: %v", err)
	}
	if data, err := os.ReadFile(dest); err != nil || string(data) != "previous" {
		t.Fatal("failed to restore previous executable")
	}
}
