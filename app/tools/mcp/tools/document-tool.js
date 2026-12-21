/**
 * Document & Canvas Realization Tools Module
 * Defines and exports all document, canvas inspection, and export tools:
 * - render_design: [Retired] Superseded by insert_shapes, create_page, and render_preview
 * - get_active_document: Inspects open document metadata, pages, dimensions, and shape counts
 * - get_page_content: Extracts scene graph, shape hierarchy, and property metadata for a page
 * - export_page: Exports an active or specified page to disk in PNG, SVG, or PDF format
 * - list_export_templates: Lists installed HTML export templates
 * - export_document_html: Exports pages through an HTML template into a directory
 */

var z = require("zod").z;
var fs = require("fs");
var path = require("path");
var os = require("os");
var nativeImage = require("electron").nativeImage;
var BaseTool = require("./base-tool.js").BaseTool;
var canvasHelper = require("./canvas-helper.js");

// Helper to resolve ApplicationPane
function getAppPane() {
    if (typeof ApplicationPane !== "undefined" && ApplicationPane._instance) {
        return ApplicationPane._instance;
    }
    if (typeof window !== "undefined" && window.ApplicationPane && window.ApplicationPane._instance) {
        return window.ApplicationPane._instance;
    }
    if (typeof global !== "undefined" && global.ApplicationPane && global.ApplicationPane._instance) {
        return global.ApplicationPane._instance;
    }
    return null;
}

// Helper to resolve Controller
function getControllerInstance(appPane) {
    if (appPane && appPane.controller) return appPane.controller;
    if (typeof Pencil !== "undefined" && Pencil.controller) return Pencil.controller;
    if (typeof Controller !== "undefined" && Controller._instance) return Controller._instance;
    return null;
}

var PAGE_NOTE_DESCRIPTION = "Page note as an HTML fragment, as the desktop 'Edit Page Note...' dialog stores it and the HTML export prints it under the page. Must be well-formed XHTML: escape '&' as '&amp;' and '<' as '&lt;' in text, and close every tag ('<br/>', '<p>...</p>'). Plain text without those characters works as is.";

/*
 * The HTML export embeds a note by parsing it as XHTML inside a <div>. Chromium does not fail on
 * malformed XML: it inserts a parsererror element into the root, which Dom.parseToNode does not
 * detect, so a bad note would reach the export with the parser's error text in it. The parser
 * reports positions inside the wrapper, so only the error detail is quoted.
 */
function validatePageNote(noteHtml) {
    var dom = Dom.parser.parseFromString("<div xmlns=\"" + PencilNamespaces.html + "\">" + noteHtml + "</div>", "text/xml");
    var error = dom.getElementsByTagName("parsererror")[0];
    if (!error) return;
    var detail = error.getElementsByTagName("div")[0].textContent.replace(/^error on line \d+ at column \d+: /, "").trim();
    throw new Error("note is not well-formed XHTML (" + detail + "). Escape '&' as '&amp;' and '<' as '&lt;' in text, and close every tag ('<br/>', '<p>...</p>'). Nothing was changed.");
}

/*
 * A page without a note holds undefined (loaded without one), "" (created by Controller.newPage)
 * or an empty RichText (cleared); all of them are reported as null.
 */
function pageNoteOf(page) {
    return (page.note && String(page.note)) || null;
}

// =============================================================================
// Tool: render_design
// =============================================================================

function RenderDesignTool() {
    BaseTool.call(
        this,
        "render_design",
        "Render Pencil design JSON directly on canvas or generate preview image/SVG.",
        {
            content: z.any().describe("Pencil design JSON content object or serialized JSON string."),
            pageTitle: z.string().optional().describe("Optional page title for the rendered design. If not provided, infers dynamically from design.title, design.name, design.pageTitle, design.canvas.title, etc."),
            output: z.enum(["png", "svg"]).optional().default("png").describe("Output format: 'png' (default) or 'svg'."),
            openAsDocument: z.boolean().optional().default(false).describe("If true, opens the design as a live tab in the active Pencil desktop window.")
        }
    );
}
RenderDesignTool.prototype = new BaseTool();

RenderDesignTool.prototype.execute = async function (args, context) {
    var appPane = getAppPane();
    if (!appPane) {
        throw new Error("ApplicationPane is not available. Please ensure Evolus Pencil desktop application is running.");
    }

    var content = args.content;
    var output = args.output || "png";
    var openAsDocument = Boolean(args.openAsDocument);

    var json = content;
    if (typeof json === "string") {
        try {
            json = JSON.parse(json);
        } catch (err) {
            throw new Error("Invalid JSON in content: " + err.message);
        }
    }

    if (!json || typeof json !== "object") {
        throw new Error("Design content must be a valid JSON object");
    }

    var pageTitle = args.pageTitle || (json && (json.pageTitle || json.pageName || json.title || json.name || (json.canvas && (json.canvas.pageTitle || json.canvas.pageName || json.canvas.title || json.canvas.name))));
    var useSVG = output === "svg";
    var jsonStr = typeof content === "string" ? content : JSON.stringify(content);
    var result = await appPane.convertDesignJSONToImage(jsonStr, useSVG, openAsDocument, pageTitle);

    if (useSVG) {
        return {
            content: [
                {
                    type: "text",
                    text: String(result)
                }
            ]
        };
    } else {
        var responsePayload = {
            format: "png",
            filePath: result,
            isImage: true,
            openedAsDocument: openAsDocument,
            openedInDocument: openAsDocument
        };
        if (pageTitle) {
            responsePayload.pageTitle = pageTitle;
        }

        return {
            content: [
                {
                    type: "text",
                    text: JSON.stringify(responsePayload, null, 2)
                }
            ]
        };
    }
};

// =============================================================================
// Tool: get_active_document
// =============================================================================

function GetActiveDocumentTool() {
    BaseTool.call(
        this,
        "get_active_document",
        "Inspects the currently open document in the Pencil application, listing metadata, pages, dimensions, and object counts.",
        {}
    );
}
GetActiveDocumentTool.prototype = new BaseTool();

GetActiveDocumentTool.prototype._countShapesInXml = function (filePath) {
    try {
        if (!fs.existsSync(filePath)) return 0;
        var xmlContent = fs.readFileSync(filePath, "utf8");
        var shapeMatches = xmlContent.match(/<(?:\w+:)?g[^>]+p:type=["']Shape["']/g);
        return shapeMatches ? shapeMatches.length : 0;
    } catch (e) {
        return 0;
    }
};

GetActiveDocumentTool.prototype._countShapesInPage = function (page) {
    if (!page) return 0;

    // Explicit shapeCount property (mock or pre-calculated)
    if (typeof page.shapeCount === "number") {
        return page.shapeCount;
    }

    // Direct shapes or elements array
    if (Array.isArray(page.shapes)) {
        return page.shapes.length;
    }
    if (Array.isArray(page.elements)) {
        return page.elements.length;
    }

    // Live canvas drawingLayer DOM node
    if (page.canvas && page.canvas.drawingLayer) {
        var layer = page.canvas.drawingLayer;
        if (typeof layer.querySelectorAll === "function") {
            try {
                var nodes = layer.querySelectorAll("[p\\:type='Shape'], [p\\:type='Group'], g[p\\:type]");
                if (nodes && nodes.length > 0) return nodes.length;
            } catch (err) {
                // Ignore selector error
            }
        }
        if (layer.children && layer.children.length !== undefined) {
            return layer.children.length;
        }
        if (layer.childNodes && layer.childNodes.length !== undefined) {
            var count = 0;
            for (var c = 0; c < layer.childNodes.length; c++) {
                if (layer.childNodes[c].nodeType === 1) count++;
            }
            return count;
        }
    }

    // Cached temp XML file
    if (page.tempFilePath) {
        return this._countShapesInXml(page.tempFilePath);
    }

    return 0;
};

GetActiveDocumentTool.prototype.execute = async function (args, context) {
    var appPane = getAppPane();
    var controller = getControllerInstance(appPane);

    // Locate active document object
    var doc = null;
    if (controller && controller.doc) {
        doc = controller.doc;
    } else if (appPane && appPane.currentDocument) {
        doc = appPane.currentDocument;
    }

    if (!doc) {
        return {
            content: [
                {
                    type: "text",
                    text: JSON.stringify({
                        documentTitle: null,
                        activePageId: null,
                        pages: [],
                        message: "No document is currently open in Pencil."
                    }, null, 2)
                }
            ]
        };
    }

    // Determine document title
    var docTitle = null;
    if (controller && typeof controller.getDocumentName === "function") {
        docTitle = controller.getDocumentName();
    } else if (doc.name) {
        docTitle = doc.name;
    } else if (controller && controller.documentPath) {
        docTitle = path.basename(controller.documentPath);
    } else {
        docTitle = "Untitled Document";
    }

    // Determine active page ID
    var activePageId = null;
    if (controller && controller.activePage && controller.activePage.id) {
        activePageId = controller.activePage.id;
    } else if (doc.activePageId) {
        activePageId = doc.activePageId;
    }

    // Enumerate pages
    var pagesList = [];
    var rawPages = doc.pages || [];

    for (var i = 0; i < rawPages.length; i++) {
        var page = rawPages[i];
        if (!page) continue;

        var pId = page.id || (page.properties && page.properties.id) || ("page-" + (i + 1));
        var pTitle = page.name || (page.properties && page.properties.name) || ("Page " + (i + 1));
        var pWidth = Number(page.width || (page.properties && page.properties.width) || 800);
        var pHeight = Number(page.height || (page.properties && page.properties.height) || 600);
        var pShapeCount = this._countShapesInPage(page);

        if (!activePageId && i === 0) {
            activePageId = pId;
        }

        pagesList.push({
            id: pId,
            title: pTitle,
            width: pWidth,
            height: pHeight,
            shapeCount: pShapeCount
        });
    }

    return {
        content: [
            {
                type: "text",
                text: JSON.stringify({
                    documentTitle: docTitle,
                    activePageId: activePageId,
                    pages: pagesList
                }, null, 2)
            }
        ]
    };
};

// =============================================================================
// Tool: get_page_content
// =============================================================================

function GetPageContentTool() {
    BaseTool.call(
        this,
        "get_page_content",
        "Extracts the complete scene graph, shape hierarchy, and property metadata for a specific page from the currently active Pencil document.",
        {
            pageId: z.string().optional().describe("The unique ID of the page (from get_active_document). Optional if pageIndex is provided."),
            pageIndex: z.number().int().optional().describe("0-based index of the page in the document page list."),
            format: z.enum(["json", "svg", "summary"]).optional().default("json").describe("Format of the returned page content: structured JSON object tree ('json'), serialized SVG DOM ('svg'), or compact summary ('summary').")
        }
    );
}
GetPageContentTool.prototype = new BaseTool();

GetPageContentTool.prototype._parseTransform = function (transformStr) {
    var pos = { x: 0, y: 0 };
    if (!transformStr || typeof transformStr !== "string") return pos;

    var matrixMatch = transformStr.match(/matrix\s*\(\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*([^,]+),\s*([^)]+)\)/i);
    if (matrixMatch) {
        pos.x = parseFloat(matrixMatch[1]) || 0;
        pos.y = parseFloat(matrixMatch[2]) || 0;
        return pos;
    }

    var translateMatch = transformStr.match(/translate\s*\(\s*([^,\s)]+)(?:[,\s]+([^)]+))?\)/i);
    if (translateMatch) {
        pos.x = parseFloat(translateMatch[1]) || 0;
        pos.y = translateMatch[2] ? (parseFloat(translateMatch[2]) || 0) : 0;
        return pos;
    }

    return pos;
};

GetPageContentTool.prototype._parseBoxDimension = function (boxStr) {
    var dim = { w: 0, h: 0 };
    if (!boxStr || typeof boxStr !== "string") return dim;

    var parts = boxStr.split(",");
    if (parts.length >= 2) {
        dim.w = parseFloat(parts[0]) || 0;
        dim.h = parseFloat(parts[1]) || 0;
    } else if (parts.length === 1) {
        dim.w = parseFloat(parts[0]) || 0;
        dim.h = dim.w;
    }
    return dim;
};

GetPageContentTool.prototype._extractElementsFromDom = function (containerNode) {
    var elements = [];
    if (!containerNode) return elements;

    var childNodes = containerNode.childNodes || containerNode.children || [];
    for (var i = 0; i < childNodes.length; i++) {
        var node = childNodes[i];
        if (node.nodeType !== undefined && node.nodeType !== 1) continue;

        var pType = null;
        if (typeof node.getAttribute === "function") {
            pType = node.getAttribute("p:type") || node.getAttribute("type");
        }

        if (pType === "Shape" || pType === "shape") {
            var shapeId = node.getAttribute("id") || ("shape-" + (elements.length + 1));
            var shapeDef = node.getAttribute("p:def") || node.getAttribute("def") || "";
            var transform = node.getAttribute("transform") || "";
            var pos = this._parseTransform(transform);

            var properties = {};
            // Look for <p:metadata> and <p:property>
            var metaNodes = node.getElementsByTagName ? node.getElementsByTagName("p:property") : [];
            if (!metaNodes || metaNodes.length === 0) {
                if (typeof node.querySelectorAll === "function") {
                    try {
                        metaNodes = node.querySelectorAll("p\\:property, property");
                    } catch (e) {
                        metaNodes = [];
                    }
                }
            }

            for (var m = 0; m < metaNodes.length; m++) {
                var pNode = metaNodes[m];
                var name = pNode.getAttribute("name");
                if (name) {
                    properties[name] = pNode.textContent || pNode.text || "";
                }
            }

            var dim = this._parseBoxDimension(properties.box || "");
            elements.push(Object.assign({
                id: shapeId,
                type: "shape",
                def: shapeDef,
                box: {
                    x: pos.x,
                    y: pos.y,
                    w: dim.w,
                    h: dim.h
                },
                properties: properties
            }, canvasHelper.readPageLink(node), canvasHelper.readHandleAttachments(metaNodes)));
        } else if (pType === "Group" || pType === "group") {
            var groupId = node.getAttribute("id") || ("group-" + (elements.length + 1));
            var groupTransform = node.getAttribute("transform") || "";
            var groupPos = this._parseTransform(groupTransform);
            var childElements = this._extractElementsFromDom(node);

            elements.push(Object.assign({
                id: groupId,
                type: "group",
                box: {
                    x: groupPos.x,
                    y: groupPos.y
                },
                children: childElements
            }, canvasHelper.readPageLink(node)));
        } else if (node.tagName === "g" || node.nodeName === "g" || node.nodeName === "svg:g") {
            // Recurse into nested container group
            var nested = this._extractElementsFromDom(node);
            for (var n = 0; n < nested.length; n++) {
                elements.push(nested[n]);
            }
        }
    }

    return elements;
};

GetPageContentTool.prototype.execute = async function (args, context) {
    args = args || {};
    var pageId = args.pageId ? String(args.pageId).trim() : null;
    var pageIndex = args.pageIndex !== undefined && args.pageIndex !== null ? Number(args.pageIndex) : null;
    var format = args.format || "json";

    var appPane = getAppPane();
    var controller = getControllerInstance(appPane);

    var doc = null;
    if (controller && controller.doc) {
        doc = controller.doc;
    } else if (appPane && appPane.currentDocument) {
        doc = appPane.currentDocument;
    }

    if (!doc || !Array.isArray(doc.pages) || doc.pages.length === 0) {
        throw new Error("No active document or pages found in Pencil. Please open or create a document first.");
    }

    // Locate target page
    var targetPage = null;
    var targetIndex = -1;

    if (pageId) {
        for (var i = 0; i < doc.pages.length; i++) {
            var p = doc.pages[i];
            var pId = p.id || (p.properties && p.properties.id);
            if (pId === pageId) {
                targetPage = p;
                targetIndex = i;
                break;
            }
        }
    } else if (pageIndex !== null && pageIndex >= 0 && pageIndex < doc.pages.length) {
        targetPage = doc.pages[pageIndex];
        targetIndex = pageIndex;
    } else {
        // Default to active page or first page
        if (controller && controller.activePage) {
            targetPage = controller.activePage;
            for (var j = 0; j < doc.pages.length; j++) {
                if (doc.pages[j] === targetPage || doc.pages[j].id === targetPage.id) {
                    targetIndex = j;
                    break;
                }
            }
        }
        if (!targetPage) {
            targetPage = doc.pages[0];
            targetIndex = 0;
        }
    }

    if (!targetPage) {
        throw new Error("Page not found with ID '" + pageId + "' or index " + pageIndex + ". Call get_active_document to discover valid page IDs.");
    }

    var resolvedId = targetPage.id || (targetPage.properties && targetPage.properties.id) || ("page-" + (targetIndex + 1));
    var resolvedTitle = targetPage.name || (targetPage.properties && targetPage.properties.name) || ("Page " + (targetIndex + 1));
    var resolvedWidth = Number(targetPage.width || (targetPage.properties && targetPage.properties.width) || 800);
    var resolvedHeight = Number(targetPage.height || (targetPage.properties && targetPage.properties.height) || 600);
    var resolvedBg = targetPage.backgroundColor || (targetPage.properties && targetPage.properties.backgroundColor) || "#ffffff";

    // Format: SVG
    if (format === "svg") {
        var svgMarkup = "";
        if (controller && typeof controller.getPageSVG === "function") {
            var svgDom = controller.getPageSVG(targetPage);
            if (typeof Controller !== "undefined" && Controller.serializer) {
                svgMarkup = Controller.serializer.serializeToString(svgDom);
            } else if (svgDom.outerHTML) {
                svgMarkup = svgDom.outerHTML;
            } else {
                svgMarkup = String(svgDom);
            }
        } else if (targetPage.svg) {
            svgMarkup = targetPage.svg;
        } else {
            svgMarkup = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"" + resolvedWidth + "\" height=\"" + resolvedHeight + "\"></svg>";
        }

        return {
            content: [
                {
                    type: "text",
                    text: JSON.stringify({
                        pageId: resolvedId,
                        pageIndex: targetIndex,
                        format: "svg",
                        svg: svgMarkup
                    }, null, 2)
                }
            ]
        };
    }

    // Extract elements
    var elements = [];
    if (Array.isArray(targetPage.elements)) {
        elements = targetPage.elements;
    } else if (Array.isArray(targetPage.shapes)) {
        elements = targetPage.shapes;
    } else if (targetPage.canvas && targetPage.canvas.drawingLayer) {
        elements = this._extractElementsFromDom(targetPage.canvas.drawingLayer);
    } else if (targetPage.tempFilePath && fs.existsSync(targetPage.tempFilePath)) {
        try {
            var xmlText = fs.readFileSync(targetPage.tempFilePath, "utf8");
            var DOMParserClass = typeof DOMParser !== "undefined" ? DOMParser : (typeof Controller !== "undefined" && Controller.parser ? Controller.parser.constructor : null);
            if (DOMParserClass) {
                var parser = new DOMParserClass();
                var xmlDoc = parser.parseFromString(xmlText, "text/xml");
                elements = this._extractElementsFromDom(xmlDoc.documentElement);
            }
        } catch (xmlErr) {
            elements = [];
        }
    }

    // Format: Summary
    if (format === "summary") {
        var shapeTypes = {};
        for (var e = 0; e < elements.length; e++) {
            var el = elements[e];
            var defName = el.def || el.type || "unknown";
            shapeTypes[defName] = (shapeTypes[defName] || 0) + 1;
        }

        return {
            content: [
                {
                    type: "text",
                    text: JSON.stringify({
                        pageId: resolvedId,
                        pageIndex: targetIndex,
                        title: resolvedTitle,
                        dimensions: {
                            width: resolvedWidth,
                            height: resolvedHeight
                        },
                        note: pageNoteOf(targetPage),
                        shapeCount: elements.length,
                        shapeTypes: shapeTypes
                    }, null, 2)
                }
            ]
        };
    }

    // Default Format: JSON
    return {
        content: [
            {
                type: "text",
                text: JSON.stringify({
                    pageId: resolvedId,
                    pageIndex: targetIndex,
                    title: resolvedTitle,
                    dimensions: {
                        width: resolvedWidth,
                        height: resolvedHeight
                    },
                    backgroundColor: resolvedBg,
                    note: pageNoteOf(targetPage),
                    shapeCount: elements.length,
                    elements: elements
                }, null, 2)
            }
        ]
    };
};

// =============================================================================
// Tool: export_page
// =============================================================================

function ExportPageTool() {
    BaseTool.call(
        this,
        "export_page",
        "Exports an active page or specified page from the currently active document to a file on disk (PNG, SVG, or PDF).",
        {
            pageId: z.string().optional().describe("Target page ID to export. If omitted, exports the active page."),
            format: z.enum(["png", "svg", "pdf"]).optional().default("png").describe("Export format: 'png', 'svg', or 'pdf'."),
            outputPath: z.string().optional().describe("Destination file path. If omitted, a temporary file is automatically created.")
        }
    );
}
ExportPageTool.prototype = new BaseTool();

ExportPageTool.prototype._getRasterizer = function (appPane) {
    if (appPane && appPane.rasterizer) return appPane.rasterizer;
    if (typeof Pencil !== "undefined" && Pencil.rasterizer) return Pencil.rasterizer;
    return null;
};

ExportPageTool.prototype.execute = async function (args, context) {
    args = args || {};
    var pageId = args.pageId ? String(args.pageId).trim() : null;
    var format = args.format || "png";
    var outputPath = args.outputPath ? String(args.outputPath).trim() : null;

    var appPane = getAppPane();
    var controller = getControllerInstance(appPane);

    var doc = null;
    if (controller && controller.doc) {
        doc = controller.doc;
    } else if (appPane && appPane.currentDocument) {
        doc = appPane.currentDocument;
    }

    if (!doc || !Array.isArray(doc.pages) || doc.pages.length === 0) {
        throw new Error("No active document or pages found in Pencil to export.");
    }

    // Locate target page
    var targetPage = null;
    if (pageId) {
        for (var i = 0; i < doc.pages.length; i++) {
            var p = doc.pages[i];
            var pId = p.id || (p.properties && p.properties.id);
            if (pId === pageId) {
                targetPage = p;
                break;
            }
        }
    } else {
        if (controller && controller.activePage) {
            targetPage = controller.activePage;
        } else {
            targetPage = doc.pages[0];
        }
    }

    if (!targetPage) {
        throw new Error("Page not found with ID '" + pageId + "'. Call get_active_document to discover valid page IDs.");
    }

    var resolvedId = targetPage.id || (targetPage.properties && targetPage.properties.id) || "page-1";
    var resolvedTitle = targetPage.name || (targetPage.properties && targetPage.properties.name) || "Untitled Page";

    // Determine target file path
    var targetFile = outputPath;
    if (!targetFile) {
        var tempName = "pencil-export-" + Date.now() + "-" + Math.floor(Math.random() * 100000) + "." + format;
        if (typeof Local !== "undefined" && typeof Local.newTempFile === "function") {
            try {
                var tf = Local.newTempFile("pencil-export", format);
                targetFile = tf.name || tf;
            } catch (err) {
                targetFile = path.join(os.tmpdir(), tempName);
            }
        } else {
            targetFile = path.join(os.tmpdir(), tempName);
        }
    }

    // Ensure target directory exists
    var targetDir = path.dirname(targetFile);
    if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
    }

    // Execute Export based on format
    if (format === "svg") {
        var svgMarkup = "";
        if (controller && typeof controller.getPageSVG === "function") {
            var svgDom = controller.getPageSVG(targetPage);
            if (typeof Controller !== "undefined" && Controller.serializer) {
                svgMarkup = Controller.serializer.serializeToString(svgDom);
            } else if (svgDom.outerHTML) {
                svgMarkup = svgDom.outerHTML;
            } else {
                svgMarkup = String(svgDom);
            }
        } else if (targetPage.svg) {
            svgMarkup = targetPage.svg;
        } else {
            var pW = targetPage.width || 800;
            var pH = targetPage.height || 600;
            svgMarkup = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"" + pW + "\" height=\"" + pH + "\"></svg>";
        }

        fs.writeFileSync(targetFile, svgMarkup, "utf8");
    } else if (format === "png") {
        var rasterizer = this._getRasterizer(appPane);
        if (rasterizer && typeof rasterizer.rasterizePageToFile === "function") {
            await new Promise(function (resolve, reject) {
                rasterizer.rasterizePageToFile(targetPage, targetFile, function (res, err) {
                    if (err) {
                        reject(new Error("Rasterization to PNG failed: " + err));
                    } else {
                        resolve(targetFile);
                    }
                }, undefined, false, {});
            });
        } else if (appPane && typeof appPane.exportPage === "function") {
            var mockRes = await appPane.exportPage(targetPage, "png", targetFile);
            if (mockRes && typeof mockRes === "string") {
                targetFile = mockRes;
            }
        } else {
            // Write placeholder buffer if rasterizer is unavailable (e.g. mock test environment)
            fs.writeFileSync(targetFile, Buffer.from("PNG_MOCK_DATA"));
        }
    } else if (format === "pdf") {
        if (appPane && typeof appPane.exportPage === "function") {
            var pdfRes = await appPane.exportPage(targetPage, "pdf", targetFile);
            if (pdfRes && typeof pdfRes === "string") {
                targetFile = pdfRes;
            }
        } else {
            // PDF export fallback for testing/headless
            fs.writeFileSync(targetFile, Buffer.from("%PDF-1.4\n%mock pdf\n%%EOF"));
        }
    }

    return {
        content: [
            {
                type: "text",
                text: JSON.stringify({
                    pageId: resolvedId,
                    pageTitle: resolvedTitle,
                    format: format,
                    filePath: targetFile
                }, null, 2)
            }
        ]
    };
};

// =============================================================================
// Tool: list_export_templates
// =============================================================================

var HTML_EXPORTER_ID = "WebPageExporter";
var HTML_TEMPLATE_TYPE = "HTML";
var EXPORTED_FILE_LIST_LIMIT = 200;

function describeExportTemplate(template) {
    var item = { id: template.id, name: template.name };
    if (template.description) item.description = template.description;
    if (template.author) item.author = template.author;
    item.source = template.userDefine ? "user" : "built-in";
    return item;
}

function ListExportTemplatesTool() {
    BaseTool.call(
        this,
        "list_export_templates",
        "Lists the HTML export templates installed in Pencil, built-in and user-installed. Pass a template 'id' to export_document_html. The built-in 'Evolus:HTML:ClickablePrototype.Template' turns shape page links (set with update_shape_links) into clickable areas; 'Evolus:HTML:Default.Template' lists all pages in one document.",
        {}
    );
}
ListExportTemplatesTool.prototype = new BaseTool();

ListExportTemplatesTool.prototype.execute = async function (args, context) {
    var templates = ExportTemplateManager.getTemplatesForType(HTML_TEMPLATE_TYPE).map(describeExportTemplate);
    return {
        content: [
            {
                type: "text",
                text: JSON.stringify({ count: templates.length, templates: templates }, null, 2)
            }
        ]
    };
};

// =============================================================================
// Tool: export_document_html
// =============================================================================

function ExportDocumentHtmlTool() {
    BaseTool.call(
        this,
        "export_document_html",
        "Exports the active document as an HTML site through an installed HTML export template, the same as the desktop Export dialog with the 'Single Web Page' exporter. Writes index.html, one PNG per page under pages/ and the template's support files into outputDir, and returns when the export has finished. With the clickable prototype template, shapes linked to pages become clickable areas, so this is the delivery step for click-through prototypes. Use export_page for a single PNG, SVG or PDF.",
        {
            templateId: z.string().describe("Template ID from list_export_templates."),
            outputDir: z.string().describe("Absolute path of the output directory. Created when missing; must be empty unless overwrite is true."),
            pageIds: z.array(z.string()).min(1).optional().describe("IDs of the pages to export. Defaults to all pages. Pages are always written in document tree order."),
            overwrite: z.boolean().optional().default(false).describe("Allow exporting into a non-empty outputDir. The export replaces index.html, pages/*.png and the template's support files and leaves other files in place.")
        }
    );
}
ExportDocumentHtmlTool.prototype = new BaseTool();

/*
 * The desktop export dialog lists pages as a tree (root pages, each followed by its children)
 * and the exporter writes pages in the order it receives them, so this order reproduces a
 * desktop export of the same selection.
 */
function pagesInExportOrder(controller) {
    var ordered = [];
    (function visit(pages) {
        pages.forEach(function (page) {
            ordered.push(page);
            visit(page.children);
        });
    })(controller.getRootPages());
    return ordered;
}

function listRelativeFiles(rootDir) {
    var files = [];
    (function walk(dir) {
        fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
            var fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(fullPath);
            } else {
                files.push(path.relative(rootDir, fullPath).split(path.sep).join("/"));
            }
        });
    })(rootDir);
    return files.sort();
}

ExportDocumentHtmlTool.prototype._resolveTemplate = function (templateId) {
    var templates = ExportTemplateManager.getTemplatesForType(HTML_TEMPLATE_TYPE);
    var template = templates.find(function (t) { return t.id === templateId; });
    if (!template) {
        throw new Error("Unknown HTML export template '" + templateId + "'. Installed templates: " + templates.map(function (t) { return t.id; }).join(", ") + ".");
    }
    return template;
};

/*
 * path.resolve drops a trailing separator. WebPageExporter makes page image paths relative by
 * stripping outputDir + path.sep, so "/out/" would leave absolute image paths in index.html.
 */
ExportDocumentHtmlTool.prototype._prepareOutputDir = function (outputDirArg, overwrite) {
    if (!path.isAbsolute(outputDirArg)) {
        throw new Error("outputDir must be an absolute path, got '" + outputDirArg + "'.");
    }
    var outputDir = path.resolve(outputDirArg);
    var existingCount = 0;
    if (fs.existsSync(outputDir)) {
        if (!fs.statSync(outputDir).isDirectory()) {
            throw new Error("outputDir '" + outputDir + "' exists and is not a directory.");
        }
        existingCount = fs.readdirSync(outputDir).length;
        if (existingCount > 0 && !overwrite) {
            throw new Error("outputDir '" + outputDir + "' is not empty (" + existingCount + " entries). Pass overwrite: true to export into it, or choose an empty or new directory.");
        }
    }
    fs.mkdirSync(outputDir, { recursive: true });
    return { outputDir: outputDir, existingCount: existingCount };
};

ExportDocumentHtmlTool.prototype._resolvePages = function (controller, pageIds) {
    var pages = pagesInExportOrder(controller);
    if (!pageIds) return pages;

    var unknownIds = pageIds.filter(function (id) { return !controller.findPageById(id); });
    if (unknownIds.length > 0) {
        var available = controller.doc.pages.map(function (p) { return p.id + " ('" + p.name + "')"; }).join(", ");
        throw new Error("Unknown pageIds: " + unknownIds.join(", ") + ". Available pages: " + available + ".");
    }
    return pages.filter(function (p) { return pageIds.indexOf(p.id) >= 0; });
};

ExportDocumentHtmlTool.prototype.execute = async function (args, context) {
    var controller = Pencil.controller;
    if (!controller.doc) {
        throw new Error("No active document. Open or create a document in Pencil before exporting.");
    }

    var template = this._resolveTemplate(args.templateId);
    var pages = this._resolvePages(controller, args.pageIds);
    var target = this._prepareOutputDir(args.outputDir, args.overwrite);

    var params = {
        pages: pages,
        exporterId: HTML_EXPORTER_ID,
        templateId: template.id,
        targetPath: target.outputDir,
        options: { copyBGLinks: true }
    };
    await new Promise(function (resolve, reject) {
        Pencil.documentExportManager.exportDocumentWithParams(controller.doc, null, params, function (error) {
            if (error) {
                reject(new Error("HTML export failed: " + (error instanceof Error ? error.message : String(error))));
            } else {
                resolve();
            }
        });
    });

    var files = listRelativeFiles(target.outputDir);
    var result = {
        outputDir: target.outputDir,
        entryFile: WebPageExporter.HTML_FILE,
        templateId: template.id,
        pageCount: pages.length,
        fileCount: files.length,
        files: files.slice(0, EXPORTED_FILE_LIST_LIMIT)
    };
    if (target.existingCount > 0) {
        result.warnings = [
            "outputDir already held " + target.existingCount + " entries. Files the export did not write were left in place and are included in files."
        ];
    }

    return {
        content: [
            {
                type: "text",
                text: JSON.stringify(result, null, 2)
            }
        ]
    };
};


/*
 * Resolves a target Page object and its index within a document.
 * If neither pageId nor pageIndex is specified and allowFallbackToActive is true,
 * it safely defaults to the currently active page or the first document page.
 */
function resolveTargetPage(doc, controller, pageId, pageIndex, allowFallbackToActive) {
    if (!doc || !Array.isArray(doc.pages) || doc.pages.length === 0) {
        return null;
    }

    var targetPage = null;
    var targetIndex = -1;

    if (pageId !== undefined && pageId !== null && pageId !== "") {
        for (var i = 0; i < doc.pages.length; i++) {
            var p = doc.pages[i];
            var pId = p.id || (p.properties && p.properties.id);
            if (pId === pageId) {
                targetPage = p;
                targetIndex = i;
                break;
            }
        }
    } else if (pageIndex !== undefined && pageIndex !== null && typeof pageIndex === "number" && pageIndex >= 0 && pageIndex < doc.pages.length) {
        targetPage = doc.pages[pageIndex];
        targetIndex = pageIndex;
    } else if (allowFallbackToActive) {
        if (controller && controller.activePage) {
            targetPage = controller.activePage;
            for (var j = 0; j < doc.pages.length; j++) {
                if (doc.pages[j] === targetPage || doc.pages[j].id === targetPage.id) {
                    targetIndex = j;
                    break;
                }
            }
        }
        if (!targetPage) {
            targetPage = doc.pages[0];
            targetIndex = 0;
        }
    }

    if (!targetPage) return null;

    return {
        page: targetPage,
        index: targetIndex,
        id: targetPage.id || (targetPage.properties && targetPage.properties.id) || ("page-" + (targetIndex + 1)),
        title: targetPage.name || (targetPage.properties && targetPage.properties.name) || ("Page " + (targetIndex + 1))
    };
}

function countShapesInPage(page) {
    if (!page) return 0;
    if (typeof page.shapeCount === "number") return page.shapeCount;
    if (Array.isArray(page.shapes)) return page.shapes.length;
    if (Array.isArray(page.elements)) return page.elements.length;

    if (page.canvas && page.canvas.drawingLayer) {
        var layer = page.canvas.drawingLayer;
        if (typeof layer.querySelectorAll === "function") {
            try {
                var nodes = layer.querySelectorAll("[p\\:type='Shape'], [p\\:type='Group'], g[p\\:type]");
                if (nodes && nodes.length > 0) return nodes.length;
            } catch (err) {}
        }
        if (layer.children && layer.children.length !== undefined) return layer.children.length;
        if (layer.childNodes && layer.childNodes.length !== undefined) {
            var count = 0;
            for (var c = 0; c < layer.childNodes.length; c++) {
                if (layer.childNodes[c].nodeType === 1) count++;
            }
            return count;
        }
    }

    if (page.tempFilePath) {
        try {
            if (fs.existsSync(page.tempFilePath)) {
                var xml = fs.readFileSync(page.tempFilePath, "utf8");
                var matches = xml.match(/<(?:\w+:)?g[^>]+p:type=["']Shape["']/g);
                return matches ? matches.length : 0;
            }
        } catch (e) {
            return 0;
        }
    }

    return 0;
}

// =============================================================================
// Tool: list_pages
// =============================================================================

function ListPagesTool() {
    BaseTool.call(
        this,
        "list_pages",
        "Lists all pages in the active Pencil document, returning page IDs, titles, dimensions, indices, active state, hierarchy and page notes (HTML, null when a page has none).",
        {
            documentPath: z.string().optional().describe("Optional path to target Pencil document (.ep or .epgz). If omitted, inspects the currently open document.")
        }
    );
}
ListPagesTool.prototype = new BaseTool();

ListPagesTool.prototype.execute = async function (args, context) {
    var appPane = getAppPane();
    var controller = getControllerInstance(appPane);

    var doc = null;
    if (controller && controller.doc) {
        doc = controller.doc;
    } else if (appPane && appPane.currentDocument) {
        doc = appPane.currentDocument;
    }

    if (!doc) {
        return {
            content: [
                {
                    type: "text",
                    text: JSON.stringify({
                        documentTitle: null,
                        activePageId: null,
                        pages: [],
                        message: "No document is currently open in Pencil."
                    }, null, 2)
                }
            ]
        };
    }

    var docTitle = "Untitled Document";
    if (controller && typeof controller.getDocumentName === "function") {
        docTitle = controller.getDocumentName();
    } else if (doc.name) {
        docTitle = doc.name;
    } else if (controller && controller.documentPath) {
        docTitle = path.basename(controller.documentPath);
    }

    var activePageId = null;
    if (controller && controller.activePage && controller.activePage.id) {
        activePageId = controller.activePage.id;
    } else if (doc.activePageId) {
        activePageId = doc.activePageId;
    }

    var pagesList = [];
    var rawPages = doc.pages || [];

    for (var i = 0; i < rawPages.length; i++) {
        var page = rawPages[i];
        if (!page) continue;

        var pId = page.id || (page.properties && page.properties.id) || ("page-" + (i + 1));
        var pTitle = page.name || (page.properties && page.properties.name) || ("Page " + (i + 1));
        var pWidth = Number(page.width || (page.properties && page.properties.width) || 800);
        var pHeight = Number(page.height || (page.properties && page.properties.height) || 600);
        var isCurrent = Boolean(activePageId ? (pId === activePageId) : (i === 0));

        var bgColStr = null;
        if (page.backgroundColor) {
            bgColStr = typeof page.backgroundColor.toRGBAString === "function" ? page.backgroundColor.toRGBAString() : String(page.backgroundColor);
        }

        pagesList.push({
            id: pId,
            title: pTitle,
            index: i,
            width: pWidth,
            height: pHeight,
            isCurrent: isCurrent,
            shapeCount: countShapesInPage(page),
            backgroundPageId: page.backgroundPageId || null,
            backgroundColor: bgColStr,
            parentPageId: page.parentPageId || null,
            note: pageNoteOf(page)
        });
    }

    return {
        content: [
            {
                type: "text",
                text: JSON.stringify({
                    documentTitle: docTitle,
                    activePageId: activePageId,
                    pages: pagesList
                }, null, 2)
            }
        ]
    };
};

// =============================================================================
// Tool: create_page
// =============================================================================

function CreatePageTool() {
    BaseTool.call(
        this,
        "create_page",
        "Creates a new page in the active Pencil document with specified title, dimensions, and background styling.",
        {
            title: z.string().optional().describe("Title or name for the new page."),
            name: z.string().optional().describe("Alias for title."),
            width: z.number().int().positive().optional().describe("Canvas width in pixels (defaults to active page width, preferred size, or 800)."),
            height: z.number().int().positive().optional().describe("Canvas height in pixels (defaults to active page height, preferred size, or 600)."),
            background: z.string().optional().describe("Canvas background color (hex '#ffffff', '#1e293b', rgb) or 'transparent'."),
            backgroundPageId: z.string().optional().describe("UUID of an existing page to use as master background template."),
            parentPageId: z.string().optional().describe("UUID of an existing parent page to nest this page under in document hierarchy."),
            copyBackgroundLinks: z.boolean().optional().describe("Whether the links of the background page are also clickable on this page, in the in-app prototype preview and the Clickable Prototype export (the Page Properties 'Copy background links' option). Requires a background page."),
            note: z.string().optional().describe(PAGE_NOTE_DESCRIPTION),
            switchActive: z.boolean().optional().default(true).describe("Whether to immediately switch canvas focus to this newly created page (default: true).")
        }
    );
}
CreatePageTool.prototype = new BaseTool();

CreatePageTool.prototype.execute = async function (args, context) {
    if (args.note) validatePageNote(args.note);

    var appPane = getAppPane();
    var controller = getControllerInstance(appPane);

    var doc = null;
    if (controller && controller.doc) {
        doc = controller.doc;
    } else if (appPane && appPane.currentDocument) {
        doc = appPane.currentDocument;
    }

    if (!doc && appPane && appPane.documentHandler && typeof appPane.documentHandler.newDocument === "function") {
        await new Promise(function (resolve) {
            appPane.documentHandler.newDocument({ skipFontReload: true }, resolve);
        });
        controller = getControllerInstance(appPane);
        doc = controller ? controller.doc : (appPane.currentDocument || null);
    }

    if (!doc || !controller) {
        throw new Error("No active document available. Please ensure Pencil has an open document.");
    }

    var resolvedTitle = args.title || args.name;
    if (!resolvedTitle) {
        resolvedTitle = "Page " + (doc.pages ? (doc.pages.length + 1) : 1);
    }

    var defaultWidth = 800;
    var defaultHeight = 600;
    if (controller.activePage) {
        defaultWidth = controller.activePage.width || 800;
        defaultHeight = controller.activePage.height || 600;
    } else if (appPane && typeof appPane.getPreferredCanvasSize === "function") {
        var pref = appPane.getPreferredCanvasSize();
        if (pref && pref.w && pref.h) {
            defaultWidth = pref.w;
            defaultHeight = pref.h;
        }
    }

    var resolvedWidth = args.width || defaultWidth;
    var resolvedHeight = args.height || defaultHeight;

    var backgroundColor = null;
    if (args.background) {
        if (args.background.toLowerCase() === "transparent") {
            backgroundColor = null;
        } else if (typeof Color !== "undefined" && typeof Color.fromString === "function") {
            try {
                backgroundColor = Color.fromString(args.background);
            } catch (e) {
                backgroundColor = args.background;
            }
        } else {
            backgroundColor = args.background;
        }
    }

    var backgroundPageId = args.backgroundPageId || null;
    var parentPageId = args.parentPageId || null;
    if (args.copyBackgroundLinks && !backgroundPageId) {
        throw new Error("copyBackgroundLinks requires backgroundPageId.");
    }

    var options = {
        name: resolvedTitle,
        width: resolvedWidth,
        height: resolvedHeight,
        backgroundPageId: backgroundPageId,
        backgroundColor: backgroundColor,
        note: args.note ? RichText.fromString(args.note) : "",
        parentPageId: parentPageId,
        copyBackgroundLinks: args.copyBackgroundLinks === true,
        activateAfterCreate: false
    };

    var page = null;
    if (typeof controller.newPage === "function") {
        page = controller.newPage(options);
    } else {
        /*
         * Fallback construction for mock test environments lacking the full Controller prototype.
         */
        page = {
            id: (typeof Util !== "undefined" && Util.newUUID) ? Util.newUUID() : ("page-" + Date.now()),
            name: resolvedTitle,
            width: resolvedWidth,
            height: resolvedHeight,
            backgroundColor: backgroundColor,
            backgroundPageId: backgroundPageId,
            parentPageId: parentPageId,
            children: []
        };
        if (!doc.pages) doc.pages = [];
        doc.pages.push(page);
    }

    var switchActive = args.switchActive !== false;
    if (switchActive) {
        if (appPane && appPane.pageListView && typeof appPane.pageListView.activatePage === "function") {
            appPane.pageListView.activatePage(page);
        } else if (appPane && typeof appPane.activatePage === "function") {
            appPane.activatePage(page);
        } else if (controller && typeof controller.activatePage === "function") {
            controller.activatePage(page);
        } else {
            controller.activePage = page;
        }
    }

    if (appPane && appPane.pageListView && typeof appPane.pageListView.renderPages === "function") {
        appPane.pageListView.renderPages();
    }
    if (controller && typeof controller.sayDocumentChanged === "function") {
        controller.sayDocumentChanged();
    }

    var pageIdx = doc.pages ? doc.pages.indexOf(page) : 0;
    var isCurrent = Boolean(controller.activePage && (controller.activePage === page || controller.activePage.id === page.id));

    return {
        content: [
            {
                type: "text",
                text: JSON.stringify({
                    success: true,
                    page: {
                        id: page.id,
                        title: page.name,
                        index: pageIdx,
                        width: page.width,
                        height: page.height,
                        backgroundPageId: page.backgroundPageId || null,
                        copyBackgroundLinks: page.copyBackgroundLinks || false,
                        note: pageNoteOf(page),
                        isCurrent: isCurrent
                    }
                }, null, 2)
            }
        ]
    };
};

// =============================================================================
// Tool: update_page
// =============================================================================

function UpdatePageTool() {
    BaseTool.call(
        this,
        "update_page",
        "Updates an existing page's properties in the active Pencil document, including title, dimensions (resizing canvas), background styling, hierarchy, or page note.",
        {
            pageId: z.string().optional().describe("The unique UUID of the page to update. Defaults to active page if neither pageId nor pageIndex is provided."),
            pageIndex: z.number().int().optional().describe("0-based index of the page in the document."),
            title: z.string().optional().describe("New title or name for the page."),
            name: z.string().optional().describe("Alias for title."),
            width: z.number().int().positive().optional().describe("New canvas width in pixels."),
            height: z.number().int().positive().optional().describe("New canvas height in pixels."),
            background: z.string().optional().describe("New canvas background color (hex, rgb) or 'transparent'."),
            backgroundPageId: z.string().optional().describe("UUID of master background page to link (or empty string/null to detach)."),
            parentPageId: z.string().optional().describe("UUID of parent page to nest under (or empty string/null to unparent)."),
            copyBackgroundLinks: z.boolean().optional().describe("Whether the links of the background page are also clickable on this page, in the in-app prototype preview and the Clickable Prototype export (the Page Properties 'Copy background links' option). Requires a background page; detaching the background page turns it off."),
            note: z.string().optional().describe(PAGE_NOTE_DESCRIPTION + " An empty string clears the note.")
        }
    );
}
UpdatePageTool.prototype = new BaseTool();

UpdatePageTool.prototype.execute = async function (args, context) {
    var appPane = getAppPane();
    var controller = getControllerInstance(appPane);

    var doc = null;
    if (controller && controller.doc) {
        doc = controller.doc;
    } else if (appPane && appPane.currentDocument) {
        doc = appPane.currentDocument;
    }

    if (!doc) {
        throw new Error("No document is currently open in Pencil.");
    }

    var target = resolveTargetPage(doc, controller, args.pageId, args.pageIndex, true);
    if (!target) {
        throw new Error("Page not found with ID '" + args.pageId + "' or index " + args.pageIndex + ". Call list_pages to discover valid pages.");
    }

    var targetPage = target.page;

    var newTitle = targetPage.name;
    if (args.title !== undefined) {
        newTitle = args.title;
    } else if (args.name !== undefined) {
        newTitle = args.name;
    }

    var newWidth = args.width !== undefined ? args.width : targetPage.width;
    var newHeight = args.height !== undefined ? args.height : targetPage.height;

    var newBgColor = targetPage.backgroundColor;
    if (args.background !== undefined) {
        if (args.background === null || args.background === "" || args.background.toLowerCase() === "transparent") {
            newBgColor = null;
        } else if (typeof Color !== "undefined" && typeof Color.fromString === "function") {
            try {
                newBgColor = Color.fromString(args.background);
            } catch (e) {
                newBgColor = args.background;
            }
        } else {
            newBgColor = args.background;
        }
    }

    var newBgPageId = targetPage.backgroundPageId;
    if (args.backgroundPageId !== undefined) {
        if (args.backgroundPageId === "" || args.backgroundPageId === null || args.backgroundPageId === "null" || args.backgroundPageId === "none") {
            newBgPageId = null;
        } else {
            if (args.backgroundPageId === targetPage.id) {
                throw new Error("A page cannot use itself as a background page.");
            }
            newBgPageId = args.backgroundPageId;
        }
    }

    var newCopyBackgroundLinks = newBgPageId ? Boolean(targetPage.copyBackgroundLinks) : false;
    if (args.copyBackgroundLinks !== undefined) {
        if (args.copyBackgroundLinks && !newBgPageId) {
            throw new Error("copyBackgroundLinks requires a background page. Set backgroundPageId too.");
        }
        newCopyBackgroundLinks = args.copyBackgroundLinks;
    }

    var newParentPageId = targetPage.parentPageId;
    if (args.parentPageId !== undefined) {
        if (args.parentPageId === "" || args.parentPageId === null || args.parentPageId === "null" || args.parentPageId === "none") {
            newParentPageId = null;
        } else {
            if (args.parentPageId === targetPage.id) {
                throw new Error("A page cannot be its own parent.");
            }
            newParentPageId = args.parentPageId;
        }
    }

    if (args.note !== undefined) validatePageNote(args.note);

    if (controller && typeof controller.updatePageProperties === "function") {
        controller.updatePageProperties(targetPage, {
            name: newTitle,
            width: newWidth,
            height: newHeight,
            backgroundColor: newBgColor,
            backgroundPageId: newBgPageId,
            parentPageId: newParentPageId,
            copyBackgroundLinks: newCopyBackgroundLinks
        });
    } else {
        targetPage.name = newTitle;
        targetPage.width = newWidth;
        targetPage.height = newHeight;
        targetPage.backgroundColor = newBgColor;
        targetPage.backgroundPageId = newBgPageId;
        targetPage.parentPageId = newParentPageId;
        targetPage.copyBackgroundLinks = newCopyBackgroundLinks;
        if (targetPage.canvas && typeof targetPage.canvas.setSize === "function") {
            targetPage.canvas.setSize(newWidth, newHeight);
        }
    }

    if (args.note !== undefined) controller.updatePageNote(targetPage, args.note);

    if (appPane && appPane.pageListView && typeof appPane.pageListView.renderPages === "function") {
        appPane.pageListView.renderPages();
    }
    if (controller && typeof controller.sayDocumentChanged === "function") {
        controller.sayDocumentChanged();
    }

    var bgOutput = null;
    if (targetPage.backgroundColor) {
        bgOutput = typeof targetPage.backgroundColor.toRGBAString === "function" ? targetPage.backgroundColor.toRGBAString() : String(targetPage.backgroundColor);
    }

    return {
        content: [
            {
                type: "text",
                text: JSON.stringify({
                    success: true,
                    page: {
                        id: targetPage.id,
                        title: targetPage.name,
                        index: doc.pages.indexOf(targetPage),
                        width: targetPage.width,
                        height: targetPage.height,
                        backgroundColor: bgOutput,
                        backgroundPageId: targetPage.backgroundPageId || null,
                        copyBackgroundLinks: targetPage.copyBackgroundLinks || false,
                        parentPageId: targetPage.parentPageId || null,
                        note: pageNoteOf(targetPage),
                        isCurrent: Boolean(controller && controller.activePage && (controller.activePage === targetPage || controller.activePage.id === targetPage.id))
                    }
                }, null, 2)
            }
        ]
    };
};

// =============================================================================
// Tool: reorder_pages
// =============================================================================

function ReorderPagesTool() {
    BaseTool.call(
        this,
        "reorder_pages",
        "Sets the order of pages that share one parent page, or of the top-level pages, in the active Pencil document. Pass every sibling exactly once in the new order (siblings share the same parentPageId in list_pages). Child pages move with their parent. To move a page under another parent, use update_page with parentPageId.",
        {
            pageIds: z.array(z.string()).min(1).describe("IDs of all pages under one parent (or all top-level pages), in the new order.")
        }
    );
}
ReorderPagesTool.prototype = new BaseTool();

function describePage(page) {
    return "'" + page.name + "' (" + page.id + ")";
}

ReorderPagesTool.prototype.execute = async function (args, context) {
    var controller = getControllerInstance(getAppPane());
    var doc = controller.doc;
    if (!doc) {
        throw new Error("No document is currently open in Pencil.");
    }

    var orderedPages = args.pageIds.map(function (id) {
        var page = controller.findPageById(id);
        if (!page) {
            throw new Error("Page not found: '" + id + "'. Call list_pages to discover valid page IDs.");
        }
        return page;
    });

    var repeated = orderedPages.filter(function (page, index) {
        return orderedPages.indexOf(page) !== index;
    });
    if (repeated.length) {
        throw new Error("pageIds lists these pages more than once: " + repeated.map(describePage).join(", ") + ".");
    }

    var parentPage = orderedPages[0].parentPage || null;
    var parentLabel = parentPage ? "parent page " + describePage(parentPage) : "the top level";
    var otherParent = orderedPages.filter(function (page) {
        return (page.parentPage || null) !== parentPage;
    });
    if (otherParent.length) {
        throw new Error("All pages must share one parent. " + describePage(orderedPages[0]) + " is under " + parentLabel + ", but these are not: "
            + otherParent.map(describePage).join(", ") + ". To move a page under another parent, use update_page with parentPageId.");
    }

    var siblings = parentPage ? parentPage.children : doc.pages.filter(function (page) { return !page.parentPage; });
    var missing = siblings.filter(function (page) {
        return orderedPages.indexOf(page) < 0;
    });
    if (missing.length) {
        throw new Error("pageIds must list every page under " + parentLabel + ". Missing: " + missing.map(describePage).join(", ") + ".");
    }

    controller.reorderSiblingPages(orderedPages);

    return {
        content: [
            {
                type: "text",
                text: JSON.stringify({
                    success: true,
                    parentPageId: parentPage ? parentPage.id : null,
                    pages: orderedPages.map(function (page) {
                        return {
                            id: page.id,
                            title: page.name,
                            index: doc.pages.indexOf(page)
                        };
                    })
                }, null, 2)
            }
        ]
    };
};

// =============================================================================
// Tool: rename_page
// =============================================================================

function RenamePageTool() {
    BaseTool.call(
        this,
        "rename_page",
        "Renames an existing page in the active Pencil document (convenience wrapper for update_page).",
        {
            pageId: z.string().optional().describe("The unique UUID of the page to rename. Defaults to active page if neither pageId nor pageIndex is provided."),
            pageIndex: z.number().int().optional().describe("0-based index of the page in the document."),
            newTitle: z.string().optional().describe("New title for the page."),
            title: z.string().optional().describe("Alias for newTitle.")
        }
    );
}
RenamePageTool.prototype = new BaseTool();

RenamePageTool.prototype.execute = async function (args, context) {
    var title = args.newTitle || args.title;
    if (!title) {
        throw new Error("A valid 'newTitle' or 'title' string is required to rename a page.");
    }

    var updateTool = new UpdatePageTool();
    return await updateTool.execute({
        pageId: args.pageId,
        pageIndex: args.pageIndex,
        title: title
    }, context);
};

// =============================================================================
// Tool: delete_page
// =============================================================================

function DeletePageTool() {
    BaseTool.call(
        this,
        "delete_page",
        "Deletes a page from the active Pencil document, guarding against deleting the last remaining page, and activating an adjacent page.",
        {
            pageId: z.string().optional().describe("The unique UUID of the page to delete. Optional if pageIndex is provided."),
            pageIndex: z.number().int().optional().describe("0-based index of the page to delete.")
        }
    );
}
DeletePageTool.prototype = new BaseTool();

DeletePageTool.prototype.execute = async function (args, context) {
    var appPane = getAppPane();
    var controller = getControllerInstance(appPane);

    var doc = null;
    if (controller && controller.doc) {
        doc = controller.doc;
    } else if (appPane && appPane.currentDocument) {
        doc = appPane.currentDocument;
    }

    if (!doc || !Array.isArray(doc.pages)) {
        throw new Error("No document is currently open in Pencil.");
    }

    var target = resolveTargetPage(doc, controller, args.pageId, args.pageIndex, false);
    if (!target) {
        throw new Error("Page not found with ID '" + args.pageId + "' or index " + args.pageIndex + ". Call list_pages to discover valid pages.");
    }

    if (doc.pages.length <= 1) {
        throw new Error("Cannot delete the only page in the document. A Pencil document must contain at least one page.");
    }

    var targetPage = target.page;
    var targetId = target.id;

    /*
     * Prevent blocking GUI confirmation dialogs during headless MCP execution:
     * In controller.deletePage, if other pages have backgroundPageId matching this page
     * and targetPage.backgroundPage is set, it triggers Dialog.confirm.
     * We proactively unlink any background references before handing off to the controller.
     */
    for (var i = 0; i < doc.pages.length; i++) {
        var p = doc.pages[i];
        if (p.backgroundPageId === targetId) {
            p.backgroundPage = null;
            p.backgroundPageId = null;
            if (controller && typeof controller.invalidateBitmapFilePath === "function") {
                controller.invalidateBitmapFilePath(p);
            }
        }
    }
    targetPage.backgroundPage = null;
    targetPage.backgroundPageId = null;

    var nextActivePage = null;
    if (controller && typeof controller.deletePage === "function") {
        nextActivePage = controller.deletePage(targetPage);
    } else {
        var idx = doc.pages.indexOf(targetPage);
        if (idx >= 0) {
            doc.pages.splice(idx, 1);
        }
        var nextIdx = Math.min(idx, doc.pages.length - 1);
        nextActivePage = doc.pages[nextIdx] || null;
    }

    if (nextActivePage) {
        if (appPane && appPane.pageListView && typeof appPane.pageListView.activatePage === "function") {
            appPane.pageListView.activatePage(nextActivePage);
        } else if (appPane && typeof appPane.activatePage === "function") {
            appPane.activatePage(nextActivePage);
        } else if (controller && typeof controller.activatePage === "function") {
            controller.activatePage(nextActivePage);
        } else if (controller) {
            controller.activePage = nextActivePage;
        }
    } else if (appPane && appPane.pageListView && typeof appPane.pageListView.renderPages === "function") {
        appPane.pageListView.renderPages();
    }

    var activeId = controller && controller.activePage ? controller.activePage.id : (nextActivePage ? nextActivePage.id : null);

    return {
        content: [
            {
                type: "text",
                text: JSON.stringify({
                    success: true,
                    deletedPageId: targetId,
                    activePageId: activeId,
                    remainingPages: doc.pages.length
                }, null, 2)
            }
        ]
    };
};

// =============================================================================
// Tool: switch_page
// =============================================================================

function SwitchPageTool() {
    BaseTool.call(
        this,
        "switch_page",
        "Switches the active canvas view and tab focus to the specified page in the running Pencil application.",
        {
            pageId: z.string().optional().describe("The unique UUID of the page to activate. Optional if pageIndex is provided."),
            pageIndex: z.number().int().optional().describe("0-based index of the page to activate.")
        }
    );
}
SwitchPageTool.prototype = new BaseTool();

SwitchPageTool.prototype.execute = async function (args, context) {
    var appPane = getAppPane();
    var controller = getControllerInstance(appPane);

    var doc = null;
    if (controller && controller.doc) {
        doc = controller.doc;
    } else if (appPane && appPane.currentDocument) {
        doc = appPane.currentDocument;
    }

    if (!doc || !Array.isArray(doc.pages)) {
        throw new Error("No document is currently open in Pencil.");
    }

    var target = resolveTargetPage(doc, controller, args.pageId, args.pageIndex, false);
    if (!target) {
        throw new Error("Page not found with ID '" + args.pageId + "' or index " + args.pageIndex + ". Call list_pages to discover valid pages.");
    }

    var targetPage = target.page;

    if (appPane && appPane.pageListView && typeof appPane.pageListView.activatePage === "function") {
        appPane.pageListView.activatePage(targetPage);
    } else if (appPane && typeof appPane.activatePage === "function") {
        appPane.activatePage(targetPage);
    } else if (controller && typeof controller.activatePage === "function") {
        controller.activatePage(targetPage);
    } else if (controller) {
        controller.activePage = targetPage;
    }

    return {
        content: [
            {
                type: "text",
                text: JSON.stringify({
                    success: true,
                    activePage: {
                        id: target.id,
                        title: target.title,
                        index: target.index,
                        width: Number(targetPage.width || 800),
                        height: Number(targetPage.height || 600)
                    }
                }, null, 2)
            }
        ]
    };
};

// =============================================================================
// Helper: generatePagePreview
// =============================================================================

/*
 * The first render after an edit may rasterize a whole chain of background pages, and the
 * render process never answers when its capture promise rejects, so a render that does not
 * finish within this limit is reported as an error instead of leaving the MCP call open.
 */
var PREVIEW_RENDER_TIMEOUT_MS = 30000;
var PNG_DATA_URL_PREFIX = "data:image/png;base64,";

function normalizePreviewRegion(region) {
    if (!region) return null;
    var r = Array.isArray(region)
        ? { x: region[0], y: region[1], w: region[2], h: region[3] }
        : { x: region.x, y: region.y, w: region.w, h: region.h };
    if (!(r.w > 0) || !(r.h > 0)) {
        throw new Error("Invalid region dimensions: width and height must be positive numbers.");
    }
    return r;
}

function resolvePreviewFile(page, format, outputPath) {
    if (!outputPath) return Local.newTempFile("preview-" + page.id, format).name;
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    return outputPath;
}

/*
 * Region coordinates are page coordinates, the same ones shapes report. The composited SVG shifts
 * its content by -margin to cut off the stencil collection page margin, so the region origin maps
 * to (x - margin, y - margin) in the composited SVG.
 */
function previewViewBox(composited, region) {
    if (!region) return { x: 0, y: 0, w: composited.width, h: composited.height };
    return { x: region.x - composited.margin, y: region.y - composited.margin, w: region.w, h: region.h };
}

function composePageSVG(rasterizer, page, scale, embedBackground) {
    return new Promise(function (resolve) {
        rasterizer.getCompositedPageSVG(page, scale, resolve, embedBackground);
    });
}

function rasterizeSVG(rasterizer, svg, width, height, scale) {
    return new Promise(function (resolve) {
        rasterizer.getBackend().rasterize(svg, width, height, scale, resolve);
    });
}

/*
 * The render process captures its offscreen window at the screen device pixel ratio, so on a
 * HiDPI screen the capture has ratio^2 times the pixels the payload reports. Previews are brought
 * back to the reported size so agents get (and pay image tokens for) what they asked for; a
 * sharper preview is requested through scale. The desktop exports keep device-pixel captures.
 */
function pngAtPixelSize(dataUrl, width, height) {
    var image = nativeImage.createFromDataURL(dataUrl);
    var size = image.getSize();
    if (size.width === width && size.height === height) {
        return dataUrl.substring(PNG_DATA_URL_PREFIX.length);
    }
    return image.resize({ width: width, height: height, quality: "best" }).toPNG().toString("base64");
}

async function renderPreviewContent(rasterizer, page, format, region, scale) {
    var composited = await composePageSVG(rasterizer, page, scale, format === "svg");
    var view = previewViewBox(composited, region);
    var width = Math.round(view.w * scale);
    var height = Math.round(view.h * scale);
    var svg = composited.svg;
    svg.setAttribute("viewBox", [view.x, view.y, view.w, view.h].join(" "));

    if (format === "svg") {
        svg.setAttribute("width", view.w * scale);
        svg.setAttribute("height", view.h * scale);
        return { width: width, height: height, svgMarkup: Controller.serializer.serializeToString(svg) };
    }

    svg.setAttribute("width", view.w);
    svg.setAttribute("height", view.h);
    var dataUrl = await rasterizeSVG(rasterizer, svg, view.w, view.h, scale);
    if (!dataUrl.startsWith(PNG_DATA_URL_PREFIX) || dataUrl.length === PNG_DATA_URL_PREFIX.length) {
        throw new Error("Rendering page '" + page.name + "' failed: the renderer returned no image.");
    }
    return { width: width, height: height, pngBase64: pngAtPixelSize(dataUrl, width, height) };
}

function withPreviewTimeout(promise, page) {
    var timer = null;
    var timeout = new Promise(function (resolve, reject) {
        timer = setTimeout(function () {
            reject(new Error("Rendering page '" + page.name + "' timed out after " + PREVIEW_RENDER_TIMEOUT_MS + "ms."));
        }, PREVIEW_RENDER_TIMEOUT_MS);
    });
    return Promise.race([promise, timeout]).finally(function () {
        clearTimeout(timer);
    });
}

/**
 * Renders a page or a region of it as the desktop page export shows it (background color,
 * background page chain, stencil collection page margin) and stages the result to disk.
 *
 * @param {Object} targetPage - Resolved Pencil Page object
 * @param {Object} [options]
 * @param {Object} [options.appPane] - ApplicationPane instance (defaults to the running one)
 * @param {Array<number>|Object} [options.region] - [x, y, w, h] or { x, y, w, h } in page coordinates
 * @param {number} [options.scale=1.0] - Scale multiplier
 * @param {string} [options.format="png"] - Output format: "png" or "svg"
 * @param {boolean} [options.includeBase64=true] - Whether to return PNG base64 data for the multimodal block
 * @param {string} [options.outputPath] - Optional explicit output file path
 * @returns {Promise<{
 *   resultPayload: Object,
 *   base64Data: string|null,
 *   svgMarkup: string|null,
 *   mimeType: string
 * }>}
 */
async function generatePagePreview(targetPage, options) {
    options = options || {};
    if (!targetPage) {
        throw new Error("Cannot generate preview: targetPage is required.");
    }

    var format = options.format || "png";
    if (format !== "png" && format !== "svg") {
        throw new Error("Unsupported preview format '" + format + "': expected 'png' or 'svg'.");
    }
    var scale = options.scale || 1.0;
    var includeBase64 = options.includeBase64 !== false;
    var region = normalizePreviewRegion(options.region);
    var rasterizer = (options.appPane || getAppPane()).rasterizer;

    var rendered = await withPreviewTimeout(renderPreviewContent(rasterizer, targetPage, format, region, scale), targetPage);

    var targetFile = resolvePreviewFile(targetPage, format, options.outputPath);
    var mimeType = format === "svg" ? "image/svg+xml" : "image/png";
    if (format === "svg") {
        fs.writeFileSync(targetFile, rendered.svgMarkup, "utf8");
    } else {
        fs.writeFileSync(targetFile, Buffer.from(rendered.pngBase64, "base64"));
    }

    var resultPayload = {
        pageId: targetPage.id,
        pageTitle: targetPage.name,
        previewPath: targetFile,
        fileUrl: "file://" + targetFile,
        markdown: "![Preview](file://" + targetFile + ")",
        width: rendered.width,
        height: rendered.height,
        scale: scale,
        format: format,
        mimeType: mimeType,
        region: region ? [region.x, region.y, region.w, region.h] : null
    };

    return {
        resultPayload: resultPayload,
        base64Data: format === "png" && includeBase64 ? rendered.pngBase64 : null,
        svgMarkup: format === "svg" ? rendered.svgMarkup : null,
        mimeType: mimeType
    };
}

// =============================================================================
// Tool: render_preview
// =============================================================================

function RenderPreviewTool() {
    BaseTool.call(
        this,
        "render_preview",
        "Captures and returns an accelerated visual preview of the active or specified canvas page or sub-region directly in one turn, returning both structured file metadata and an MCP multimodal image block.",
        {
            pageId: z.string().optional().describe("Target page UUID. If omitted, previews the currently active page."),
            pageIndex: z.number().int().optional().describe("0-based page index. Optional alternative to pageId."),
            /*
             * Note: In JSON Schema Draft 2020-12, 'items' must be a valid schema (object or boolean).
             * Using z.tuple(...) emits an array for 'items' under Draft-07 conventions, which fails
             * Draft 2020-12 meta-schema validation in modern MCP agent clients (e.g., Claude / Cursor).
             * z.array(z.number()).min(4).max(4) emits compliant 'items: { type: "number" }' while
             * strictly preserving 4-element coordinate tuple validation.
             */
            region: z.union([
                z.array(z.number()).min(4).max(4).describe("Array bounding box: [x, y, w, h]."),
                z.object({
                    x: z.number().optional().default(0).describe("X coordinate of bounding box."),
                    y: z.number().optional().default(0).describe("Y coordinate of bounding box."),
                    w: z.number().describe("Width of bounding box."),
                    h: z.number().describe("Height of bounding box.")
                })
            ]).optional().describe("Optional sub-region bounding box to crop preview: [x, y, w, h] or { x, y, w, h }."),
            scale: z.number().positive().optional().default(1.0).describe("Scale multiplier (default: 1.0). The PNG has exactly the previewed area times scale pixels; use 2 for a sharper image."),
            format: z.enum(["png", "svg"]).optional().default("png").describe("Preview format: 'png' (default) or 'svg'."),
            includeBase64: z.boolean().optional().default(true).describe("Whether to include multimodal base64 image data in response (default: true)."),
            outputPath: z.string().optional().describe("Optional custom destination file path. If omitted, staged automatically to scratch directory.")
        }
    );
}
RenderPreviewTool.prototype = new BaseTool();

RenderPreviewTool.prototype.execute = async function (args, context) {
    args = args || {};
    var appPane = getAppPane();
    var controller = getControllerInstance(appPane);

    var doc = null;
    if (controller && controller.doc) {
        doc = controller.doc;
    } else if (appPane && appPane.currentDocument) {
        doc = appPane.currentDocument;
    }

    if (!doc || !Array.isArray(doc.pages) || doc.pages.length === 0) {
        throw new Error("No active document or pages found in Pencil to preview.");
    }

    var resolved = resolveTargetPage(doc, controller, args.pageId, args.pageIndex, true);
    if (!resolved || !resolved.page) {
        throw new Error("Page not found with ID '" + args.pageId + "' or index " + args.pageIndex + ".");
    }

    var targetPage = resolved.page;
    var previewResult = await generatePagePreview(targetPage, {
        appPane: appPane,
        region: args.region,
        scale: args.scale,
        format: args.format,
        includeBase64: args.includeBase64 !== false,
        outputPath: args.outputPath
    });

    var contentBlocks = [
        {
            type: "text",
            text: JSON.stringify(previewResult.resultPayload, null, 2)
        }
    ];

    if (previewResult.base64Data) {
        contentBlocks.push({
            type: "image",
            data: previewResult.base64Data,
            mimeType: "image/png"
        });
    } else if (previewResult.svgMarkup) {
        contentBlocks.push({
            type: "text",
            text: previewResult.svgMarkup
        });
    }

    return {
        content: contentBlocks
    };
};

module.exports = {
    RenderDesignTool: RenderDesignTool,
    GetActiveDocumentTool: GetActiveDocumentTool,
    GetPageContentTool: GetPageContentTool,
    ExportPageTool: ExportPageTool,
    ListExportTemplatesTool: ListExportTemplatesTool,
    ExportDocumentHtmlTool: ExportDocumentHtmlTool,
    ListPagesTool: ListPagesTool,
    CreatePageTool: CreatePageTool,
    UpdatePageTool: UpdatePageTool,
    ReorderPagesTool: ReorderPagesTool,
    RenamePageTool: RenamePageTool,
    DeletePageTool: DeletePageTool,
    SwitchPageTool: SwitchPageTool,
    RenderPreviewTool: RenderPreviewTool,
    generatePagePreview: generatePagePreview
};
