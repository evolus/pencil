var z = require("zod").z;
var BaseTool = require("./base-tool.js").BaseTool;

function PreviewPrototypeTool() {
    BaseTool.call(
        this,
        "preview_prototype",
        "Checks page links and plays the document as a click-through prototype inside the Pencil window. Use action 'state' to check links after update_shape_links: it returns the clickable areas of a page, including links inherited from its background page, without opening preview or changing anything the user sees. Use 'open' and 'navigate' only to show the prototype to the user, because preview takes over the editor window; 'close' returns to the editor.",
        {
            action: z.enum(["open", "navigate", "state", "close"]).describe("'state': read the links of a page, with preview open or closed. 'open': start preview; when it is already open, it starts again with an empty history. 'navigate': move the open preview to 'pageId' or one step back. 'close': leave preview."),
            pageId: z.string().optional().describe("open: start page, default is the active page. navigate: page to show. state: page to inspect, default is the page shown in preview, or the active page when preview is closed."),
            back: z.boolean().optional().describe("navigate only: true goes back one step in the preview history. Alternative to pageId.")
        }
    );
}
PreviewPrototypeTool.prototype = new BaseTool();

function requirePage(pageId) {
    var page = Pencil.controller.findPageById(pageId);
    if (!page) throw new Error("Page not found with ID '" + pageId + "'. Call list_pages to discover valid pages.");
    return page;
}

function roundCoordinate(value) {
    return Math.round(value * 100) / 100;
}

function describePreview(pane) {
    return {
        open: pane.isOpen(),
        currentPageId: pane.currentPage ? pane.currentPage.id : null,
        history: pane.history.map(function (page) { return page.id; })
    };
}

function describeHotspot(hotspot, margin) {
    return {
        shapeId: hotspot.shapeId,
        sourcePageId: hotspot.source.id,
        targetPageId: hotspot.target.id,
        targetPageName: hotspot.target.name,
        box: {
            x: roundCoordinate(hotspot.x + margin),
            y: roundCoordinate(hotspot.y + margin),
            w: roundCoordinate(hotspot.w),
            h: roundCoordinate(hotspot.h)
        }
    };
}

PreviewPrototypeTool.prototype._open = function (appPane, args) {
    var page = args.pageId ? requirePage(args.pageId) : Pencil.controller.activePage;
    if (appPane.isPrototypePreviewOpen()) appPane.closePrototypePreview();
    appPane.openPrototypePreview(page);
    return describePreview(appPane.prototypePreviewPane);
};

PreviewPrototypeTool.prototype._navigate = function (appPane, args) {
    var pane = appPane.prototypePreviewPane;
    if (!pane.isOpen()) throw new Error("Prototype preview is not open. Call preview_prototype with action 'open' first.");
    if (!args.pageId == !args.back) throw new Error("navigate takes exactly one of pageId and back: true.");

    if (args.back) {
        if (!pane.canGoBack()) throw new Error("The preview history is empty, so there is no page to go back to.");
        pane.back();
    } else {
        pane.navigateTo(requirePage(args.pageId));
    }
    return describePreview(pane);
};

PreviewPrototypeTool.prototype._state = async function (appPane, args) {
    var pane = appPane.prototypePreviewPane;
    var page = args.pageId ? requirePage(args.pageId) : (pane.currentPage || Pencil.controller.activePage);
    if (!page) throw new Error("The open document has no pages.");

    var inspected = await PrototypePageRenderer.inspectPage(page);
    return Object.assign(describePreview(pane), {
        pageId: page.id,
        hotspots: inspected.hotspots.map(function (hotspot) { return describeHotspot(hotspot, inspected.margin); })
    });
};

PreviewPrototypeTool.prototype._close = function (appPane) {
    if (appPane.isPrototypePreviewOpen()) appPane.closePrototypePreview();
    return describePreview(appPane.prototypePreviewPane);
};

PreviewPrototypeTool.prototype.execute = async function (args, context) {
    if (!Pencil.controller.doc) throw new Error("No document is currently open in Pencil.");

    var appPane = ApplicationPane._instance;
    var result = await this["_" + args.action](appPane, args);
    return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }]
    };
};

module.exports = {
    PreviewPrototypeTool: PreviewPrototypeTool
};
