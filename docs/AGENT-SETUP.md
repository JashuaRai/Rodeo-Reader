# Connect an agent to Rodeo Reader

Use a macOS build that includes the MCP launcher and Node.js 22 or later. Create two folders for this agent, one for source PDFs and one for its output. Give each agent its own folders if it should have different file access. The app runs a hidden session per MCP connection, so it can work while you edit a PDF in the desktop app.

## Local client setup

Replace the Node path below with the absolute path from `command -v node`. Set the app path to your installed copy and the folder paths to your input and output folders.

```sh
codex mcp add rodeo-reader -- /absolute/path/to/node \
  "/Applications/Rodeo Reader.app/Contents/Resources/rodeo-mcp.mjs" \
  --input "/absolute/path/to/PDF Input" --output "/absolute/path/to/PDF Output"

claude mcp add --transport stdio --scope user rodeo-reader -- /absolute/path/to/node \
  "/Applications/Rodeo Reader.app/Contents/Resources/rodeo-mcp.mjs" \
  --input "/absolute/path/to/PDF Input" --output "/absolute/path/to/PDF Output"
```

For another local MCP client, use its stdio server configuration with the same command and arguments. A delegated session needs access to that configuration and those folders. For development, run `npm ci` and use `node /absolute/path/to/scripts/rodeo-mcp.mjs --development --input … --output …`.

## Edit a PDF

Place `draft.pdf` in the input folder and ask the agent to use Rodeo Reader to replace a specific phrase and save as `edited.pdf`. The usual tool sequence is `open_pdf`, `find_text`, `replace_text`, `save_copy`, and `close_pdf`. Tool arguments use filenames in the configured folders. The original file is preserved, and saves always require a new filename.

- Use the returned revision when requesting an edit or save. Match IDs expire after another search or a change to the document. Search is case-sensitive, and a replacement targets one match within an editable line.
- Use `list_fields` for the field ID and choices before calling `fill_field`. Page numbers start at 1. After moving pages, use the new page order.
- Use `recognize_text` on scanned pages before searching for text on them. The tool keeps existing text layers and reports pages it skipped or couldn’t recognize.
- `save_copy` returns the full output path and the PDF exporter’s warnings. Open that file in Rodeo Reader to review it. Closing a session discards its unsaved changes.

The folders and the agent client run on the same Mac. The launcher accepts regular PDFs in the top level of the input folder and rejects symlinks. Use a local output volume that supports hard links, such as APFS, so two simultaneous saves cannot overwrite the same filename. Encrypted and digitally signed PDFs are outside the supported workflow.
