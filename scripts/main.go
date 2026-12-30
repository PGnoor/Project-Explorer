package main

import (
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
)

func main() {
	out := flag.String("out", "dist", "new artifact directory")
	zipDepth := flag.Int("zip-depth", 0, "generate ZIP downloads through this folder depth (0 = all)")
	serve := flag.Bool("serve", false, "build a local preview under a project URL")
	flag.Parse()
	if *serve {
		temp, err := os.MkdirTemp("", "project-explorer-preview-")
		if err != nil {
			log.Fatal(err)
		}
		*out = filepath.Join(temp, "site")
	}
	if err := buildLimited(".", *out, *zipDepth, siteLimit); err != nil {
		log.Fatal(err)
	}
	fmt.Println("Built", *out)
	if *serve {
		const prefix = "/Project-Explorer/"
		mux := http.NewServeMux()
		mux.Handle(prefix, http.StripPrefix(prefix, http.FileServer(http.Dir(*out))))
		fmt.Println("http://127.0.0.1:4173" + prefix)
		log.Fatal(http.ListenAndServe("127.0.0.1:4173", mux))
	}
}
