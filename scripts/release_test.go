package main

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func TestPinnedActions(t *testing.T) {
	workflow := read(t, "../.github/workflows/pages.yml")
	pinned := regexp.MustCompile(`^actions/[a-z0-9-]+@[0-9a-f]{40}$`)
	steps := 0
	for _, line := range strings.Split(workflow, "\n") {
		if _, ref, ok := strings.Cut(line, "uses:"); ok {
			steps++
			name, _, _ := strings.Cut(ref, "#")
			if !pinned.MatchString(strings.TrimSpace(name)) {
				t.Errorf("unverified action reference %s", name)
			}
		}
	}
	if steps < 4 || !strings.Contains(workflow, "persist-credentials: false") || !strings.Contains(workflow, "permissions: {}") {
		t.Fatal("expected pinned actions with restricted permissions and no stored credentials")
	}
}

// The release must work with only the files in the exported repository.
// Never run project code placed under Workspace, even if it is a Go test.
func TestStandaloneSite(t *testing.T) {
	workflow := read(t, "../.github/workflows/pages.yml")
	for _, step := range []string{"go test ./scripts", "go run ./scripts", "path: dist", "actions/upload-pages-artifact@", "actions/deploy-pages@"} {
		if !strings.Contains(workflow, step) {
			t.Errorf("missing Pages step %q", step)
		}
	}
	if strings.Contains(workflow, "./...") || strings.Contains(workflow, "pull_request") {
		t.Error("workflow must not execute visitor contributions or arbitrary Workspace code")
	}
	if info, err := os.Stat("../Workspace"); err != nil || !info.IsDir() {
		t.Fatal("missing Workspace")
	}
	if !strings.Contains(read(t, "../README.md"), "GitHub Actions") {
		t.Error("missing publishing instructions")
	}
	root := t.TempDir()
	if err := os.CopyFS(filepath.Join(root, "app"), os.DirFS("../app")); err != nil {
		t.Fatal(err)
	}
	put(t, filepath.Join(root, "Workspace", "sample", "index.html"), "<p>demo</p>")
	out := filepath.Join(root, "dist")
	if err := build(root, out); err != nil {
		t.Fatal(err)
	}
	for _, file := range []string{"index.html", "frame.html", "app.js", "catalog.js", "pdfjs/pdf.min.mjs", "pdfjs/pdf.worker.min.mjs", "workspace.json"} {
		if info, err := os.Stat(filepath.Join(out, file)); err != nil || info.Size() == 0 {
			t.Errorf("missing asset %s", file)
		}
	}
	for _, file := range []string{"app", "Workspace", "scripts", "README.md", ".github"} {
		if _, err := os.Stat(filepath.Join(out, file)); !os.IsNotExist(err) {
			t.Errorf("unexpected build input in public output %s", file)
		}
	}
}
