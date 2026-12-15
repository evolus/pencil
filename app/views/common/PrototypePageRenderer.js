function PrototypePageRenderer(frame) {
    this.frame = frame;
}

PrototypePageRenderer.SVG_LINE_HEIGHT = 1.428;
PrototypePageRenderer.sharedUtil = require("./pencil-core/common/shared-util");

PrototypePageRenderer.prototype.writeFrameDocument = function () {
    var faces = [].concat(FontLoader.systemRepo.faces).concat(FontLoader.instance.allFaces);
    var css = "html, body { margin: 0px; padding: 0px; overflow: hidden; background: transparent; }\n"
            + "svg { display: block; line-height: " + PrototypePageRenderer.SVG_LINE_HEIGHT + "; }\n"
            + PrototypePageRenderer.sharedUtil.buildFontFaceCSS(faces);

    var doc = this.frame.contentDocument;
    doc.open();
    doc.write("<!DOCTYPE html><html><head><meta charset=\"utf-8\"/><style>" + css + "</style></head><body></body></html>");
    doc.close();
};

PrototypePageRenderer.prototype.clear = function () {
    Dom.empty(this.frame.contentDocument.body);
};

PrototypePageRenderer.getBackgroundChain = function (page) {
    var chain = [];
    for (var p = page; p && chain.indexOf(p) < 0; p = p.backgroundPage) chain.push(p);
    return chain;
};

PrototypePageRenderer.prototype.render = function (page) {
    var doc = this.frame.contentDocument;
    var margin = Pencil.controller.getDocumentPageMargin() || 0;
    var size = {w: page.width - 2 * margin, h: page.height - 2 * margin};

    var svg = doc.createElementNS(PencilNamespaces.svg, "svg");
    svg.setAttribute("viewBox", [margin, margin, size.w, size.h].join(" "));
    svg.setAttribute("width", size.w);
    svg.setAttribute("height", size.h);

    var layers = [];
    var error = null;
    try {
        layers = this.appendLayers(svg, page);
    } catch (e) {
        console.error("Prototype preview: unable to render page " + page.name, e);
        error = e;
        Dom.empty(svg);
    }

    this.clear();
    doc.body.appendChild(svg);

    return {page: page, svg: svg, size: size, margin: margin, layers: layers, error: error};
};

PrototypePageRenderer.prototype.appendLayers = function (svg, page) {
    var doc = svg.ownerDocument;
    var chain = PrototypePageRenderer.getBackgroundChain(page);
    var deepest = chain[chain.length - 1];

    if (deepest.backgroundColor) {
        var rect = doc.createElementNS(PencilNamespaces.svg, "rect");
        rect.setAttribute("x", "0");
        rect.setAttribute("y", "0");
        rect.setAttribute("width", deepest.width);
        rect.setAttribute("height", deepest.height);
        rect.setAttribute("style", "stroke: none; fill: " + deepest.backgroundColor.toRGBAString() + ";");
        svg.appendChild(rect);
    }

    return chain.reverse().map(function (layerPage) {
        var layer = doc.createElementNS(PencilNamespaces.svg, "g");
        var pageSVG = doc.importNode(Pencil.controller.getPageSVG(layerPage), true);
        while (pageSVG.firstChild) layer.appendChild(pageSVG.firstChild);
        svg.appendChild(layer);
        return {page: layerPage, node: layer};
    });
};

// Text boxes have their final size only once the frame fonts are loaded.
PrototypePageRenderer.prototype.whenFontsLoaded = function () {
    return this.frame.contentDocument.fonts.ready;
};

PrototypePageRenderer.prototype.collectHotspots = function (rendered, scale) {
    var layers = rendered.layers;
    var firstActive = layers.length - 1;
    while (firstActive > 0 && layers[firstActive].page.copyBackgroundLinks) firstActive --;

    var svgRect = rendered.svg.getBoundingClientRect();
    var hotspots = [];

    for (var i = firstActive; i < layers.length; i ++) {
        var nodes = layers[i].node.querySelectorAll("g");
        for (var j = 0; j < nodes.length; j ++) {
            var g = nodes[j];
            var pageId = g.getAttributeNS(PencilNamespaces.p, "RelatedPage");
            if (!pageId) continue;
            var target = Pencil.controller.findPageById(pageId);
            if (!target) continue;

            var r = g.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) continue;

            hotspots.push({
                shapeId: g.getAttribute("id"),
                source: layers[i].page,
                target: target,
                x: (r.left - svgRect.left) / scale,
                y: (r.top - svgRect.top) / scale,
                w: r.width / scale,
                h: r.height / scale
            });
        }
    }

    return hotspots;
};

/*
 * Collects the hotspots of a page without showing it. The frame is hidden with visibility, because
 * a frame that is not laid out reports empty bounding boxes.
 */
PrototypePageRenderer.inspectPage = async function (page) {
    var frame = document.createElementNS(PencilNamespaces.html, "iframe");
    frame.setAttribute("style", "position: fixed; left: 0px; top: 0px; border: none; visibility: hidden; pointer-events: none; z-index: -9999;");
    document.body.appendChild(frame);

    try {
        var renderer = new PrototypePageRenderer(frame);
        renderer.writeFrameDocument();
        var rendered = renderer.render(page);
        if (rendered.error) throw new Error("Unable to render page '" + page.name + "': " + rendered.error);

        await renderer.whenFontsLoaded();
        return {margin: rendered.margin, hotspots: renderer.collectHotspots(rendered, 1)};
    } finally {
        frame.remove();
    }
};
