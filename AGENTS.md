# TeleDrive — guide for AI agents

TeleDrive is a personal file drive stored in a private Telegram channel.
Every file is kept as ONE Telegram document (up to 2000 MB each; larger files are stored as 2000 MB pieces and joined automatically on download).

## Hosts

| Host | Use |
|---|---|
| `https://tgdrive.staffwind.ir` | Web app and MCP endpoint |
| `https://tgdl.staffwind.ir` | Download / upload links and the REST API (use this one from agents and scripts) |

- MCP endpoint: `https://tgdrive.staffwind.ir/v1/MCP/<KEY>` (streamable HTTP, JSON-RPC). Call the `help` tool to get this guide.
- REST auth: header `x-key: <KEY>` (or `Authorization: Bearer <KEY>`, or `?key=<KEY>`).
- Download and upload links are signed, valid 24 h, and need **no key**.
- If your platform binds the key to `tgdrive.staffwind.ir`, call the REST API on `tgdl.staffwind.ir` instead — it is the same service.

## Quick map

| Task | MCP tool | REST (on tgdl.staffwind.ir) |
|---|---|---|
| List files | `list_files {folder?, query?, limit?}` | `GET /api/files?folder=/X&q=name&limit=200` (`exact=1` = this folder only) |
| List folders | `list_folders {}` | `GET /api/folders` |
| File info + download link | `get_file {id}` → `download_url` | `GET /api/files/<id>` → `download_url` |
| Download | — | `curl -L -o "<name>" "<download_url>"` |
| Upload a local file (≤ 95 MB) | `create_upload_link {name, folder?}` → `upload_url` | `POST /api/upload-link {name, folder?}` → `upload_url`, then `curl -T file.bin "<upload_url>"` |
| Upload a big local file (any size) | — | chunked upload, see below |
| Upload from a URL (server downloads it) | `upload_from_url {url, name?, folder?, mime?}` | `POST /api/upload-from-url {url, name?, folder?, mime?}` |
| Save text | `save_text {name, content, folder?}` | — |
| Read text | `read_text {id, max_bytes?}` | — |
| Edit details (rename, folder, type, note) | `update_file {id, name?, folder?, mime?, note?}` | `PATCH /api/files/<id> {name?, folder?, mime?, note?}` |
| Move files | `move_files {ids:[...], folder}` | `POST /api/move {ids:[...], folder}` |
| Create an empty folder | `create_folder {path}` | `POST /api/folders {path}` |
| Delete a folder (must be empty) | `delete_folder {path}` | `DELETE /api/folders?path=/X` |
| Rename / move a folder | `rename_folder {from, to}` | `POST /api/folders/rename {from, to}` |
| Delete a file | `delete_file {id}` | `DELETE /api/files/<id>` |
| Merge an old multi-part file into one | `merge_parts {id}` | `POST /api/files/<id>/merge` |
| Totals | `storage_stats {}` | — |

Folders are plain paths like `/Photos/2026`. They are created automatically when a file is saved or moved into them, or explicitly with `create_folder` (empty folders stay visible).

## Examples

### Download
```bash
URL=$(curl -s -H "x-key: $KEY" https://tgdl.staffwind.ir/api/files/<id> | jq -r .download_url)
curl -L -o "file.zip" "$URL"          # resume with: curl -L -C - -o "file.zip" "$URL"
```
Range requests are supported (`Range: bytes=0-1023`). The response always has `content-length`; check the saved size against `size` from `get_file`.

### Upload (single request, up to 95 MB)
```bash
UP=$(curl -s -X POST -H "x-key: $KEY" -H 'content-type: application/json' https://tgdl.staffwind.ir/api/upload-link \
      -d '{"name":"report.pdf","folder":"/Docs"}' | jq -r .upload_url)    # or MCP create_upload_link
curl -T "./report.pdf" "$UP"              # PUT the raw bytes; returns the file JSON
```

### Upload any size (chunked, up to 2000 MB per stored piece)
```bash
H="x-key: $KEY"; B=https://tgdl.staffwind.ir
R=$(curl -s -H "$H" -H 'content-type: application/json' $B/api/files \
     -d '{"name":"big.iso","folder":"/ISO","size":'$(stat -c%s big.iso)'}')
ID=$(echo $R | jq -r .id); CS=$(echo $R | jq -r .chunkSize)     # chunkSize = 32 MB
split -b $CS -d -a 4 big.iso part_
i=0; for p in part_*; do curl -s -X PUT -H "$H" --data-binary @$p $B/api/files/$ID/chunks/$i; i=$((i+1)); done
curl -s -X POST -H "$H" $B/api/files/$ID/complete      # joins on the server, stores ONE document
```
Parts may be sent in parallel (2–3 at a time) and retried. Each part must be ≤ 95 MB. Index starts at 0 with no gaps.

### Edit / move / delete
```bash
curl -s -X PATCH -H "$H" -H 'content-type: application/json' $B/api/files/<id> -d '{"name":"new.zip","folder":"/Archive","note":"v2 build"}'
curl -s -X POST  -H "$H" -H 'content-type: application/json' $B/api/move -d '{"ids":["<id1>","<id2>"],"folder":"/Archive"}'
curl -s -X POST  -H "$H" -H 'content-type: application/json' $B/api/folders/rename -d '{"from":"/Old","to":"/Archive/Old"}'
curl -s -X DELETE -H "$H" $B/api/files/<id>
```

## Rules for agents
- Never paste file bytes as base64 into a tool call: use an upload link, the chunked API, or `upload_from_url`.
- Use `get_file` right before downloading; links expire after 24 h.
- `delete_file` is permanent (removes the Telegram messages too). Confirm with the user first.
- Errors come back as JSON `{"error": "..."}` with an HTTP status; a `guide` field points here.
- Plain-text copy of this guide: `https://tgdl.staffwind.ir/agent-guide`
