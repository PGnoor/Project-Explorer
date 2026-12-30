package main

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func put(t *testing.T, name, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(name), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name, []byte(text), 0644); err != nil {
		t.Fatal(err)
	}
}
func read(t *testing.T, name string) string {
	t.Helper()
	data, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}
func fixture(t *testing.T) (string, string) {
	t.Helper()
	root := t.TempDir()
	put(t, filepath.Join(root, "app", "index.html"), "shell")
	put(t, filepath.Join(root, "app", ".env.js"), "not-for-web")
	put(t, filepath.Join(root, "Workspace", ".gitkeep"), "")
	return root, filepath.Join(root, "public")
}
func TestSnapshot(t *testing.T) {
	root, out := fixture(t)
	dir := filepath.Join(root, "Workspace", "تمرین #1%")
	put(t, filepath.Join(dir, "src", "demo.html"), "<p>demo</p>")
	put(t, filepath.Join(dir, "items.csv"), "name,value\nآزمون,42\n")
	for _, blocked := range []string{"src/.env.local", "src/.git/config", "src/password.json", "src/.local/test", "src/id_rsa", "src/Project-Explorer-Recovery-123.txt", "src/access.pem", "src/desktop.ini", "src/node_modules/abc/file.js", "src/.github/workflows/test.yml", "src/backup.env", "src/build.exe"} {
		put(t, filepath.Join(dir, blocked), "not-for-web")
	}
	if err := build(root, out); err != nil {
		t.Fatal(err)
	}
	if read(t, filepath.Join(out, "index.html")) != "shell" {
		t.Fatal("missing site")
	}
	var list []struct {
		Path, URL, Document, Name string
		Folder                    bool
		Size                      int64
	}
	manifest := read(t, filepath.Join(out, "workspace.json"))
	if err := json.Unmarshal([]byte(manifest), &list); err != nil || len(list) != 4 {
		t.Fatalf("bad listing: %v %s", err, manifest)
	}
	for _, entry := range list {
		if strings.ContainsAny(entry.URL, "#%\\") || !strings.HasPrefix(entry.URL, "files/") {
			t.Fatal(entry.URL)
		}
		filename := filepath.Join(out, entry.URL)
		switch entry.Name {
		case "demo.html":
			if !strings.HasSuffix(entry.URL, ".bin") || read(t, filename) != "<p>demo</p>" || entry.Size != 11 {
				t.Fatal(entry)
			}
		case "items.csv":
			if !strings.Contains(read(t, filepath.Join(out, entry.Document)), "آزمون") {
				t.Fatal(entry)
			}
		case "تمرین #1%", "src":
			if !entry.Folder {
				t.Fatal(entry)
			}
			z, err := zip.OpenReader(filename)
			if err != nil {
				t.Fatal(err)
			}
			defer z.Close()
			var paths []string
			for _, member := range z.File {
				if member.FileInfo().IsDir() {
					continue
				}
				paths = append(paths, member.Name)
				stream, err := member.Open()
				if err != nil {
					t.Fatal(err)
				}
				body, err := io.ReadAll(stream)
				stream.Close()
				if err != nil || strings.Contains(string(body), "not-for-web") {
					t.Fatal(member.Name, err)
				}
			}
			got := strings.Join(paths, ",")
			if entry.Name == "src" && got != "demo.html" || entry.Name != "src" && got != "items.csv,src/demo.html" {
				t.Fatal(got)
			}
		default:
			t.Fatal(entry)
		}
	}
	if err := filepath.WalkDir(out, func(name string, f os.DirEntry, err error) error {
		if err == nil && !f.IsDir() && read(t, name) == "not-for-web" {
			t.Fatal(name)
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if err := build(root, out); err == nil || read(t, filepath.Join(out, "index.html")) != "shell" {
		t.Fatal("reused output")
	}
}
func TestEmpty(t *testing.T) {
	root, out := fixture(t)
	if err := build(root, out); err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(read(t, filepath.Join(out, "workspace.json"))) != "[]" {
		t.Fatal("invalid empty list")
	}
}

func TestSiteLimits(t *testing.T) {
	root, out := fixture(t)
	put(t, filepath.Join(root, "Workspace", "course", "src", "test.js"), "hello")
	if err := buildLimited(root, out, 1, 1_000_000_000); err != nil {
		t.Fatal(err)
	}
	var list []item
	manifest := read(t, filepath.Join(out, "workspace.json"))
	if err := json.Unmarshal([]byte(manifest), &list); err != nil || len(list) != 3 {
		t.Fatal(err, manifest)
	}
	if list[0].URL == "" || list[1].URL != "" || list[1].Size != 5 || list[2].URL == "" {
		t.Fatal(list)
	}
	z, err := zip.OpenReader(filepath.Join(out, list[0].URL))
	if err != nil {
		t.Fatal(err)
	}
	defer z.Close()
	if len(z.File) != 2 || z.File[1].Name != "src/test.js" {
		t.Fatal("missing nested content")
	}
	size := func(dir string) int64 {
		var total int64
		err := filepath.WalkDir(dir, func(name string, d os.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return err
			}
			info, err := d.Info()
			if err != nil {
				return err
			}
			total += info.Size()
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
		return total
	}
	total := size(out)
	if err := buildLimited(root, filepath.Join(root, "exact"), 1, total); err != nil {
		t.Fatal(err)
	}
	for i, limit := range []int64{3, total - int64(len(manifest)) - 1, total - 1} {
		target := filepath.Join(root, []string{"shell", "zip", "manifest"}[i])
		if err := buildLimited(root, target, 1, limit); !errors.Is(err, errSiteLimit) {
			t.Fatalf("limit %d got %v", limit, err)
		}
		if size(target) > limit {
			t.Fatal("output exceeded budget")
		}
	}
	if err := buildLimited(root, filepath.Join(root, "bad"), -1, total); err == nil {
		t.Fatal("allowed negative archive depth")
	}
}
func TestNoLinks(t *testing.T) {
	root, out := fixture(t)
	target := filepath.Join(root, "private")
	put(t, filepath.Join(target, "only.txt"), "local only")
	link := filepath.Join(root, "Workspace", "link")
	if runtime.GOOS == "windows" {
		// Directory junctions work on Windows without Developer Mode.
		cmd := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "New-Item -ItemType Junction -Path $env:TEST_LINK -Target $env:TEST_TARGET -ErrorAction Stop")
		cmd.Env = append(os.Environ(), "TEST_TARGET="+target, "TEST_LINK="+link)
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("junction: %s (%v)", output, err)
		}
	} else if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
	if err := build(root, out); err == nil {
		t.Fatal("followed a link")
	}
}
func TestRejectUnsafePaths(t *testing.T) {
	for _, s := range []string{"..", "folder/private", "c:secret", "unsafe\\name", "x\u202ey", "credentials.json", ".local", "secret.key", "file.env.test"} {
		if visible(s) {
			t.Fatal(s)
		}
	}
}
