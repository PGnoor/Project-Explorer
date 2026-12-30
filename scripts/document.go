package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/binary"
	"encoding/csv"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

const (
	documentLimit     = 256 << 20
	textDocumentLimit = 4 << 20
	maxPreviewRows    = 200
	maxPreviewCols    = 64
	maxPreviewPages   = 60
)

var errPreviewSize = errors.New("preview size limit")

type documentBlock struct {
	Kind string
	Text string     `json:",omitempty"`
	Rows [][]string `json:",omitempty"`
}
type documentPage struct {
	Title  string
	Blocks []documentBlock
}
type archiveMember struct {
	Name   string
	Size   uint64
	Folder bool
}
type documentPreview struct {
	Pages   []documentPage  `json:",omitempty"`
	Entries []archiveMember `json:",omitempty"`
	Limited bool
}

func readLimited(reader io.Reader, limit int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(reader, limit+1))
	if int64(len(data)) > limit {
		return nil, errPreviewSize
	}
	return data, err
}

func documentData(file *os.File, name string) (documentPreview, error) {
	var out documentPreview
	info, err := file.Stat()
	if err != nil {
		return out, err
	}
	if info.Size() > documentLimit {
		return out, errPreviewSize
	}
	switch ext := extension(name); ext {
	case ".csv", ".tsv":
		out, err = readTable(file, ext == ".tsv")
	case ".ipynb":
		out, err = readNotebook(file)
	case ".zip", ".docx", ".xlsx", ".pptx":
		var contents *zip.Reader
		contents, err = zip.NewReader(file, info.Size())
		if err == nil || errors.Is(err, zip.ErrInsecurePath) {
			if len(contents.File) > 20000 {
				err = errPreviewSize
			} else if ext == ".zip" {
				out, err = zipContents(contents), nil
			} else {
				out, err = readOffice(contents, ext)
			}
		}
	case ".tar":
		out, err = tarContents(file)
	case ".tgz", ".gz":
		var stream *gzip.Reader
		stream, err = gzip.NewReader(file)
		if err == nil {
			defer stream.Close()
			out, err = tarContents(stream)
		}
	default:
		err = fs.ErrInvalid
	}
	return out, err
}

func readTable(reader io.Reader, tab bool) (documentPreview, error) {
	data, err := readLimited(reader, textDocumentLimit)
	if err != nil {
		return documentPreview{}, err
	}
	text, ok := decodePreviewText(data)
	if !ok {
		return documentPreview{}, fs.ErrInvalid
	}
	delimiter := ','
	if tab {
		delimiter = '\t'
	} else {
		best := 1
		for _, candidate := range []rune{',', ';', '\t'} {
			parser := csv.NewReader(strings.NewReader(text))
			parser.Comma = candidate
			columns, err := parser.Read()
			if err == nil && len(columns) > best {
				best = len(columns)
				delimiter = candidate
			}
		}
	}
	parser := csv.NewReader(strings.NewReader(text))
	parser.Comma = delimiter
	parser.FieldsPerRecord = -1
	rows := [][]string{}
	out := documentPreview{}
	for {
		row, err := parser.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			return documentPreview{}, err
		}
		if len(rows) >= maxPreviewRows {
			out.Limited = true
			break
		}
		if len(row) > maxPreviewCols {
			row = row[:maxPreviewCols]
			out.Limited = true
		}
		rows = append(rows, row)
	}
	out.Pages = []documentPage{{Blocks: []documentBlock{{Kind: "table", Rows: rows}}}}
	return out, nil
}

func archivePath(name string) bool {
	name = strings.TrimSuffix(name, "/")
	if name == "." || !fs.ValidPath(name) || strings.ContainsAny(name, "\\:") {
		return false
	}
	for _, part := range strings.Split(name, "/") {
		if !visible(part) {
			return false
		}
	}
	return true
}
func zipContents(zip *zip.Reader) documentPreview {
	out := documentPreview{}
	for _, f := range zip.File {
		if !archivePath(f.Name) || f.Mode()&os.ModeSymlink != 0 {
			continue
		}
		if len(out.Entries) == 1000 {
			out.Limited = true
			break
		}
		out.Entries = append(out.Entries, archiveMember{f.Name, f.UncompressedSize64, f.FileInfo().IsDir()})
	}
	return out
}
func tarContents(reader io.Reader) (documentPreview, error) {
	budget := &io.LimitedReader{R: reader, N: 32 << 20}
	archive := tar.NewReader(budget)
	out := documentPreview{}
	for {
		entry, err := archive.Next()
		if budget.N == 0 || len(out.Entries) == 1000 {
			out.Limited = true
			break
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return documentPreview{}, err
		}
		if !archivePath(entry.Name) || entry.Typeflag != tar.TypeReg && entry.Typeflag != tar.TypeDir {
			continue
		}
		out.Entries = append(out.Entries, archiveMember{entry.Name, uint64(entry.Size), entry.Typeflag == tar.TypeDir})
	}
	return out, nil
}

func notebookText(raw json.RawMessage) string {
	var text string
	if json.Unmarshal(raw, &text) == nil {
		return text
	}
	var lines []string
	if json.Unmarshal(raw, &lines) == nil {
		return strings.Join(lines, "")
	}
	return ""
}
func documentImage(data []byte) (documentBlock, bool) {
	mime := http.DetectContentType(data)
	if mime != "image/png" && mime != "image/jpeg" {
		return documentBlock{}, false
	}
	return documentBlock{
		Kind: "image",
		Text: "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data),
	}, true
}

func readNotebook(reader io.Reader) (documentPreview, error) {
	data, err := readLimited(reader, textDocumentLimit)
	if err != nil {
		return documentPreview{}, err
	}
	var document struct {
		NBFormat int
		Cells    []struct {
			CellType string `json:"cell_type"`
			Source   json.RawMessage
			Outputs  []struct {
				Text, Traceback json.RawMessage
				Data            map[string]json.RawMessage
			}
		}
	}
	if err := json.Unmarshal(bytes.TrimPrefix(data, []byte("\xef\xbb\xbf")), &document); err != nil || document.NBFormat != 4 {
		return documentPreview{}, fs.ErrInvalid
	}
	out := documentPreview{}
	page := documentPage{}
	for i, cell := range document.Cells {
		if i == 200 {
			out.Limited = true
			break
		}
		kind := cell.CellType
		if kind != "code" && kind != "markdown" {
			kind = "text"
		}
		page.Blocks = append(page.Blocks, documentBlock{Kind: kind, Text: notebookText(cell.Source)})
		for i, output := range cell.Outputs {
			if i == 20 {
				out.Limited = true
				break
			}
			value := notebookText(output.Text)
			if value == "" {
				value = notebookText(output.Data["text/plain"])
			}
			if value == "" {
				value = notebookText(output.Traceback)
			}
			if value != "" {
				page.Blocks = append(page.Blocks, documentBlock{Kind: "output", Text: value})
			}
			for _, mime := range []string{"image/png", "image/jpeg"} {
				source := notebookText(output.Data[mime])
				if len(source) > 512<<10 {
					out.Limited = true
					continue
				}
				data, err := base64.StdEncoding.DecodeString(source)
				if err == nil && http.DetectContentType(data) == mime {
					if image, ok := documentImage(data); ok {
						page.Blocks = append(page.Blocks, image)
					}
				}
			}
		}
	}
	out.Pages = []documentPage{page}
	return out, nil
}

func decodePreviewText(data []byte) (string, bool) {
	if len(data) >= 2 {
		var order binary.ByteOrder
		switch string(data[:2]) {
		case "\xff\xfe":
			order = binary.LittleEndian
		case "\xfe\xff":
			order = binary.BigEndian
		}
		if order != nil {
			data = data[2:]
			if len(data)%2 != 0 {
				return "", false
			}
			units := make([]uint16, len(data)/2)
			for i := range units {
				units[i] = order.Uint16(data[i*2:])
			}
			text := string(utf16.Decode(units))
			return text, !strings.ContainsRune(text, 0)
		}
	}
	data = bytes.TrimPrefix(data, []byte("\xef\xbb\xbf"))
	return string(data), utf8.Valid(data) && bytes.IndexByte(data, 0) < 0
}
