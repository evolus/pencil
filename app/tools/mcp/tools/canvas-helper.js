/**
 * Canvas & DOM Helper for MCP Canvas Tools
 * Provides resilient page resolution, DOM element queries, and transform parsing.
 */

function getApplicationPane() {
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

function getController(appPane) {
    if (appPane && appPane.controller) return appPane.controller;
    if (typeof Pencil !== "undefined" && Pencil.controller) return Pencil.controller;
    if (typeof Controller !== "undefined" && Controller._instance) return Controller._instance;
    return null;
}

// Nothing can be measured on a hidden canvas: text, bounds and connector positions are
// 0 or wrong, so a page must be shown before its shapes are inserted, updated or moved.
function showTargetPage(appPane, target) {
    if (getController(appPane).activePage !== target.page) appPane.activatePage(target.page);
}

function parseMatrix(transformStr) {
    var m = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    if (!transformStr || typeof transformStr !== "string") return m;

    var matrixMatch = transformStr.match(/matrix\s*\(\s*([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)\s*\)/i);
    if (matrixMatch) {
        var a = parseFloat(matrixMatch[1]);
        var b = parseFloat(matrixMatch[2]);
        var c = parseFloat(matrixMatch[3]);
        var d = parseFloat(matrixMatch[4]);
        var e = parseFloat(matrixMatch[5]);
        var f = parseFloat(matrixMatch[6]);
        m.a = isNaN(a) ? 1 : a;
        m.b = isNaN(b) ? 0 : b;
        m.c = isNaN(c) ? 0 : c;
        m.d = isNaN(d) ? 1 : d;
        m.e = isNaN(e) ? 0 : e;
        m.f = isNaN(f) ? 0 : f;
        return m;
    }

    var translateMatch = transformStr.match(/translate\s*\(\s*([-\d.eE]+)(?:[\s,]+([-\d.eE]+))?\s*\)/i);
    if (translateMatch) {
        var te = parseFloat(translateMatch[1]);
        var tf = translateMatch[2] ? parseFloat(translateMatch[2]) : 0;
        m.e = isNaN(te) ? 0 : te;
        m.f = isNaN(tf) ? 0 : tf;
        return m;
    }

    return m;
}

function parseTransform(transformStr) {
    var m = parseMatrix(transformStr);
    return { x: m.e, y: m.f };
}

function findElementById(containerNode, id) {
    if (!containerNode || !id) return null;
    if (typeof containerNode.querySelector === "function") {
        try {
            var el = containerNode.querySelector('[id="' + id + '"]');
            if (el) return el;
        } catch (e) {
            // Ignore querySelector syntax errors with unusual characters
        }
    }

    // Direct and recursive fallback search
    var childNodes = containerNode.childNodes || containerNode.children || [];
    for (var i = 0; i < childNodes.length; i++) {
        var node = childNodes[i];
        if (node.nodeType === 1) {
            if (node.getAttribute && node.getAttribute("id") === id) {
                return node;
            }
            var sub = findElementById(node, id);
            if (sub) return sub;
        }
    }
    return null;
}

function resolveTargetPageAndCanvas(appPane, pageId, pageIndex) {
    if (!appPane) {
        throw new Error("ApplicationPane is not available. Please ensure Evolus Pencil desktop application is running.");
    }
    var controller = getController(appPane);
    var doc = (controller && controller.doc) || appPane.currentDocument;

    if (!doc || !Array.isArray(doc.pages) || doc.pages.length === 0) {
        throw new Error("No active document or pages found in Pencil. Please open or create a document first.");
    }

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
    } else if (pageIndex !== undefined && pageIndex !== null && pageIndex >= 0 && pageIndex < doc.pages.length) {
        targetPage = doc.pages[pageIndex];
        targetIndex = pageIndex;
    } else {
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

    var canvas = targetPage.canvas;
    if (!canvas && controller && typeof controller.retrievePageCanvas === "function") {
        controller.retrievePageCanvas(targetPage);
        canvas = targetPage.canvas;
    }
    if (!canvas && appPane.activeCanvas && (controller && controller.activePage === targetPage)) {
        canvas = appPane.activeCanvas;
    }
    if (!canvas && typeof appPane.activatePage === "function") {
        appPane.activatePage(targetPage);
        canvas = targetPage.canvas || appPane.activeCanvas;
    }

    if (!canvas) {
        throw new Error("Could not acquire active canvas for page '" + (targetPage.name || targetPage.id) + "'.");
    }

    var resolvedId = targetPage.id || (targetPage.properties && targetPage.properties.id) || ("page-" + (targetIndex + 1));

    return {
        page: targetPage,
        pageIndex: targetIndex,
        pageId: resolvedId,
        canvas: canvas,
        controller: controller
    };
}

function parseBoxDimension(boxStr) {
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
}

/*
 * Page links come from the desktop "Link To" menu, which stores the target page ID in the
 * p:RelatedPage attribute of the shape or group node and clears a link by writing "".
 * A link can outlive its target page because deleting a page does not clean it up; the
 * HTML exporter skips such links, so they are reported with linkTargetPageName: null.
 */
function readPageLink(node) {
    var pageId = node.getAttributeNS(PencilNamespaces.p, "RelatedPage");
    if (!pageId) return null;
    var page = Pencil.controller.findPageById(pageId);
    return {
        linkTargetPageId: pageId,
        linkTargetPageName: page ? page.name : null
    };
}

/*
 * The first non-empty PlainText or RichText property in definition order. Matching
 * property names (text*, label*) also caught style properties such as textColor, so an
 * unlabeled connector reported its color as its text. A shape whose collection is not
 * installed has no definition and no text from its properties.
 */
function firstTextPropertyValue(defId, properties) {
    var def = CollectionManager.shapeDefinition.locateDefinition(defId);
    if (!def) return "";
    for (var g = 0; g < def.propertyGroups.length; g++) {
        var props = def.propertyGroups[g].properties;
        for (var p = 0; p < props.length; p++) {
            var value = properties[props[p].name];
            if ((props[p].type === PlainText || props[p].type === RichText) && value && value.trim().length > 0) {
                return value;
            }
        }
    }
    return "";
}

/*
 * A handle attached to a shape outlet carries p:connectedShapeId and p:connectedOutletId
 * on its p:property node, written by Shape.storePropertyToNode from the Handle meta.
 * Shapes without attached handles get no 'attachments' field.
 */
function readHandleAttachments(propertyNodes) {
    var attachments = null;
    for (var i = 0; i < propertyNodes.length; i++) {
        var pNode = propertyNodes[i];
        var shapeId = pNode.getAttributeNS(PencilNamespaces.p, "connectedShapeId");
        if (!shapeId) continue;
        attachments = attachments || {};
        attachments[pNode.getAttribute("name")] = {
            shapeId: shapeId,
            outlet: pNode.getAttributeNS(PencilNamespaces.p, "connectedOutletId")
        };
    }
    return attachments ? { attachments: attachments } : null;
}

/*
 * Traverses an SVG DOM hierarchy (typically canvas.drawingLayer) to extract shape
 * records with absolute coordinates, dimensions, and metadata properties. Handles
 * cumulative parent transform propagation across nested <g p:type="Group"> containers.
 */
function extractShapesFromDom(containerNode, originX, originY, results) {
    if (!containerNode) return results;
    results = results || [];
    originX = originX || 0;
    originY = originY || 0;

    var childNodes = containerNode.childNodes || containerNode.children || [];
    for (var i = 0; i < childNodes.length; i++) {
        var node = childNodes[i];
        if (node.nodeType !== undefined && node.nodeType !== 1) continue;

        var pType = null;
        if (typeof node.getAttribute === "function") {
            pType = node.getAttribute("p:type") || node.getAttribute("type");
        }

        var transform = (typeof node.getAttribute === "function") ? (node.getAttribute("transform") || "") : "";
        var pos = parseTransform(transform);
        var absX = originX + pos.x;
        var absY = originY + pos.y;

        if (pType === "Shape" || pType === "shape") {
            var shapeId = (typeof node.getAttribute === "function" ? node.getAttribute("id") : null) || ("shape-" + (results.length + 1));
            var shapeDef = (typeof node.getAttribute === "function" ? (node.getAttribute("p:def") || node.getAttribute("def")) : "") || "";

            var properties = {};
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
                var name = pNode.getAttribute ? pNode.getAttribute("name") : null;
                if (name) {
                    properties[name] = pNode.textContent || pNode.text || "";
                }
            }

            var textVal = properties.label || properties.text || properties.text0 || properties.caption || properties.title || properties.plainText || properties.htmlContent || "";
            if (!textVal) {
                textVal = firstTextPropertyValue(shapeDef, properties);
            }
            if (!textVal && typeof node.getElementsByTagName === "function") {
                var textNodes = node.getElementsByTagName("text");
                if (textNodes && textNodes.length > 0) {
                    textVal = (textNodes[0].textContent || textNodes[0].text || "").trim();
                }
            }

            var dim = parseBoxDimension(properties.box || "");

            results.push(Object.assign({
                id: shapeId,
                type: "shape",
                def: shapeDef,
                box: {
                    x: absX,
                    y: absY,
                    w: dim.w,
                    h: dim.h
                },
                x: absX,
                y: absY,
                w: dim.w,
                h: dim.h,
                text: textVal,
                properties: properties
            }, readPageLink(node), readHandleAttachments(metaNodes)));
        } else if (pType === "Group" || pType === "group") {
            var groupId = (typeof node.getAttribute === "function" ? node.getAttribute("id") : null) || ("group-" + (results.length + 1));
            results.push(Object.assign({
                id: groupId,
                type: "group",
                def: "",
                box: {
                    x: absX,
                    y: absY,
                    w: 0,
                    h: 0
                },
                x: absX,
                y: absY,
                w: 0,
                h: 0,
                text: "",
                properties: {}
            }, readPageLink(node)));
            extractShapesFromDom(node, absX, absY, results);
        } else if (node.tagName === "g" || node.nodeName === "g" || node.nodeName === "svg:g") {
            extractShapesFromDom(node, absX, absY, results);
        }
    }

    return results;
}

/*
 * Resolves all shapes for a given page and canvas instance. Prefers live SVG DOM in
 * canvas.drawingLayer; falls back gracefully to in-memory scene graphs or mock elements.
 */
function extractPageShapes(targetPage, canvas) {
    if (canvas && canvas.drawingLayer) {
        return extractShapesFromDom(canvas.drawingLayer, 0, 0, []);
    }

    var shapes = [];
    if (targetPage) {
        if (Array.isArray(targetPage.elements)) {
            function flatten(items, parentX, parentY) {
                for (var i = 0; i < items.length; i++) {
                    var it = items[i];
                    var ix = (it.x !== undefined ? it.x : (it.box && it.box.x !== undefined ? it.box.x : 0)) + parentX;
                    var iy = (it.y !== undefined ? it.y : (it.box && it.box.y !== undefined ? it.box.y : 0)) + parentY;
                    var dim = parseBoxDimension((it.properties && it.properties.box) || (it.box ? (it.box.w + "," + it.box.h) : "0,0"));
                    var text = (it.properties && (it.properties.label || it.properties.text || it.properties.plainText || it.properties.htmlContent)) || it.text || "";
                    shapes.push({
                        id: it.id || ("shape-" + (shapes.length + 1)),
                        type: it.type || "shape",
                        def: it.def || it.type || "",
                        box: { x: ix, y: iy, w: dim.w, h: dim.h },
                        x: ix,
                        y: iy,
                        w: dim.w,
                        h: dim.h,
                        text: text,
                        properties: it.properties || {}
                    });
                    if (Array.isArray(it.children)) {
                        flatten(it.children, ix, iy);
                    }
                }
            }
            flatten(targetPage.elements, 0, 0);
        } else if (Array.isArray(targetPage.shapes)) {
            for (var s = 0; s < targetPage.shapes.length; s++) {
                var sh = targetPage.shapes[s];
                var sx = sh.x !== undefined ? sh.x : (sh.box && sh.box.x !== undefined ? sh.box.x : 0);
                var sy = sh.y !== undefined ? sh.y : (sh.box && sh.box.y !== undefined ? sh.box.y : 0);
                var sDim = parseBoxDimension((sh.properties && sh.properties.box) || (sh.box ? (sh.box.w + "," + sh.box.h) : "0,0"));
                shapes.push({
                    id: sh.id || ("shape-" + (shapes.length + 1)),
                    type: sh.type || "shape",
                    def: sh.def || sh.type || "",
                    box: { x: sx, y: sy, w: sDim.w, h: sDim.h },
                    x: sx,
                    y: sy,
                    w: sDim.w,
                    h: sDim.h,
                    text: (sh.properties && (sh.properties.label || sh.properties.text)) || sh.text || "",
                    properties: sh.properties || {}
                });
            }
        }
    }
    return shapes;
}

function resolveTargetsForShapeIds(canvas, shapeIds) {
    if (!canvas || !Array.isArray(shapeIds)) {
        return { targets: [], notFound: shapeIds || [] };
    }

    var targets = [];
    var notFound = [];

    for (var i = 0; i < shapeIds.length; i++) {
        var id = shapeIds[i];
        var svgNode = findElementById(canvas.drawingLayer, id);
        if (!svgNode) {
            notFound.push(id);
            continue;
        }

        var controller = canvas.createControllerFor(svgNode);
        if (controller && !(typeof Null !== "undefined" && controller instanceof Null)) {
            targets.push(controller);
        } else {
            notFound.push(id);
        }
    }

    return {
        targets: targets,
        notFound: notFound
    };
}

/*
 * Extracts currently selected shape controllers and metadata from the active canvas.
 * Inspects canvas.currentController against the target class implementations in
 * app/pencil-core/target (Shape, TargetSet).
 */
function getSelectedTargets(canvas) {
    if (!canvas || !canvas.currentController) {
        return [];
    }

    var current = canvas.currentController;
    if (current instanceof Shape) {
        return [{
            id: current.id,
            svg: current.svg,
            controller: current
        }];
    }

    if (current instanceof TargetSet) {
        var targets = [];
        for (var i = 0; i < current.targets.length; i++) {
            var t = current.targets[i];
            if (t instanceof Shape) {
                targets.push({
                    id: t.id,
                    svg: t.svg,
                    controller: t
                });
            }
        }
        return targets;
    }

    return [];
}


/*
 * Evaluates whether a canvas shape DOM record matches given semantic query criteria:
 * - text / label: substring match against shape text or custom properties
 * - type: substring / suffix match against stencil definition or type identifier
 */
function matchesShapeQuery(shape, query) {
    if (!shape || !query) return false;

    if (query.type) {
        var qType = String(query.type).trim().toLowerCase();
        var shapeDef = String(shape.def || shape.type || "").trim().toLowerCase();
        var matchesType = (shapeDef === qType) ||
                          (shapeDef.endsWith(":" + qType)) ||
                          (shapeDef.indexOf(qType) !== -1);
        if (!matchesType) return false;
    }

    var targetText = query.text || query.label;
    if (targetText) {
        var qText = String(targetText).trim().toLowerCase();
        var matchedText = false;

        if (shape.text && String(shape.text).toLowerCase().indexOf(qText) !== -1) {
            matchedText = true;
        } else if (shape.properties && typeof shape.properties === "object") {
            for (var propKey in shape.properties) {
                if (!shape.properties.hasOwnProperty(propKey)) continue;
                var val = shape.properties[propKey];
                if (val !== undefined && val !== null && String(val).toLowerCase().indexOf(qText) !== -1) {
                    matchedText = true;
                    break;
                }
            }
        }

        if (!matchedText) return false;
    }

    return true;
}

/*
 * Traverses container DOM to collect all shapes satisfying the semantic query criteria.
 */
function findShapesByQuery(containerNode, query) {
    if (!containerNode || !query) {
        return { matches: [], totalFound: 0 };
    }
    var allShapes = extractShapesFromDom(containerNode, 0, 0, []);
    var matches = [];
    for (var i = 0; i < allShapes.length; i++) {
        if (matchesShapeQuery(allShapes[i], query)) {
            matches.push(allShapes[i]);
        }
    }
    return {
        matches: matches,
        totalFound: matches.length
    };
}

/*
 * Resolves a single shape for mutation with an intentional single-match safety guard:
 * If a query matches multiple shapes on the canvas, mutating blind could lead to
 * destructive unintended edits. The guard flags ambiguity so callers can either
 * prompt the user/agent with candidates or require more specific criteria.
 */
function findTargetShapeByQuery(containerNode, query) {
    var result = findShapesByQuery(containerNode, query);
    if (result.totalFound === 1) {
        return {
            shape: result.matches[0],
            totalFound: 1,
            ambiguous: false
        };
    }
    return {
        shape: null,
        totalFound: result.totalFound,
        matches: result.matches,
        ambiguous: result.totalFound > 1
    };
}

module.exports = {
    getApplicationPane: getApplicationPane,
    getController: getController,
    parseTransform: parseTransform,
    parseMatrix: parseMatrix,
    parseBoxDimension: parseBoxDimension,
    findElementById: findElementById,
    resolveTargetPageAndCanvas: resolveTargetPageAndCanvas,
    showTargetPage: showTargetPage,
    readPageLink: readPageLink,
    readHandleAttachments: readHandleAttachments,
    extractShapesFromDom: extractShapesFromDom,
    extractPageShapes: extractPageShapes,
    resolveTargetsForShapeIds: resolveTargetsForShapeIds,
    getSelectedTargets: getSelectedTargets,
    matchesShapeQuery: matchesShapeQuery,
    findShapesByQuery: findShapesByQuery,
    findTargetShapeByQuery: findTargetShapeByQuery
};

