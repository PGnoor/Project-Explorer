package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestDocumentPreview(t *testing.T) {
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	put := func(name, value string) {
		if err := root.WriteFile(name, []byte(value), 0600); err != nil {
			t.Fatal(err)
		}
	}
	pack := func(name string, parts map[string]string) {
		var buf bytes.Buffer
		writer := zip.NewWriter(&buf)
		for p, s := range parts {
			f, e := writer.Create(p)
			if e != nil {
				t.Fatal(e)
			}
			if _, e = f.Write([]byte(s)); e != nil {
				t.Fatal(e)
			}
		}
		if err := writer.Close(); err != nil {
			t.Fatal(err)
		}
		put(name, buf.String())
	}
	put("data.csv", "name;score\n\"نام; دوم\";14\n")
	put("test.ipynb", notebookFixture)
	put(".private.csv", "private")
	put("invalid.docx", "not a document")
	pack("test.docx", map[string]string{
		"word/document.xml": wordFixture,
	})
	pack("test.xlsx", map[string]string{
		"xl/workbook.xml":            workbookFixture,
		"xl/_rels/workbook.xml.rels": relationsFixture,
		"xl/sharedStrings.xml":       "<sst><si><r><t>Shared </t></r><r><t>string</t></r></si></sst>",
		"xl/worksheets/report.xml":   worksheetFixture,
	})
	pack("test.pptx", map[string]string{
		"ppt/presentation.xml":            slidesFixture,
		"ppt/_rels/presentation.xml.rels": slideRelationsFixture,
		"ppt/slides/slide2.xml":           "<sld><p><r><t>First slide</t></r></p></sld>",
		"ppt/slides/slide1.xml":           "<sld><p><r><t>Second slide</t></r></p></sld>",
	})
	pack("test.zip", map[string]string{"folder/readme.txt": "text", "folder/.env": "hide", "../outside": "hide"})
	var tarData bytes.Buffer
	writer := tar.NewWriter(&tarData)
	if err := writer.WriteHeader(&tar.Header{Name: "guide.txt", Mode: 0600, Size: 4}); err != nil {
		t.Fatal(err)
	}
	if _, err := writer.Write([]byte("text")); err != nil {
		t.Fatal(err)
	}
	if err := writer.WriteHeader(&tar.Header{Name: "outside", Typeflag: tar.TypeSymlink, Linkname: "../outside"}); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	put("test.tar", tarData.String())
	var compressed bytes.Buffer
	gz := gzip.NewWriter(&compressed)
	if _, err := gz.Write(tarData.Bytes()); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	put("test.tar.gz", compressed.String())
	get := func(name string, want int) string {
		if !archivePath(name) {
			if want != 400 {
				t.Fatalf("invalid path %s", name)
			}
			return ""
		}
		file, err := root.Open(name)
		if err != nil {
			t.Fatal(err)
		}
		defer file.Close()
		data, err := documentData(file, name)
		if (err == nil) != (want == 200) {
			t.Fatalf("%s: %v, want %d", name, err, want)
		}
		encoded, err := json.Marshal(data)
		if err != nil {
			t.Fatal(err)
		}
		return string(encoded)
	}
	for name, want := range map[string]string{"data.csv": "نام; دوم", "test.docx": "Word title", "test.xlsx": "Shared string\",\"\",\"11", "test.pptx": "First slide", "test.ipynb": "saved 42", "test.zip": "folder/readme.txt"} {
		got := get(name, 200)
		if !strings.Contains(got, want) {
			t.Fatalf("%s missing %s: %s", name, want, got)
		}
		if name == "test.pptx" && strings.Index(got, "First slide") > strings.Index(got, "Second slide") {
			t.Fatal("wrong slide order")
		}
		if name == "test.zip" && (strings.Contains(got, ".env") || strings.Contains(got, "outside")) {
			t.Fatal("protected archive paths listed")
		}
		if name == "test.ipynb" && strings.Contains(got, "active script") {
			t.Fatal("active output included")
		}
	}
	get("invalid.docx", 415)
	get(".private.csv", 400)
	get("../data.csv", 400)
	for _, file := range []string{"test.tar", "test.tar.gz"} {
		got := get(file, 200)
		if !strings.Contains(got, "guide.txt") || strings.Contains(got, "outside") {
			t.Fatalf("%s: wrong archive listing %s", file, got)
		}
	}
}

const notebookFixture = `{"nbformat":4,"cells":[{"cell_type":"markdown","source":["# Notebook","\n body"]},{"cell_type":"code","source":"print(42)","outputs":[{"output_type":"stream","text":["saved ", "42"]},{"output_type":"display_data","data":{"text/html":"active script","text/plain":"safe output"}}]}]}`
const wordFixture = `<w:document xmlns:w="urn:test"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Word title</w:t></w:r></w:p></w:body></w:document>`
const workbookFixture = `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Results" sheetId="1" r:id="demo"/></sheets></workbook>`
const relationsFixture = `<Relationships><Relationship Id="demo" Type="urn:/worksheet" Target="/xl/worksheets/report.xml"/></Relationships>`
const worksheetFixture = `<worksheet><sheetData><row r="2"><c r="B2" t="s"><v>0</v></c><c r="D2"><f>10+1</f><v>11</v></c></row></sheetData></worksheet>`
const slidesFixture = `<p:presentation xmlns:p="urn:p" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="7" r:id="first"/><p:sldId id="8" r:id="second"/></p:sldIdLst></p:presentation>`
const slideRelationsFixture = `<Relationships><Relationship Id="first" Type="urn:/slide" Target="slides/slide2.xml"/><Relationship Id="second" Type="urn:/slide" Target="slides/slide1.xml"/></Relationships>`
