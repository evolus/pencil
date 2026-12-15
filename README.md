<div align="center">
  <img src="logo.png" alt="Pencil" width="88" height="88" />
  <h1>Pencil</h1>
  <p><strong>Open-source wireframing and prototyping that your AI assistant can drive.</strong><br />
  macOS · Windows · Linux</p>
  <p>
    <a href="https://pencil.evolus.vn/">Website</a> ·
    <a href="https://pencil.evolus.vn/Downloads.html">Download</a> ·
    <a href="https://pencil.evolus.vn/Stencils-Templates.html">Stencils</a>
  </p>
  <p>
    <a href="https://github.com/evolus/pencil/stargazers"><img src="https://img.shields.io/github/stars/evolus/pencil?style=flat&logo=github" alt="GitHub Stars" /></a>
    <a href="version.json"><img src="https://img.shields.io/badge/version-4.1.0-blue.svg" alt="Version" /></a>
    <a href="LICENSE.md"><img src="https://img.shields.io/badge/License-GPL--2.0-green.svg" alt="License" /></a>
    <a href="#install"><img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey.svg" alt="Platforms" /></a>
    <a href="https://modelcontextprotocol.io"><img src="https://img.shields.io/badge/MCP-Streamable%20HTTP-orange.svg" alt="MCP Protocol" /></a>
  </p>
</div>

![Pencil](screenshot.png)

Pencil is a desktop tool for wireframes, mockups and diagrams built from stencil libraries. Since version 4, it has a built-in **MCP server**, so Claude, Cursor, VS Code, Antigravity or any MCP client can design on your canvas from a plain-language prompt.

## Design with AI

Pencil runs the MCP server inside the app at `http://127.0.0.1:1919/mcp`. You don't need to install a plugin, run a separate service or sign up for a cloud account.

### Create

- **Prompt to real vector shapes.** The assistant places actual stencil components, not a picture of a screen. Every button, input and card stays editable by hand afterwards.
- **Auto layout.** Group containers stack their children in rows or columns with padding and gaps, so the assistant never does pixel math.
- **Named styles and themes.** The assistant defines a style once (for example, `primary-button`) and reuses it. It can also set a collection's theme tokens, such as fonts and colors, to match a brief.
- **Stencils it understands.** The assistant reads every shape's properties, defaults and usage guidelines before it uses the shape.
- **Icon search.** One call finds many icons at once across collections. It matches synonyms and falls back to other collections, for example from Tabler filled to Tabler outline.

### Refine

- **Edit by description.** The assistant finds shapes by text, label or type, or uses your current selection, so you can say "the Save button" instead of giving an ID.
- **Layout operations.** The assistant can move, align and distribute shapes, or use `shift_layout` to open space for a new section and reflow everything below it.
- **Checked edits.** The server validates every change and reports invalid values back to the assistant. Every change can be undone.

### Verify

- **Vision QA loop.** `render_preview` returns an image of the page or of one area, so the assistant can check spacing, alignment and contrast and then fix what it finds.
- **Works alongside you.** You see the assistant's changes on the canvas as it works, and it can highlight shapes to show you what it means.

### Ship

- **Click-through prototypes.** The assistant can link shapes to pages and export the document as a clickable HTML prototype.
- **Export.** Pages export to PNG, SVG or PDF, and the whole document exports as a web page.

### Built-in know-how

- **Skills and knowledge base.** The server includes a designer skill and the Pencil format specifications, so any client learns to use Pencil well without extra setup.
- **100% local and private.** Documents and MCP traffic stay on `127.0.0.1`. There is no telemetry.

## Connect your assistant

1. Start Pencil.
2. Open **Settings › MCP**, pick your client and click **Copy Configuration**.
3. Paste it into your client's MCP settings.

> [!IMPORTANT]
> **Expose your stencil collections to MCP first.** By default the assistant can't see any collection until you enable it. Right-click a collection in the shape palette, choose **Collection settings…** and tick **Expose this collection to MCP AI agents**. To expose every collection at once, set **Settings › MCP › Default collection visibility** to **Expose all collections by default**.

<details>
<summary>Manual configuration</summary>

**Cursor** (`.cursor/mcp.json`)

```json
{ "mcpServers": { "pencil": { "url": "http://127.0.0.1:1919/mcp" } } }
```

**VS Code** (`.vscode/mcp.json`)

```json
{ "servers": { "pencil": { "type": "http", "url": "http://127.0.0.1:1919/mcp" } } }
```

**Claude Desktop** (`claude_desktop_config.json`)

```json
{ "mcpServers": { "pencil": { "command": "npx", "args": ["-y", "mcp-remote", "http://127.0.0.1:1919/mcp"] } } }
```

**Antigravity** (`mcp_config.json`)

```json
{ "mcpServers": { "pencil": { "serverUrl": "http://127.0.0.1:1919/mcp" } } }
```

</details>

## Try these prompts

| Goal | Prompt |
| --- | --- |
| New screen | *"Using the shadcn/ui stencils, build a sign-in page with email, password, 'Remember me' and a submit button."* |
| Admin page | *"Using Ant Design, create a user management page with a sidebar menu, a search bar and a table with status tags and pagination."* |
| Layout | *"Create a three-tier shadcn/ui pricing table and highlight the Pro tier."* |
| Dashboard | *"Build an Ant Design analytics dashboard with four stat cards and a line chart from the Chart Kit."* |
| Diagram | *"Draw the checkout flow as a flowchart with the Diagram Kit."* |
| Restyle | *"Make every primary button #2563EB with an 8 px radius."* |
| Icons | *"Put a Tabler 'settings' icon in the top-right of the app bar."* |
| Reflow | *"Move the footer down 120 px and add a newsletter block above it."* |
| QA | *"Preview this page, find overlaps or misaligned items and fix them."* |
| Prototype | *"Link each tab to its page and export a clickable HTML prototype."* |

> [!TIP]
> Name the stencil collection in your prompt. The assistant then uses real design-system components instead of plain rectangles.

## MCP tools

| Area | Tools |
| --- | --- |
| **Create & edit** | `insert_shapes` `update_shapes` `delete_shapes` `move_shapes` `align_shapes` `distribute_shapes` `shift_layout` `select_shapes` `update_shape_links` `render_design` |
| **Pages & export** | `get_active_document` `get_page_content` `list_pages` `create_page` `update_page` `rename_page` `reorder_pages` `delete_page` `switch_page` `export_page` `export_document_html` `list_export_templates` |
| **Inspect & see** | `render_preview` `preview_prototype` `find_shapes` `find_shapes_in_canvas` `list_shapes` |
| **Stencils & icons** | `list_collections` `list_shape_definitions` `get_shape_definition` `get_collection_settings` `update_collection_settings` `list_resource_collections` `list_resource_dir` `search_resources` |
| **Skills & docs** | `list_skills` `use_skill` `read_knowledge_base_document` |
| **Stencil authoring** | `list_developer_collections` `reload_developer_collections` `register_developer_collection_batch_dir` |

## Stencils

**Popular collections**

| Collection | Use it for |
| --- | --- |
| **shadcn/ui Design** | Modern web apps in the shadcn/ui style |
| **Ant Design 2026** | Admin panels and enterprise apps, matching Ant Design 5 |
| **Generic UI Design** | Fast, style-neutral wireframes made for AI-driven design |
| **Chart Kit** | Line, bar, pie, heatmap, Gantt and candlestick charts for dashboards |
| **Diagram Kit** | Flowcharts, architecture and process diagrams |
| **Bootstrap** | Bootstrap-based web pages |
| **Material Mockup** | Material Design screens for mobile and desktop |
| **Tabler Icons** | Filled and outline icon sets that assistants can search |

**Built in:** common shapes, flowchart, basic web elements, Android, iOS, GTK, Windows XP and sketchy GUI.

To install more, open **Tools › Manage Collections**, or browse the [stencil directory](https://pencil.evolus.vn/Stencils-Templates.html) and the [community repository](https://github.com/evolus/stencils-repository).

## Install

Download Pencil from the [Downloads page](https://pencil.evolus.vn/Downloads.html) or [GitHub Releases](https://github.com/evolus/pencil/releases).
Linux community packages: [Arch (AUR)](https://aur.archlinux.org/packages/pencil/) · [Gentoo](https://packages.gentoo.org/packages/media-gfx/evoluspencil)

### Build from source

```bash
git clone https://github.com/evolus/pencil.git
cd pencil
git checkout development
npm install
npm start              # or: npm run start:dev  (dev tools on)
                       # or: npm run start:debug  (dev tools on, remote debugging on port 9222)
```

To build packages, run `npm run dist:linux`, `npm run dist:win32` or `npm run dist:osx`. The output goes to `dist/`.

## Contributing

Fork the repo, branch from `development`, follow `.editorconfig` and open a pull request. Report bugs with the [issue template](ISSUE_TEMPLATE.md).

## License

[GPL-2.0](LICENSE.md) © 2008–2026 Evolus and contributors.
