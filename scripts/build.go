// Build a standalone GitHub Pages artifact. Workspace is data, never a build input to execute.
package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

//go:embed pdfjs/pdfjs-6.5.438.zip
var pdfBundle []byte

type item struct {
	Name, Path, URL string
	Document        string `json:",omitempty"`
	Modified        time.Time
	Size            int64
	Folder          bool
}

func extension(name string) string { return strings.ToLower(path.Ext(name)) }

// Use the same filter when walking folders and indexing archive members.
func visible(name string) bool {
	s := strings.ToLower(name)
	if s == "" || !utf8.ValidString(s) || strings.HasPrefix(s, ".") || strings.ContainsAny(s, "\\/:") ||
		strings.Contains(s+".", ".env.") || strings.HasPrefix(s, "project-explorer-recovery-") ||
		strings.ContainsFunc(s, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) }) {
		return false
	}
	switch s {
	case "desktop.ini", "thumbs.db", "node_modules", "__pycache__", "credentials.json", "secrets", "secrets.json", "password.json", "id_rsa", "id_ed25519", "id_dsa", "id_ecdsa", "env":
		return false
	}
	switch extension(s) {
	case ".exe", ".dll", ".com", ".msi", ".scr", ".lnk", ".url", ".pfx", ".pem", ".p12", ".key", ".keystore", ".jks", ".envrc", ".ppk":
		return false
	}
	return true
}

const siteLimit int64 = 1_000_000_000

var errSiteLimit = errors.New("site exceeds 1 GB including ZIPs and previews")

// Builds are sequential. Charge actual bytes as they reach disk, including ZIP
// headers and the central directory written by zip.Writer.Close.
type outputBudget struct {
	remaining int64
}
type cappedWriter struct {
	file   *os.File
	budget *outputBudget
}

func (w cappedWriter) Write(data []byte) (int, error) {
	if int64(len(data)) > w.budget.remaining {
		return 0, errSiteLimit
	}
	n, err := w.file.Write(data)
	w.budget.remaining -= int64(n)
	return n, err
}

func (b *outputBudget) writeFile(filename string, r io.Reader) error {
	if err := os.MkdirAll(filepath.Dir(filename), 0755); err != nil {
		return err
	}
	f, err := os.OpenFile(filename, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
	if err != nil {
		return err
	}
	_, err = io.Copy(cappedWriter{f, b}, r)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	return closeErr
}
func (b *outputBudget) writeJSON(name string, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return b.writeFile(name, bytes.NewReader(data))
}

func (b *outputBudget) unpackPDF(out string) error {
	bundle, err := zip.NewReader(bytes.NewReader(pdfBundle), int64(len(pdfBundle)))
	if err != nil {
		return err
	}
	for _, part := range bundle.File {
		if part.FileInfo().IsDir() {
			continue
		}
		if !fs.ValidPath(part.Name) || !filepath.IsLocal(filepath.FromSlash(part.Name)) || !part.Mode().IsRegular() {
			return fmt.Errorf("invalid PDF asset %q", part.Name)
		}
		src, err := part.Open()
		if err != nil {
			return err
		}
		err = b.writeFile(filepath.Join(out, "pdfjs", part.Name), src)
		src.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

// Open each input through a bounded root. Refuse links, including a linked root.
func walk(root string, visit func(*os.Root, string, os.FileInfo) error) error {
	info, err := os.Lstat(root)
	if err != nil {
		return err
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return fmt.Errorf("expected a real directory: %s", root)
	}
	dir, err := os.OpenRoot(root)
	if err != nil {
		return err
	}
	defer dir.Close()
	return fs.WalkDir(dir.FS(), ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil || name == "." {
			return err
		}
		if !visible(d.Name()) {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		meta, err := d.Info()
		if err != nil {
			return err
		}
		if !meta.Mode().IsRegular() && !meta.IsDir() {
			return fmt.Errorf("unsupported file or link: %q", name)
		}
		return visit(dir, name, meta)
	})
}

// HTML, SVG and other active formats must never be directly executable on the site.
func publicSuffix(name string) string {
	ext := extension(name)
	switch ext {
	case ".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".bmp", ".ico", ".pdf", ".mp3", ".wav", ".wave", ".ogg", ".oga", ".opus", ".flac", ".m4a", ".aac", ".mp4", ".m4v", ".webm", ".ogv", ".mov", ".mkv":
		return ext
	}
	return ".bin"
}
func (b *outputBudget) copyItem(root *os.Root, out string, entry *item) error {
	if entry.Size > b.remaining {
		return errSiteLimit
	}
	src, err := root.Open(entry.Path)
	if err != nil {
		return err
	}
	defer src.Close()
	hash := sha256.New()
	if _, err = io.Copy(hash, src); err != nil {
		return err
	}
	if _, err = src.Seek(0, 0); err != nil {
		return err
	}
	// Include the path so even identical files can be downloaded independently.
	fmt.Fprint(hash, entry.Path)
	key := fmt.Sprintf("files/%x", hash.Sum(nil))
	entry.URL = key + publicSuffix(entry.Path)
	if err = b.writeFile(filepath.Join(out, entry.URL), src); err != nil {
		return err
	}
	switch extension(entry.Path) {
	case ".csv", ".tsv", ".ipynb", ".zip", ".tar", ".tgz", ".gz", ".docx", ".pptx", ".xlsx":
		if _, err = src.Seek(0, 0); err != nil {
			return err
		}
		data, err := documentData(src, entry.Path)
		if err != nil {
			fmt.Printf("No document preview for %q: %v\n", entry.Path, err)
			return nil // The unmodified file is still downloadable.
		}
		entry.Document = key + ".json"
		return b.writeJSON(filepath.Join(out, entry.Document), data)
	}
	return nil
}

func (b *outputBudget) archiveFolder(out string, folder *item, descendants []item, zipDepth int) error {
	// WalkDir puts descendants immediately after their parent. Archive only
	// already exported files, never walk the original folder a second time.
	prefix := folder.Path + "/"
	end := 0
	hash := sha256.New()
	fmt.Fprintln(hash, folder.Path)
	for _, child := range descendants {
		if !strings.HasPrefix(child.Path, prefix) {
			break
		}
		end++
		fmt.Fprintln(hash, child.Path, child.URL, child.Modified.UnixNano())
		if !child.Folder {
			folder.Size += child.Size
		}
	}
	if zipDepth > 0 && strings.Count(folder.Path, "/") >= zipDepth {
		return nil
	}
	folder.URL = fmt.Sprintf("files/%x.zip", hash.Sum(nil))
	file, err := os.OpenFile(filepath.Join(out, folder.URL), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
	if err != nil {
		return err
	}
	z := zip.NewWriter(cappedWriter{file, b})
	for _, child := range descendants[:end] {
		name := strings.TrimPrefix(child.Path, prefix)
		if child.Folder {
			name += "/"
		}
		header := &zip.FileHeader{Name: name, Modified: child.Modified, Method: zip.Deflate}
		var part io.Writer
		part, err = z.CreateHeader(header)
		if err != nil {
			break
		}
		if child.Folder {
			continue
		}
		var src *os.File
		src, err = os.Open(filepath.Join(out, child.URL))
		if err != nil {
			break
		}
		_, err = io.Copy(part, src)
		src.Close()
		if err != nil {
			break
		}
	}
	if e := z.Close(); err == nil {
		err = e
	}
	if e := file.Close(); err == nil {
		err = e
	}
	return err
}

func build(root, out string) error {
	return buildLimited(root, out, 0, siteLimit)
}

func buildLimited(root, out string, zipDepth int, limit int64) error {
	if zipDepth < 0 {
		return errors.New("zip-depth must be non-negative")
	}
	b := outputBudget{remaining: limit}
	// Only build into a fresh output directory. Never clean a user-supplied path.
	if err := os.Mkdir(out, 0755); err != nil {
		return err
	}
	if err := os.Mkdir(filepath.Join(out, "files"), 0755); err != nil {
		return err
	}
	err := walk(filepath.Join(root, "app"), func(dir *os.Root, name string, meta os.FileInfo) error {
		if meta.IsDir() {
			return nil
		}
		switch extension(name) {
		case ".css", ".js", ".html", ".svg", ".woff2":
		default:
			if name != "fonts/LICENSE" {
				return fmt.Errorf("unexpected app file %q", name)
			}
		}
		src, err := dir.Open(name)
		if err != nil {
			return err
		}
		defer src.Close()
		return b.writeFile(filepath.Join(out, name), src)
	})
	if err != nil {
		return err
	}
	if _, err = os.Stat(filepath.Join(out, "index.html")); err != nil {
		return err
	}
	if err = b.unpackPDF(out); err != nil {
		return err
	}
	list := []item{}
	err = walk(filepath.Join(root, "Workspace"), func(dir *os.Root, name string, meta os.FileInfo) error {
		entry := item{Path: name, Name: path.Base(name), Folder: meta.IsDir(), Modified: meta.ModTime().UTC()}
		if !entry.Folder {
			entry.Size = meta.Size()
			if err := b.copyItem(dir, out, &entry); err != nil {
				return err
			}
		}
		list = append(list, entry)
		return nil
	})
	if err != nil {
		return err
	}
	for i := len(list) - 1; i >= 0; i-- {
		if list[i].Folder {
			if err := b.archiveFolder(out, &list[i], list[i+1:], zipDepth); err != nil {
				return err
			}
		}
	}
	return b.writeJSON(filepath.Join(out, "workspace.json"), list)
}
