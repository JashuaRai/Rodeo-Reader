# Rodeo Reader

Rodeo Reader is a PDF editor for Mac. Draw around any part of a page with the lasso to move, copy, or erase it.

**[Download Rodeo Reader for Mac](https://github.com/JashuaRai/Rodeo-Reader/releases/latest)**

Requires an Apple silicon Mac running macOS 13 Ventura or later. Download the ZIP from the release, unzip it, and drag Rodeo Reader into Applications.

## What you can do

- Edit text directly on the page and match the surrounding font. Use **Add Text** to place a new text box.
- Use your Mac's text recognition to make scanned PDFs searchable and edit their text.
- Fill out forms and add a drawn, typed, or imported signature.
- Combine PDFs, rearrange or extract pages, and add page numbers, headers, and footers.

For a walkthrough, open **Help → Rodeo Reader Tutorial** in the app.

## Use Rodeo Reader from an agent

Local MCP clients can open a PDF, find and replace text, fill PDF form fields, rotate or move pages, recognize text on scans, and save a new copy. See the [local agent setup](docs/AGENT-SETUP.md).

## Run from source

With Node.js and the Xcode Command Line Tools installed, run `npm ci` and then `npm start`. See the [architecture notes](docs/ARCHITECTURE.md) for the code layout.
