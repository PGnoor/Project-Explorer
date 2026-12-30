package main

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"io/fs"
	"net/url"
	"path"
	"strconv"
	"strings"
)

type officePackage struct {
	files     map[string]*zip.File
	remaining int64
}

func readOffice(contents *zip.Reader, extension string) (documentPreview, error) {
	pkg := officePackage{files: map[string]*zip.File{}, remaining: 24 << 20}
	for _, f := range contents.File {
		if archivePath(f.Name) && f.Mode().IsRegular() {
			if pkg.files[f.Name] != nil {
				return documentPreview{}, fs.ErrInvalid
			}
			pkg.files[f.Name] = f
		}
	}
	switch extension {
	case ".docx":
		return pkg.word()
	case ".xlsx":
		return pkg.workbook()
	case ".pptx":
		return pkg.presentation()
	}
	return documentPreview{}, fs.ErrInvalid
}
func (p *officePackage) part(name string) ([]byte, error) {
	file := p.files[name]
	if file == nil {
		return nil, fs.ErrNotExist
	}
	cap := min(p.remaining, 4<<20)
	if file.UncompressedSize64 > uint64(cap) {
		return nil, errPreviewSize
	}
	reader, err := file.Open()
	if err != nil {
		return nil, err
	}
	defer reader.Close()
	data, err := readLimited(reader, cap)
	p.remaining -= int64(len(data))
	return data, err
}
func (p *officePackage) read(name string, dest any) error {
	data, err := p.part(name)
	if err != nil {
		return err
	}
	return xml.Unmarshal(data, dest)
}

type officeRef struct {
	Name  string     `xml:"name,attr"`
	Attrs []xml.Attr `xml:",any,attr"`
	State string     `xml:"state,attr"`
}

func (ref officeRef) id() string {
	return relationshipID(ref.Attrs, "id")
}

func relationshipID(attrs []xml.Attr, key string) string {
	for _, attr := range attrs {
		if attr.Name.Local == key && strings.HasSuffix(attr.Name.Space, "/relationships") {
			return attr.Value
		}
	}
	return ""
}
func (p *officePackage) relationships(owner, kind string) (map[string]string, error) {
	dir, name := path.Split(owner)
	rels := struct {
		Parts []struct {
			ID     string `xml:"Id,attr"`
			Type   string `xml:"Type,attr"`
			Target string `xml:"Target,attr"`
			Mode   string `xml:"TargetMode,attr"`
		} `xml:"Relationship"`
	}{}
	if err := p.read(dir+"_rels/"+name+".rels", &rels); err != nil {
		return nil, err
	}
	paths := make(map[string]string)
	for _, ref := range rels.Parts {
		if ref.Mode != "" && ref.Mode != "Internal" || !strings.HasSuffix(ref.Type, "/"+kind) {
			continue
		}
		target, err := url.Parse(ref.Target)
		if err != nil || target.Scheme != "" || target.Host != "" || target.Fragment != "" || target.RawQuery != "" {
			continue
		}
		resolved := path.Join(dir, target.Path)
		if strings.HasPrefix(target.Path, "/") {
			resolved = path.Clean(strings.TrimPrefix(target.Path, "/"))
		}
		allowed := strings.HasPrefix(resolved, dir) && extension(resolved) == ".xml"
		if kind == "image" {
			ext := extension(resolved)
			allowed = strings.HasPrefix(resolved, "ppt/media/") && (ext == ".png" || ext == ".jpg" || ext == ".jpeg")
		}
		if allowed && archivePath(resolved) {
			paths[ref.ID] = resolved
		}
	}
	return paths, nil
}

type formattedParagraph struct {
	Text    string
	Heading bool
}

func (p *formattedParagraph) UnmarshalXML(d *xml.Decoder, start xml.StartElement) error {
	var text strings.Builder
	for depth := 1; depth > 0; {
		token, err := d.Token()
		if err != nil {
			return err
		}
		switch element := token.(type) {
		case xml.StartElement:
			switch element.Name.Local {
			case "t":
				var value string
				if err := d.DecodeElement(&value, &element); err != nil {
					return err
				}
				text.WriteString(value)
				continue
			case "tab":
				text.WriteString("\t")
			case "br", "cr":
				text.WriteString("\n")
			case "pStyle":
				for _, attr := range element.Attr {
					if attr.Name.Local == "val" {
						name := strings.ToLower(attr.Value)
						p.Heading = name == "title" || strings.HasPrefix(name, "heading")
					}
				}
			}
			depth++
		case xml.EndElement:
			depth--
		}
	}
	p.Text = text.String()
	return nil
}
func paragraphBlock(paragraph formattedParagraph) documentBlock {
	kind := "text"
	if paragraph.Heading {
		kind = "heading"
	}
	return documentBlock{Kind: kind, Text: paragraph.Text}
}

type wordTable struct {
	Rows []struct {
		Cells []struct {
			Paragraphs []formattedParagraph `xml:"p"`
		} `xml:"tc"`
	} `xml:"tr"`
}

func (p *officePackage) word() (documentPreview, error) {
	data, err := p.part("word/document.xml")
	if err != nil {
		return documentPreview{}, err
	}
	decoder := xml.NewDecoder(bytes.NewReader(data))
	page := documentPage{}
	out := documentPreview{}
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return documentPreview{}, err
		}
		start, ok := token.(xml.StartElement)
		if !ok {
			continue
		}
		if len(page.Blocks) >= 1000 {
			out.Limited = true
			break
		}
		switch start.Name.Local {
		case "p":
			var paragraph formattedParagraph
			if err := decoder.DecodeElement(&paragraph, &start); err != nil {
				return documentPreview{}, err
			}
			page.Blocks = append(page.Blocks, paragraphBlock(paragraph))
		case "tbl":
			var table wordTable
			if err := decoder.DecodeElement(&table, &start); err != nil {
				return documentPreview{}, err
			}
			rows := [][]string{}
			for i, row := range table.Rows {
				if i >= maxPreviewRows {
					out.Limited = true
					break
				}
				values := []string{}
				for j, col := range row.Cells {
					if j >= maxPreviewCols {
						out.Limited = true
						break
					}
					texts := make([]string, 0, len(col.Paragraphs))
					for _, paragraph := range col.Paragraphs {
						texts = append(texts, paragraph.Text)
					}
					values = append(values, strings.Join(texts, "\n"))
				}
				rows = append(rows, values)
			}
			page.Blocks = append(page.Blocks, documentBlock{Kind: "table", Rows: rows})
		}
	}
	out.Pages = []documentPage{page}
	return out, nil
}
func (p *officePackage) presentation() (documentPreview, error) {
	var root struct {
		Slides []officeRef `xml:"sldIdLst>sldId"`
	}
	const owner = "ppt/presentation.xml"
	if err := p.read(owner, &root); err != nil {
		return documentPreview{}, err
	}
	out := documentPreview{}
	if len(root.Slides) == 0 {
		return out, nil
	}
	refs, err := p.relationships(owner, "slide")
	if err != nil {
		return out, err
	}
	for i, slide := range root.Slides {
		if i >= maxPreviewPages {
			out.Limited = true
			break
		}
		slidePath := refs[slide.id()]
		data, err := p.part(slidePath)
		if err != nil {
			return documentPreview{}, err
		}
		page := documentPage{}
		decoder := xml.NewDecoder(bytes.NewReader(data))
		var pictures map[string]string
		picturesRead := false
		for {
			token, err := decoder.Token()
			if err == io.EOF {
				break
			}
			if err != nil {
				return documentPreview{}, err
			}
			start, ok := token.(xml.StartElement)
			if !ok {
				continue
			}
			if len(page.Blocks) >= 500 {
				out.Limited = true
				break
			}
			if start.Name.Local == "blip" {
				if !picturesRead {
					pictures, _ = p.relationships(slidePath, "image")
					picturesRead = true
				}
				name := pictures[relationshipID(start.Attr, "embed")]
				if file := p.files[name]; file != nil && file.UncompressedSize64 <= 512<<10 {
					if data, err := p.part(name); err == nil {
						if image, ok := documentImage(data); ok {
							page.Blocks = append(page.Blocks, image)
						}
					}
				}
				continue
			}
			if start.Name.Local != "p" {
				continue
			}
			var paragraph formattedParagraph
			if err := decoder.DecodeElement(&paragraph, &start); err != nil {
				return documentPreview{}, err
			}
			if strings.TrimSpace(paragraph.Text) != "" {
				paragraph.Heading = len(page.Blocks) == 0
				page.Blocks = append(page.Blocks, paragraphBlock(paragraph))
			}
		}
		out.Pages = append(out.Pages, page)
	}
	return out, nil
}

type sheetText struct {
	Text string `xml:"t"`
	Runs []struct {
		Text string `xml:"t"`
	} `xml:"r"`
}

func (value sheetText) string() string {
	var text strings.Builder
	text.WriteString(value.Text)
	for _, run := range value.Runs {
		text.WriteString(run.Text)
	}
	return text.String()
}

type spreadsheetCell struct {
	Ref    string    `xml:"r,attr"`
	Type   string    `xml:"t,attr"`
	Value  string    `xml:"v"`
	Inline sheetText `xml:"is"`
}

func (cell spreadsheetCell) text(shared []string) string {
	switch cell.Type {
	case "s":
		i, err := strconv.Atoi(cell.Value)
		if err == nil && i >= 0 && i < len(shared) {
			return shared[i]
		}
		return ""
	case "inlineStr":
		return cell.Inline.string()
	case "b":
		if cell.Value == "1" {
			return "TRUE"
		}
		if cell.Value == "0" {
			return "FALSE"
		}
	}
	return cell.Value
}
func columnIndex(ref string, next int) int {
	count := 0
	for _, letter := range ref {
		if letter < 'A' || letter > 'Z' {
			break
		}
		count = count*26 + int(letter-'A') + 1
		if count > maxPreviewCols {
			return maxPreviewCols
		}
	}
	if count == 0 {
		return next
	}
	return count - 1
}
func (p *officePackage) workbook() (documentPreview, error) {
	const owner = "xl/workbook.xml"
	var book struct {
		Sheets []officeRef `xml:"sheets>sheet"`
	}
	if err := p.read(owner, &book); err != nil {
		return documentPreview{}, err
	}
	refs, err := p.relationships(owner, "worksheet")
	if err != nil {
		return documentPreview{}, err
	}
	var shared struct {
		Items []sheetText `xml:"si"`
	}
	if p.files["xl/sharedStrings.xml"] != nil {
		if err := p.read("xl/sharedStrings.xml", &shared); err != nil {
			return documentPreview{}, err
		}
	}
	stringsByIndex := make([]string, len(shared.Items))
	for i, value := range shared.Items {
		stringsByIndex[i] = value.string()
	}
	out := documentPreview{}
	remainingOutput := 4 << 20
	for _, sheet := range book.Sheets {
		if sheet.State == "hidden" || sheet.State == "veryHidden" {
			continue
		}
		if len(out.Pages) >= maxPreviewPages || remainingOutput <= 0 {
			out.Limited = true
			break
		}
		if refs[sheet.id()] == "" {
			continue
		}
		var data struct {
			Rows []struct {
				Number int               `xml:"r,attr"`
				Cells  []spreadsheetCell `xml:"c"`
			} `xml:"sheetData>row"`
		}
		if err := p.read(refs[sheet.id()], &data); err != nil {
			return documentPreview{}, err
		}
		rows := [][]string{}
		for _, row := range data.Rows {
			if len(rows) >= maxPreviewRows || row.Number > maxPreviewRows || remainingOutput <= 0 {
				out.Limited = true
				break
			}
			for len(rows) < row.Number-1 {
				rows = append(rows, []string{})
			}
			values := []string{}
			next := 0
			for _, cell := range row.Cells {
				col := columnIndex(cell.Ref, next)
				if col >= maxPreviewCols {
					out.Limited = true
					break
				}
				for len(values) <= col {
					values = append(values, "")
				}
				value := cell.text(stringsByIndex)
				// Shared cells can repeat a large string many times.
				// Keep the preview response bounded independently of the ZIP.
				cost := len(value) + 8
				if cost > remainingOutput {
					out.Limited = true
					remainingOutput = 0
					break
				}
				values[col] = value
				remainingOutput -= cost
				next = col + 1
			}
			rows = append(rows, values)
		}
		out.Pages = append(out.Pages, documentPage{Title: sheet.Name, Blocks: []documentBlock{{Kind: "table", Rows: rows}}})
	}
	return out, nil
}
